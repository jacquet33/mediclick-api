import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const PDFDocument = require('pdfkit');

const VERDE = '#1F5130';
const TINTA = '#1B2A20';
const SUAVE = '#DFF0D8';
const LINEA = '#DCE6DA';
const GRIS = '#4D5E51';
const GRIS2 = '#8A988C';

const MEDIOS: Record<string, string> = {
  efectivo: 'Efectivo', transferencia: 'Transferencia', debito: 'Tarjeta de débito', credito: 'Tarjeta de crédito', mercadopago: 'Mercado Pago', otro: 'Otro',
};
const IVA: Record<string, string> = { monotributo: 'Responsable Monotributo', responsable_inscripto: 'IVA Responsable Inscripto', exento: 'IVA Exento' };

export interface CobroDto {
  patientId?: string; appointmentId?: string; fecha?: string; prestacion?: string; codigoPrestacion?: string;
  diagnostico?: string; importe?: number; medioPago?: string; obraSocial?: string; nroAfiliado?: string;
  facturaNumero?: string; facturaCae?: string;
}

/** Validación del CUIT (dígito verificador) */
export function cuitValido(c: string) {
  const d = String(c || '').replace(/\D/g, '');
  if (d.length !== 11) return false;
  const m = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const s = m.reduce((acc, f, i) => acc + f * Number(d[i]), 0);
  let v = 11 - (s % 11); if (v === 11) v = 0; if (v === 10) v = 9;
  return v === Number(d[10]);
}

/**
 * Cobro de consultas particulares: el médico registra lo que cobró y genera el comprobante de atención
 * que el paciente presenta a su obra social o prepaga para pedir el reintegro (junto con la factura C).
 */
@Injectable()
export class CobrosService {
  constructor(private db: DatabaseService) {}

  async datosFiscales(doctorId: string) {
    const r = await this.db.queryOne<any>(`SELECT cuit, condicion_iva, razon_social, domicilio FROM doctor_datos_fiscales WHERE doctor_id = $1`, [doctorId]);
    return { cuit: r?.cuit || '', condicionIva: r?.condicion_iva || 'monotributo', razonSocial: r?.razon_social || '', domicilio: r?.domicilio || '', completos: !!r?.cuit };
  }

  async guardarFiscales(doctorId: string, b: { cuit?: string; condicionIva?: string; razonSocial?: string; domicilio?: string }) {
    const cuit = String(b.cuit || '').replace(/\D/g, '');
    if (!cuitValido(cuit)) throw new BadRequestException('El CUIT no es válido');
    const cond = ['monotributo', 'responsable_inscripto', 'exento'].includes(String(b.condicionIva)) ? b.condicionIva : 'monotributo';
    const fmt = `${cuit.slice(0, 2)}-${cuit.slice(2, 10)}-${cuit.slice(10)}`;
    await this.db.query(
      `INSERT INTO doctor_datos_fiscales (doctor_id, cuit, condicion_iva, razon_social, domicilio) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (doctor_id) DO UPDATE SET cuit = $2, condicion_iva = $3, razon_social = $4, domicilio = $5, updated_at = now()`,
      [doctorId, fmt, cond, String(b.razonSocial || '').trim().slice(0, 200) || null, String(b.domicilio || '').trim().slice(0, 300) || null]);
    return this.datosFiscales(doctorId);
  }

  /** Datos para precargar el formulario desde un turno o un paciente */
  async borrador(orgId: string, doctorId: string, patientId?: string, appointmentId?: string) {
    let pid = patientId, fecha = new Date().toISOString().slice(0, 10), dx: string | null = null;
    if (appointmentId) {
      const a = await this.db.queryOne<any>(`SELECT patient_id, to_char(date,'YYYY-MM-DD') AS fecha FROM appointments WHERE id = $1 AND organization_id = $2`, [appointmentId, orgId]);
      if (!a) throw new NotFoundException('Turno no encontrado');
      pid = a.patient_id; fecha = a.fecha;
      const mr = await this.db.queryOne<any>(
        `SELECT diagnosis, diagnosis_code FROM medical_records WHERE appointment_id = $1 ORDER BY created_at DESC LIMIT 1`, [appointmentId]).catch(() => null);
      if (mr?.diagnosis) dx = mr.diagnosis_code ? `${mr.diagnosis_code} · ${mr.diagnosis}` : mr.diagnosis;
    }
    const p = await this.db.queryOne<any>(
      `SELECT id, first_name || ' ' || last_name AS nombre, dni, insurance_provider, insurance_number FROM patients WHERE id = $1 AND organization_id = $2`, [pid, orgId]);
    if (!p) throw new NotFoundException('Paciente no encontrado');
    const ultimo = await this.db.queryOne<any>(
      `SELECT importe, prestacion, codigo_prestacion FROM cobros_consulta WHERE doctor_id = $1 AND anulado_at IS NULL ORDER BY created_at DESC LIMIT 1`, [doctorId]);
    const existente = appointmentId ? await this.db.queryOne<any>(
      `SELECT id, numero FROM cobros_consulta WHERE appointment_id = $1 AND anulado_at IS NULL LIMIT 1`, [appointmentId]) : null;
    return {
      paciente: p.nombre, patientId: p.id, dni: p.dni, obraSocial: p.insurance_provider || '', nroAfiliado: p.insurance_number || '',
      fecha, diagnostico: dx || '', importe: ultimo ? Number(ultimo.importe) : null,
      prestacion: ultimo?.prestacion || 'Consulta médica', codigoPrestacion: ultimo?.codigo_prestacion || '',
      fiscales: await this.datosFiscales(doctorId), existente,
    };
  }

  async crear(orgId: string, userId: string, doctorId: string, b: CobroDto) {
    const p = await this.db.queryOne<any>(`SELECT id FROM patients WHERE id = $1 AND organization_id = $2`, [b.patientId, orgId]);
    if (!p) throw new NotFoundException('Paciente no encontrado');
    const importe = Math.round(Number(b.importe) * 100) / 100;
    if (!(importe > 0) || importe > 100_000_000) throw new BadRequestException('Ingresá el importe cobrado');
    const fecha = /^\d{4}-\d{2}-\d{2}$/.test(String(b.fecha || '')) ? b.fecha : new Date().toISOString().slice(0, 10);
    const medio = MEDIOS[String(b.medioPago)] ? b.medioPago : 'efectivo';
    const fiscales = await this.datosFiscales(doctorId);
    if (!fiscales.completos) throw new BadRequestException('Cargá tu CUIT y condición fiscal antes de emitir el comprobante');
    const r = await this.db.transaction(async (c: any) => {
      await c.query(`SELECT pg_advisory_xact_lock(hashtext('cobro:' || $1))`, [doctorId]);
      const n = await c.query(`SELECT COALESCE(max(numero), 0) + 1 AS n FROM cobros_consulta WHERE doctor_id = $1`, [doctorId]);
      const ins = await c.query(
        `INSERT INTO cobros_consulta (organization_id, doctor_id, patient_id, appointment_id, numero, fecha, prestacion, codigo_prestacion, diagnostico,
                                      importe, medio_pago, obra_social, nro_afiliado, factura_numero, factura_cae, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id, numero`,
        [orgId, doctorId, b.patientId, b.appointmentId || null, n.rows[0].n, fecha, String(b.prestacion || 'Consulta médica').trim().slice(0, 200) || 'Consulta médica',
         String(b.codigoPrestacion || '').trim().slice(0, 30) || null, String(b.diagnostico || '').trim().slice(0, 300) || null, importe, medio,
         String(b.obraSocial || '').trim().slice(0, 200) || null, String(b.nroAfiliado || '').trim().slice(0, 60) || null,
         String(b.facturaNumero || '').trim().slice(0, 40) || null, String(b.facturaCae || '').replace(/\D/g, '').slice(0, 20) || null, userId]);
      return ins.rows[0];
    });
    return { ok: true, id: r.id, numero: r.numero };
  }

  async actualizarFactura(orgId: string, id: string, b: { facturaNumero?: string; facturaCae?: string }) {
    await this.db.query(`UPDATE cobros_consulta SET factura_numero = $3, factura_cae = $4 WHERE id = $1 AND organization_id = $2`,
      [id, orgId, String(b.facturaNumero || '').trim().slice(0, 40) || null, String(b.facturaCae || '').replace(/\D/g, '').slice(0, 20) || null]);
    return { ok: true };
  }

  async anular(orgId: string, id: string) {
    await this.db.query(`UPDATE cobros_consulta SET anulado_at = now() WHERE id = $1 AND organization_id = $2 AND anulado_at IS NULL`, [id, orgId]);
    return { ok: true };
  }

  async listar(orgId: string, doctorIds: string[], q: { desde?: string; hasta?: string; patientId?: string }) {
    const desde = /^\d{4}-\d{2}-\d{2}$/.test(String(q.desde)) ? q.desde : new Date(Date.now() - 31 * 86400_000).toISOString().slice(0, 10);
    const hasta = /^\d{4}-\d{2}-\d{2}$/.test(String(q.hasta)) ? q.hasta : '2999-12-31';
    const filas = await this.db.queryMany<any>(
      `SELECT c.id, c.numero, to_char(c.fecha,'YYYY-MM-DD') AS fecha, c.prestacion, c.importe::float AS importe, c.medio_pago, c.obra_social,
              c.factura_numero, c.anulado_at, c.patient_id, p.first_name || ' ' || p.last_name AS paciente
         FROM cobros_consulta c JOIN patients p ON p.id = c.patient_id
        WHERE c.organization_id = $1 AND c.doctor_id = ANY($2::uuid[]) AND c.fecha BETWEEN $3 AND $4
          AND ($5::uuid IS NULL OR c.patient_id = $5)
        ORDER BY c.fecha DESC, c.numero DESC LIMIT 300`, [orgId, doctorIds, desde, hasta, q.patientId || null]);
    const vivos = filas.filter((f) => !f.anulado_at);
    return {
      desde, hasta: q.hasta || null, cobros: filas,
      total: vivos.reduce((s, f) => s + Number(f.importe), 0), cantidad: vivos.length,
      sinFactura: vivos.filter((f) => !f.factura_numero).length,
    };
  }

  // ═══════════════════════ PDF ═══════════════════════

  async pdf(orgId: string, id: string): Promise<{ buffer: Buffer; filename: string }> {
    const c = await this.db.queryOne<any>(
      `SELECT c.*, to_char(c.fecha,'DD/MM/YYYY') AS fecha_txt, to_char(c.created_at AT TIME ZONE 'America/Argentina/Buenos_Aires','DD/MM/YYYY HH24:MI') AS emitido,
              p.first_name || ' ' || p.last_name AS paciente, p.dni,
              d.first_name || ' ' || d.last_name AS medico, d.title_prefix, d.specialty, d.medical_license, d.medical_license_province, d.signature_image,
              f.cuit, f.condicion_iva, f.razon_social, f.domicilio, o.name AS consultorio, o.address AS org_address, o.city AS org_city, o.phone AS org_phone
         FROM cobros_consulta c
         JOIN patients p ON p.id = c.patient_id
         JOIN doctors d ON d.id = c.doctor_id
         JOIN organizations o ON o.id = c.organization_id
         LEFT JOIN doctor_datos_fiscales f ON f.doctor_id = c.doctor_id
        WHERE c.id = $1 AND c.organization_id = $2`, [id, orgId]);
    if (!c) throw new NotFoundException('Comprobante no encontrado');
    const numero = String(c.numero).padStart(6, '0');
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `Comprobante de atención ${numero}`, Author: c.medico } });
    const out: Buffer[] = [];
    doc.on('data', (b: Buffer) => out.push(b));
    const fin = new Promise<Buffer>((ok) => doc.on('end', () => ok(Buffer.concat(out))));
    const L = 48, W = doc.page.width - 96;
    const pesos = (n: number) => '$ ' + Number(n).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    // Encabezado
    doc.roundedRect(L, 40, W, 96, 14).fill(VERDE);
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(18).text('Comprobante de atención', L + 20, 58);
    doc.font('Helvetica').fontSize(10).fillColor('#DFF0D8').text('Para presentar a la obra social o prepaga y solicitar el reintegro', L + 20, 82);
    doc.font('Helvetica-Bold').fontSize(11).fillColor('#FFFFFF').text(`N° ${numero}`, L + W - 160, 58, { width: 140, align: 'right' });
    doc.font('Helvetica').fontSize(9).fillColor('#DFF0D8').text(`Fecha de atención: ${c.fecha_txt}`, L + W - 220, 80, { width: 200, align: 'right' });
    if (c.anulado_at) {
      doc.save().rotate(-25, { origin: [300, 420] }).font('Helvetica-Bold').fontSize(80).fillColor('#C0392B').opacity(0.15).text('ANULADO', 90, 380).restore().opacity(1);
    }

    let y = 156;
    const bloque = (titulo: string, filas: [string, string | null | undefined][]) => {
      const visibles = filas.filter(([, v]) => v);
      const alto = 30 + visibles.length * 17;
      doc.roundedRect(L, y, W, alto, 12).lineWidth(0.8).strokeColor(LINEA).stroke();
      doc.font('Helvetica-Bold').fontSize(9).fillColor(GRIS2).text(titulo.toUpperCase(), L + 16, y + 11, { characterSpacing: 0.6 });
      let yy = y + 28;
      for (const [k, v] of visibles) {
        doc.font('Helvetica').fontSize(10).fillColor(GRIS).text(k, L + 16, yy, { width: 150 });
        doc.font('Helvetica-Bold').fontSize(10).fillColor(TINTA).text(String(v), L + 170, yy, { width: W - 186 });
        yy += 17;
      }
      y += alto + 12;
    };
    const titulo = c.title_prefix ? `${c.title_prefix} ` : 'Dr/a. ';
    bloque('Profesional', [
      ['Nombre', titulo + c.medico], ['Especialidad', c.specialty],
      ['Matrícula', c.medical_license ? `${c.medical_license}${c.medical_license_province ? ' · ' + c.medical_license_province : ''}` : null],
      ['CUIT', c.cuit], ['Condición fiscal', IVA[c.condicion_iva] || c.condicion_iva], ['Razón social', c.razon_social],
      ['Domicilio', c.domicilio || [c.org_address, c.org_city].filter(Boolean).join(', ') || null], ['Teléfono', c.org_phone],
    ]);
    bloque('Paciente', [['Nombre', c.paciente], ['DNI', c.dni], ['Obra social / prepaga', c.obra_social], ['N° de afiliado', c.nro_afiliado]]);
    bloque('Prestación', [
      ['Prestación', c.prestacion], ['Código', c.codigo_prestacion], ['Fecha', c.fecha_txt], ['Diagnóstico', c.diagnostico],
      ['Medio de pago', MEDIOS[c.medio_pago] || c.medio_pago],
      ['Factura', c.factura_numero ? `Factura C N° ${c.factura_numero}${c.factura_cae ? ' · CAE ' + c.factura_cae : ''}` : null],
    ]);

    // Importe
    doc.roundedRect(L, y, W, 58, 14).fill(SUAVE);
    doc.font('Helvetica').fontSize(11).fillColor('#3C763D').text('Importe abonado por el paciente', L + 18, y + 14);
    doc.font('Helvetica-Bold').fontSize(22).fillColor(VERDE).text(pesos(c.importe), L + 18, y + 14, { width: W - 36, align: 'right' });
    y += 78;

    doc.font('Helvetica').fontSize(9.5).fillColor(GRIS).text(
      `Dejo constancia de que ${c.paciente}${c.dni ? `, DNI ${c.dni},` : ''} fue atendido/a en la fecha indicada y abonó el importe detallado en forma particular.`,
      L, y, { width: W });
    y += 34;

    // Firma
    const fx = L + W - 200;
    const m = String(c.signature_image || '').match(/^data:image\/\w+;base64,(.+)$/);
    if (m) { try { doc.image(Buffer.from(m[1], 'base64'), fx + 30, y, { fit: [140, 60] }); } catch { /* firma ilegible */ } }
    doc.moveTo(fx, y + 66).lineTo(fx + 200, y + 66).lineWidth(0.8).strokeColor(GRIS2).stroke();
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor(TINTA).text(titulo + c.medico, fx, y + 72, { width: 200, align: 'center' });
    doc.font('Helvetica').fontSize(8.5).fillColor(GRIS).text(c.medical_license ? `M.P. ${c.medical_license}` : '', fx, y + 86, { width: 200, align: 'center' });

    doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(7.5).fillColor(GRIS2).text(
      `Este comprobante no reemplaza a la factura. ${c.factura_numero ? '' : 'Para el reintegro, la obra social suele pedir también la Factura C emitida en ARCA. '}Emitido el ${c.emitido} con TusRecetasMed · tusrecetasmed.com`,
      L, doc.page.height - 34, { width: W, align: 'center' });
    doc.end();
    const buffer = await fin;
    return { buffer, filename: `comprobante-${numero}-${String(c.paciente).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w]+/g, '-').toLowerCase()}.pdf` };
  }
}
