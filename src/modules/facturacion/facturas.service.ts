import { correTareas } from '../../common/rol';
import { ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as QRCode from 'qrcode';
import { DatabaseService } from '../../database/database.service';
import { EmailService } from '../email/email.service';
import { ArcaService } from './arca.service';
import { AvisosAdminService } from '../../common/avisos-admin.service';
import { PLANES } from '../subscriptions/planes.service';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const PDFDocument = require('pdfkit');

const TZ = 'America/Argentina/Buenos_Aires';
const COND_IVA: Record<number, string> = { 1: 'IVA Responsable Inscripto', 4: 'IVA Sujeto Exento', 5: 'Consumidor Final', 6: 'Responsable Monotributo' };
const DOC: Record<number, string> = { 80: 'CUIT', 96: 'DNI', 99: 'Sin identificar' };
const PLAN_POR_PRODUCTO: Record<string, string> = { pro: 'profesional', centro: 'consultorio', centro10: 'clinica', clinica: 'clinica', odonto_pro: 'profesional', odonto_centro: 'consultorio', odonto_clinica: 'clinica' };

const ymd = (d: string) => d.replace(/-/g, '');
const ddmmyyyy = (d: string) => { const [y, m, dd] = String(d).slice(0, 10).split('-'); return `${dd}/${m}/${y}`; };

/**
 * Factura C de TusRecetasMed por cada pago aprobado de un plan (Mercado Pago).
 * Si ARCA no está lista (falta certificado o punto de venta) o no responde, la factura queda pendiente y se reintenta sola.
 */
@Injectable()
export class FacturasService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Facturas');
  private timer?: NodeJS.Timeout;

  constructor(private db: DatabaseService, private arca: ArcaService, private email: EmailService, private config: ConfigService, private avisos: AvisosAdminService) {}

  onModuleInit() {
    if (!correTareas()) return;  // en el rol api las tareas corren en el worker
    const t = () => this.db.conBloqueo('tarea:facturas-arca', () => this.procesar()).catch((e) => this.logger.error(e.message));
    this.timer = setInterval(t, 15 * 60_000);
    setTimeout(t, 120_000);
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  private emisor() {
    return {
      razonSocial: this.config.get<string>('ARCA_RAZON_SOCIAL') || 'TusRecetasMed',
      fantasia: 'TusRecetasMed',
      domicilio: this.config.get<string>('ARCA_DOMICILIO') || 'Entre Ríos, Argentina',
      iibb: this.config.get<string>('ARCA_IIBB') || '',
      inicio: this.config.get<string>('ARCA_INICIO_ACT') || '',
      cuit: this.arca.cuit,
    };
  }

  /** Lo llama Mercado Pago al aprobarse un pago de un plan */
  async encolarPago(mpPaymentId: string) {
    const p = await this.db.queryOne<any>(
      `SELECT mp.mp_payment_id, mp.doctor_id, mp.amount::float AS amount, to_char(COALESCE(mp.date_approved, now()) AT TIME ZONE '${TZ}', 'YYYY-MM-DD') AS fecha,
              s.store_product_id, d.first_name || ' ' || d.last_name AS nombre, d.dni, f.cuit, f.condicion_iva, f.razon_social
         FROM mp_payments mp
         JOIN doctors d ON d.id = mp.doctor_id
         LEFT JOIN subscriptions s ON s.id = mp.subscription_id
         LEFT JOIN doctor_datos_fiscales f ON f.doctor_id = mp.doctor_id
        WHERE mp.mp_payment_id = $1 AND mp.mp_status = 'approved'`, [mpPaymentId]);
    if (!p || !(p.amount > 0)) return;
    const planId = PLAN_POR_PRODUCTO[String(p.store_product_id || '').replace(/_wa$/, '')] || 'profesional';
    const plan = (PLANES as any)[planId]?.nombre || 'Profesional';
    const desde = p.fecha;
    const h = new Date(desde + 'T12:00:00Z'); h.setUTCMonth(h.getUTCMonth() + 1); h.setUTCDate(h.getUTCDate() - 1);
    const hasta = h.toISOString().slice(0, 10);
    let docTipo = 99, docNro = '0', cond = 5, nombre = p.nombre;
    const cuit = String(p.cuit || '').replace(/\D/g, '');
    if (cuit.length === 11) {
      docTipo = 80; docNro = cuit; nombre = p.razon_social || p.nombre;
      cond = p.condicion_iva === 'responsable_inscripto' ? 1 : p.condicion_iva === 'exento' ? 4 : 6;
    } else if (String(p.dni || '').replace(/\D/g, '').length >= 7) {
      docTipo = 96; docNro = String(p.dni).replace(/\D/g, '');
    }
    const nueva = await this.db.queryOne(
      `INSERT INTO facturas_plataforma (doctor_id, mp_payment_id, concepto, importe, fecha_pago, periodo_desde, periodo_hasta,
                                        receptor_doc_tipo, receptor_doc_nro, receptor_nombre, receptor_cond_iva)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (mp_payment_id) DO NOTHING RETURNING id`,
      [p.doctor_id, mpPaymentId, `Suscripción mensual TusRecetasMed - Plan ${plan}`, p.amount, desde, desde, hasta, docTipo, docNro, nombre, cond]);
    if (nueva) {
      const monto = '$' + Number(p.amount).toLocaleString('es-AR', { maximumFractionDigits: 2 });
      this.avisos.avisar('pago', `Pago recibido: ${p.nombre} · ${monto}`, `${p.nombre} pagó el plan ${plan} por ${monto} con Mercado Pago.`);
    }
    setImmediate(() => this.db.conBloqueo('tarea:facturas-arca', () => this.procesar()).catch(() => {}));
  }

  async procesar() {
    if (!this.arca.estado().listo) return { emitidas: 0, motivo: 'ARCA sin configurar' };
    const pend = await this.db.queryMany<any>(
      `SELECT * , to_char(fecha_pago,'YYYY-MM-DD') AS fp, to_char(periodo_desde,'YYYY-MM-DD') AS pd, to_char(periodo_hasta,'YYYY-MM-DD') AS ph
         FROM facturas_plataforma WHERE estado <> 'emitida' AND intentos < 30 ORDER BY created_at LIMIT 20`);
    let n = 0;
    for (const f of pend) {
      try {
        // ARCA acepta fecha de comprobante hasta 10 días antes para servicios: si el pago es más viejo, se factura con fecha de hoy
        const hoy = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
        const fechaCbte = f.fp >= new Date(Date.now() - 3 * 3600_000 - 9 * 86400_000).toISOString().slice(0, 10) ? f.fp : hoy;
        const r = await this.arca.facturaC({
          puntoVenta: this.arca.puntoVenta, fecha: ymd(fechaCbte), importe: Number(f.importe),
          docTipo: f.receptor_doc_tipo, docNro: f.receptor_doc_nro, condIvaReceptor: f.receptor_cond_iva,
          servDesde: ymd(f.pd), servHasta: ymd(f.ph), vtoPago: ymd(fechaCbte),
        });
        const vto = r.caeVto ? `${r.caeVto.slice(0, 4)}-${r.caeVto.slice(4, 6)}-${r.caeVto.slice(6, 8)}` : null;
        await this.db.query(
          `UPDATE facturas_plataforma SET estado = 'emitida', punto_venta = $2, numero = $3, cae = $4, cae_vto = $5, fecha_cbte = $6,
                  intentos = intentos + 1, ultimo_error = NULL, updated_at = now() WHERE id = $1`,
          [f.id, this.arca.puntoVenta, r.numero, r.cae, vto, fechaCbte]);
        n++;
        this.logger.log(`Factura C ${this.arca.puntoVenta}-${r.numero} emitida`);
        this.avisos.avisar('factura', `Factura C ${String(this.arca.puntoVenta).padStart(5, '0')}-${String(r.numero).padStart(8, '0')} emitida`,
          `${f.receptor_nombre} · $${Number(f.importe).toLocaleString('es-AR', { maximumFractionDigits: 2 })} · CAE ${r.cae}`, { mail: false });
        await this.enviar(f.id).catch((e) => this.logger.warn(`No se pudo mandar la factura por mail: ${e.message}`));
      } catch (e: any) {
        await this.db.query(`UPDATE facturas_plataforma SET estado = 'error', intentos = intentos + 1, ultimo_error = $2, updated_at = now() WHERE id = $1`,
          [f.id, String(e?.message || e).slice(0, 500)]);
        this.logger.warn(`Factura pendiente (${f.id.slice(0, 8)}): ${String(e?.message).slice(0, 200)}`);
        if (f.intentos === 0 || f.intentos === 10) this.avisos.avisar('factura_error', `No se pudo emitir una factura (${f.receptor_nombre})`,
          `ARCA respondió: ${String(e?.message).slice(0, 300)}. Se reintenta sola; también podés reintentar desde Mi plan.`);
        if (/ticket|certificado|HTTP 5|fetch failed|timeout/i.test(String(e?.message))) break;
      }
    }
    return { emitidas: n };
  }

  private async enviar(id: string) {
    const f = await this.db.queryOne<any>(`SELECT f.*, to_char(f.periodo_desde,'YYYY-MM-DD') AS pd, to_char(f.periodo_hasta,'YYYY-MM-DD') AS ph, d.email
      FROM facturas_plataforma f JOIN doctors d ON d.id = f.doctor_id WHERE f.id = $1`, [id]);
    if (!f?.email || f.enviada_at) return;
    const { buffer, filename } = await this.pdf(id);
    const ok = await this.email.sendWithAttachment({
      to: f.email, subject: `Tu factura de TusRecetasMed · ${String(f.punto_venta).padStart(5, '0')}-${String(f.numero).padStart(8, '0')}`,
      html: `<p>Hola,</p><p>Te enviamos la factura C por tu suscripción a TusRecetasMed (${ddmmyyyy(f.pd)} al ${ddmmyyyy(f.ph)}).</p><p>También la encontrás en <b>Mi plan</b> en tusrecetasmed.com/portal.</p><p>Gracias,<br>TusRecetasMed</p>`,
      attachments: [{ filename, content: buffer, contentType: 'application/pdf' }],
    });
    if (ok) await this.db.query(`UPDATE facturas_plataforma SET enviada_at = now() WHERE id = $1`, [id]);
  }

  async misFacturas(doctorId: string) {
    return this.db.queryMany(
      `SELECT id, concepto, importe::float AS importe, to_char(fecha_pago,'YYYY-MM-DD') AS fecha, estado, punto_venta, numero, cae
         FROM facturas_plataforma WHERE doctor_id = $1 ORDER BY created_at DESC LIMIT 36`, [doctorId]);
  }

  async admin(adminId: string) {
    const a = await this.db.queryOne(`SELECT is_platform_admin FROM doctors WHERE id = $1`, [adminId]);
    if (!a?.is_platform_admin) throw new ForbiddenException('Solo administradores');
    const resumen = await this.db.queryOne(
      `SELECT count(*) FILTER (WHERE estado = 'emitida')::int AS emitidas, count(*) FILTER (WHERE estado <> 'emitida')::int AS pendientes,
              COALESCE(sum(importe) FILTER (WHERE estado = 'emitida' AND fecha_cbte >= date_trunc('month', now())), 0)::float AS facturado_mes
         FROM facturas_plataforma`);
    const ultimas = await this.db.queryMany(
      `SELECT f.id, f.receptor_nombre, f.importe::float AS importe, f.estado, f.punto_venta, f.numero, f.ultimo_error, to_char(f.fecha_pago,'YYYY-MM-DD') AS fecha
         FROM facturas_plataforma f ORDER BY f.created_at DESC LIMIT 30`);
    return { arca: this.arca.estado(), ...resumen, ultimas };
  }

  async reintentar(adminId: string) { await this.admin(adminId); await this.db.query(`UPDATE facturas_plataforma SET intentos = 0 WHERE estado <> 'emitida'`); return this.procesar(); }

  async pdf(id: string, doctorId?: string): Promise<{ buffer: Buffer; filename: string }> {
    const f = await this.db.queryOne<any>(
      `SELECT *, to_char(fecha_cbte,'YYYY-MM-DD') AS fc, to_char(periodo_desde,'YYYY-MM-DD') AS pd, to_char(periodo_hasta,'YYYY-MM-DD') AS ph,
              to_char(cae_vto,'YYYY-MM-DD') AS cv FROM facturas_plataforma WHERE id = $1 ${doctorId ? 'AND doctor_id = $2' : ''}`,
      doctorId ? [id, doctorId] : [id]);
    if (!f || f.estado !== 'emitida') throw new NotFoundException('Factura no disponible todavía');
    const e = this.emisor();
    const pv = String(f.punto_venta).padStart(5, '0'), nro = String(f.numero).padStart(8, '0');
    const qrData = { ver: 1, fecha: f.fc, cuit: Number(e.cuit), ptoVta: f.punto_venta, tipoCmp: 11, nroCmp: Number(f.numero), importe: Number(f.importe),
      moneda: 'PES', ctz: 1, tipoDocRec: f.receptor_doc_tipo, nroDocRec: Number(f.receptor_doc_nro || 0), tipoCodAut: 'E', codAut: Number(f.cae) };
    const qrUrl = 'https://www.afip.gob.ar/fe/qr/?p=' + Buffer.from(JSON.stringify(qrData)).toString('base64');
    const qrPng = await QRCode.toBuffer(qrUrl, { margin: 1, width: 240 });

    const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `Factura C ${pv}-${nro}`, Author: 'TusRecetasMed' } });
    const out: Buffer[] = []; doc.on('data', (b: Buffer) => out.push(b));
    const fin = new Promise<Buffer>((ok) => doc.on('end', () => ok(Buffer.concat(out))));
    const L = 40, W = doc.page.width - 80, mid = L + W / 2;
    doc.rect(L, 40, W, 150).lineWidth(1).strokeColor('#1B2A20').stroke();
    doc.moveTo(mid, 90).lineTo(mid, 190).stroke();
    doc.rect(mid - 26, 40, 52, 50).fillAndStroke('#FFFFFF', '#1B2A20');
    doc.fillColor('#1B2A20').font('Helvetica-Bold').fontSize(30).text('C', mid - 26, 48, { width: 52, align: 'center' });
    doc.font('Helvetica').fontSize(7).text('COD. 11', mid - 26, 80, { width: 52, align: 'center' });
    doc.font('Helvetica-Bold').fontSize(16).fillColor('#1F5130').text(e.fantasia, L + 12, 54, { width: W / 2 - 50 });
    doc.font('Helvetica').fontSize(9).fillColor('#1B2A20')
      .text(`Razón social: ${e.razonSocial}`, L + 12, 100, { width: W / 2 - 24 })
      .text(`Domicilio comercial: ${e.domicilio}`, { width: W / 2 - 24 })
      .text('Condición frente al IVA: Responsable Monotributo', { width: W / 2 - 24 });
    doc.font('Helvetica-Bold').fontSize(18).text('FACTURA', mid + 40, 54);
    doc.font('Helvetica').fontSize(9)
      .text(`Punto de venta: ${pv}    Comp. Nro: ${nro}`, mid + 16, 100)
      .text(`Fecha de emisión: ${ddmmyyyy(f.fc)}`)
      .text(`CUIT: ${e.cuit.slice(0, 2)}-${e.cuit.slice(2, 10)}-${e.cuit.slice(10)}`)
      .text(`Ingresos Brutos: ${e.iibb || '-'}`)
      .text(`Inicio de actividades: ${e.inicio || '-'}`);
    let y = 200;
    doc.rect(L, y, W, 22).stroke();
    doc.fontSize(9).text(`Período facturado desde: ${ddmmyyyy(f.pd)}   hasta: ${ddmmyyyy(f.ph)}   Vto. para el pago: ${ddmmyyyy(f.fc)}`, L + 10, y + 7);
    y += 30;
    doc.rect(L, y, W, 52).stroke();
    doc.text(`${DOC[f.receptor_doc_tipo] || 'Doc'}: ${f.receptor_doc_tipo === 99 ? '-' : f.receptor_doc_nro}`, L + 10, y + 8)
      .text(`Apellido y nombre / Razón social: ${f.receptor_nombre}`, L + 200, y + 8, { width: W - 210 })
      .text(`Condición frente al IVA: ${COND_IVA[f.receptor_cond_iva] || '-'}`, L + 10, y + 24)
      .text('Condición de venta: Otra (Mercado Pago)', L + 10, y + 38);
    y += 64;
    doc.rect(L, y, W, 20).fill('#DFF0D8');
    doc.fillColor('#1B2A20').font('Helvetica-Bold').fontSize(9)
      .text('Producto / Servicio', L + 10, y + 6).text('Cant.', L + W - 230, y + 6).text('Precio unit.', L + W - 180, y + 6).text('Subtotal', L + W - 80, y + 6);
    y += 26;
    const pesos = (n: number) => Number(n).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    doc.font('Helvetica').fontSize(9).text(f.concepto, L + 10, y, { width: W - 260 })
      .text('1,00', L + W - 230, y).text(pesos(f.importe), L + W - 180, y).text(pesos(f.importe), L + W - 80, y);
    y = Math.max(y + 40, 400);
    doc.rect(L, y, W, 60).stroke();
    doc.font('Helvetica').fontSize(9).text('Subtotal: $', L + W - 220, y + 10, { width: 120, align: 'right' }).text(pesos(f.importe), L + W - 90, y + 10, { width: 80, align: 'right' });
    doc.text('Importe otros tributos: $', L + W - 220, y + 24, { width: 120, align: 'right' }).text('0,00', L + W - 90, y + 24, { width: 80, align: 'right' });
    doc.font('Helvetica-Bold').text('Importe total: $', L + W - 220, y + 40, { width: 120, align: 'right' }).text(pesos(f.importe), L + W - 90, y + 40, { width: 80, align: 'right' });
    y += 80;
    doc.image(qrPng, L, y, { width: 90 });
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#1B2A20').text('Comprobante autorizado', L + 105, y + 10);
    doc.font('Helvetica').fontSize(9).text(`CAE N°: ${f.cae}`, L + 105, y + 28).text(`Fecha de vto. de CAE: ${ddmmyyyy(f.cv || f.fc)}`, L + 105, y + 42);
    doc.fontSize(7.5).fillColor('#4D5E51').text('Esta Agencia no se responsabiliza por los datos ingresados en el detalle de la operación.', L + 105, y + 62, { width: W - 105 });
    doc.end();
    return { buffer: await fin, filename: `Factura-C-${pv}-${nro}.pdf` };
  }
}
