import { BadRequestException, Controller, Get, Injectable, NotFoundException, Param, Post, Body, Req } from '@nestjs/common';
import { Request } from 'express';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { DatabaseService } from '../../database/database.service';
import { RegistroActividadService } from '../../common/registro-actividad.service';
import { claves, cifrar, descifrar } from '../../common/cifrado';
import { Public } from '../../common/guards/auth.guard';
import { PublicThrottle, StrictThrottle } from '../../common/decorators/throttle.decorator';
import { ipDe } from '../auth/segundo-factor.controller';

const PASO_SEG = 60;          // el token cambia cada minuto
const VENTANA = 2;            // se aceptan los 2 minutos anteriores (lo que tarda en dictarlo)
const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const soloDni = (d: any) => String(d || '').replace(/\D/g, '');

/**
 * Token digital para retirar medicamentos (Res. 638/2026 MS).
 * Cada receta tiene un enlace personal del paciente (/retirar/<id>, se le manda por mail/WhatsApp y está en
 * su portal). Ahí ve un código de 6 dígitos que cambia cada minuto y puede autorizar a otra persona con su DNI.
 * La farmacia pide ese código y el DNI de quien retira: sin código válido no se registra la dispensa.
 */
@Injectable()
export class RetiroService {
  constructor(private db: DatabaseService, private registro: RegistroActividadService) {}

  /** Crea el enlace de retiro de una receta (al emitirla). Devuelve el id para armar la URL. */
  async crear(prescriptionId: string, client?: any): Promise<string> {
    const id = randomBytes(18).toString('base64url');
    const q = client || this.db;
    await q.query(`UPDATE prescriptions SET retiro_hash = $2, retiro_id_cifrado = $3, retiro_nonce = $4 WHERE id = $1`,
      [prescriptionId, sha(id), cifrar(id), randomBytes(16).toString('hex')]);
    return id;
  }

  /** URL del enlace de retiro (la crea si la receta no la tenía) */
  async url(prescriptionId: string) {
    const r = await this.db.queryOne(`SELECT retiro_id_cifrado, tipo FROM prescriptions WHERE id = $1`, [prescriptionId]);
    if (!r || r.tipo === 'practica') return null;
    let id: string;
    try { id = r.retiro_id_cifrado ? descifrar(r.retiro_id_cifrado) : await this.crear(prescriptionId); }
    catch { id = await this.crear(prescriptionId); }
    return `${process.env.BASE_URL || 'https://tusrecetasmed.com'}/retirar/${id}`;
  }

  private codigo(rxId: string, nonce: string, paso: number) {
    const h = createHmac('sha256', claves()[0].key).update(`retiro|${rxId}|${nonce}|${paso}`).digest();
    return String(h.readUInt32BE(h[h.length - 1] & 15) % 1_000_000).padStart(6, '0');
  }

  /** ¿El código que dicta el paciente (o su autorizado) es el de esta receta? */
  tokenValido(rx: { id: string; retiro_nonce?: string }, token: string) {
    const t = soloDni(token);
    if (!rx.retiro_nonce || t.length !== 6) return false;
    const ahora = Math.floor(Date.now() / 1000 / PASO_SEG);
    for (let d = 0; d <= VENTANA; d++) {
      if (timingSafeEqual(Buffer.from(this.codigo(rx.id, rx.retiro_nonce, ahora - d)), Buffer.from(t))) return true;
    }
    return false;
  }

  private async porEnlace(id: string) {
    if (!/^[A-Za-z0-9_-]{20,40}$/.test(String(id || ''))) throw new NotFoundException('Enlace inválido');
    const rx = await this.db.queryOne(
      `SELECT rx.id, rx.status, rx.tipo, rx.starts_at, rx.issued_at, rx.expires_at, rx.retiro_nonce, rx.verification_code,
              p.first_name, p.last_name, p.dni, d.first_name AS d_fn, d.last_name AS d_ln
         FROM prescriptions rx JOIN patients p ON p.id = rx.patient_id JOIN doctors d ON d.id = rx.doctor_id
        WHERE rx.retiro_hash = $1`, [sha(id)]);
    if (!rx) throw new NotFoundException('Enlace inválido o vencido');
    return rx;
  }

  /** Lo que ve el paciente en su enlace: el token del minuto y sus autorizados */
  async ver(id: string, ip?: string) {
    const rx = await this.porEnlace(id);
    const ahoraSeg = Date.now() / 1000;
    const paso = Math.floor(ahoraSeg / PASO_SEG);
    const items = await this.db.queryMany(
      `SELECT COALESCE(generic_name, medication_name) AS nombre, presentation, COALESCE(quantity,1) AS cantidad, COALESCE(dispensed_quantity,0) AS entregado
         FROM prescription_items WHERE prescription_id = $1 ORDER BY sort_order, created_at`, [rx.id]);
    const delegaciones = await this.db.queryMany(
      `SELECT id, nombre, vinculo, '•••' || right(dni, 3) AS dni, created_at FROM retiro_delegaciones WHERE prescription_id = $1 AND revocada_at IS NULL ORDER BY created_at`, [rx.id]);
    const vencida = rx.expires_at && new Date(rx.expires_at) < new Date();
    return {
      paciente: `${rx.first_name} ${String(rx.last_name || '').charAt(0)}.`,
      medico: `${rx.d_fn} ${rx.d_ln}`,
      codigoReceta: rx.verification_code,
      estado: rx.status === 'cancelled' ? 'anulada' : rx.status === 'dispensed' ? 'dispensada' : vencida ? 'vencida' : 'vigente',
      desde: rx.starts_at || rx.issued_at, vence: rx.expires_at,
      token: rx.tipo === 'practica' ? null : this.codigo(rx.id, rx.retiro_nonce, paso),
      segundos: Math.ceil((paso + 1) * PASO_SEG - ahoraSeg),
      items, delegaciones,
    };
  }

  async delegar(id: string, dto: { dni?: string; nombre?: string; vinculo?: string }, ip?: string) {
    const rx = await this.porEnlace(id);
    const dni = soloDni(dto.dni);
    const nombre = String(dto.nombre || '').trim().slice(0, 160);
    if (dni.length < 7 || dni.length > 9) throw new BadRequestException('Ingresá el DNI de la persona, sin puntos');
    if (nombre.length < 3) throw new BadRequestException('Ingresá el nombre y apellido de la persona');
    if (dni === soloDni(rx.dni)) throw new BadRequestException('Ese es tu propio DNI: no hace falta autorizarte');
    const activas = await this.db.queryMany(`SELECT dni FROM retiro_delegaciones WHERE prescription_id = $1 AND revocada_at IS NULL`, [rx.id]);
    if (activas.some((a) => a.dni === dni)) throw new BadRequestException('Esa persona ya está autorizada');
    if (activas.length >= 3) throw new BadRequestException('Podés autorizar hasta 3 personas por receta. Quitá una para sumar otra.');
    const r = await this.db.queryOne(
      `INSERT INTO retiro_delegaciones (prescription_id, dni, nombre, vinculo, creada_ip) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [rx.id, dni, nombre, String(dto.vinculo || '').trim().slice(0, 60) || null, ip || null]);
    this.registro.registrar({ actorTipo: 'patient', accion: 'retiro_autorizado', recurso: 'receta', recursoId: rx.id, ip, detalle: { delegacion: r.id, dni, nombre } });
    return { ok: true, id: r.id };
  }

  async revocar(id: string, delegacionId: string, ip?: string) {
    const rx = await this.porEnlace(id);
    const r = await this.db.queryOne(
      `UPDATE retiro_delegaciones SET revocada_at = now() WHERE id = $1 AND prescription_id = $2 AND revocada_at IS NULL RETURNING id`, [delegacionId, rx.id]);
    if (!r) throw new NotFoundException('Autorización no encontrada');
    this.registro.registrar({ actorTipo: 'patient', accion: 'retiro_autorizacion_quitada', recurso: 'receta', recursoId: rx.id, ip, detalle: { delegacion: delegacionId } });
    return { ok: true };
  }

  /** Quién puede retirar: el titular o una persona autorizada vigente */
  async quienRetira(rx: { id: string; p_dni: string }, dniIn: string) {
    const dni = soloDni(dniIn);
    if (dni.length < 7) throw new BadRequestException('Ingresá el DNI de quien retira los medicamentos');
    if (dni === soloDni(rx.p_dni)) return { tipo: 'titular' as const, dni, delegacion: null as any };
    const d = await this.db.queryOne(`SELECT id, nombre FROM retiro_delegaciones WHERE prescription_id = $1 AND dni = $2 AND revocada_at IS NULL`, [rx.id, dni]);
    if (!d) throw new BadRequestException('Esa persona no está autorizada por el paciente. El paciente puede autorizarla desde su enlace de retiro.');
    return { tipo: 'tercero' as const, dni, delegacion: d };
  }
}

@Public()
@Controller('api/v1/public/retiro')
export class RetiroController {
  constructor(private retiro: RetiroService) {}

  @Get(':id')
  @PublicThrottle()
  ver(@Param('id') id: string, @Req() req: Request) { return this.retiro.ver(id, ipDe(req)); }

  @Post(':id/autorizar')
  @StrictThrottle()
  delegar(@Param('id') id: string, @Body() body: any, @Req() req: Request) { return this.retiro.delegar(id, body || {}, ipDe(req)); }

  @Post(':id/autorizados/:did/quitar')
  @StrictThrottle()
  revocar(@Param('id') id: string, @Param('did') did: string, @Req() req: Request) { return this.retiro.revocar(id, did, ipDe(req)); }
}
