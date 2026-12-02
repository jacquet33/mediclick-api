import { BadRequestException, HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'crypto';
import { DatabaseService } from '../../database/database.service';
import { EmailService } from '../email/email.service';
import { RegistroActividadService } from '../../common/registro-actividad.service';
import { cifrar, descifrar } from '../../common/cifrado';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32(buf: Buffer) {
  let bits = 0, val = 0, out = '';
  for (const b of buf) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
function desdeBase32(s: string) {
  let bits = 0, val = 0; const out: number[] = [];
  for (const ch of s.replace(/=+$/, '').toUpperCase()) { const i = B32.indexOf(ch); if (i < 0) continue; val = (val << 5) | i; bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
/** RFC 6238: HMAC-SHA1, 30 segundos, 6 dígitos */
export function totp(secreto: string, paso: number) {
  const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(paso));
  const h = createHmac('sha1', desdeBase32(secreto)).update(b).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000)).padStart(6, '0');
}
const igual = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const hashCodigo = (doctorId: string, codigo: string) => createHash('sha256').update(`${doctorId}:${codigo}`).digest('hex');

export const INACTIVIDAD_MIN = 30;   // la sesión de prescripción se cierra sola tras 30 min sin uso
export const DURACION_MAX_H = 12;    // y nunca dura más de 12 horas

/**
 * Doble factor para prescribir (Disp. 1/2025 DNSISA, Anexo I y II): código por mail como mínimo, o app de
 * autenticación (TOTP). Verificarlo abre una "sesión de prescripción" que la app manda en el header
 * X-Segundo-Factor; se cierra por inactividad.
 */
@Injectable()
export class SegundoFactorService {
  private readonly logger = new Logger('SegundoFactor');
  constructor(private db: DatabaseService, private email: EmailService, private registro: RegistroActividadService) {}

  private async doctor(doctorId: string) {
    const d = await this.db.queryOne(`SELECT id, email, first_name FROM doctors WHERE id = $1`, [doctorId]);
    if (!d) throw new BadRequestException('Usuario no encontrado');
    return d;
  }
  private async totpDe(doctorId: string) {
    return this.db.queryOne(`SELECT totp_secreto, totp_activo, totp_ultimo_paso FROM segundo_factor WHERE doctor_id = $1`, [doctorId]);
  }

  async estado(doctorId: string, sesionId?: string) {
    const d = await this.doctor(doctorId);
    const t = await this.totpDe(doctorId);
    const s = sesionId ? await this.sesionValida(doctorId, sesionId, false) : null;
    const [u, dom] = String(d.email).split('@');
    return {
      totpActivo: !!t?.totp_activo,
      email: `${u.slice(0, 2)}${'•'.repeat(Math.max(1, u.length - 2))}@${dom}`,
      sesionActiva: !!s,
      inactividadMin: INACTIVIDAD_MIN,
    };
  }

  /** Manda un código de 6 dígitos por mail (vale 10 minutos) */
  async enviarCodigo(doctorId: string, ip?: string) {
    const d = await this.doctor(doctorId);
    const recientes = await this.db.queryOne(`SELECT count(*)::int AS n FROM segundo_factor_codigos WHERE doctor_id = $1 AND created_at > now() - interval '1 hour'`, [doctorId]);
    if (recientes.n >= 6) throw new HttpException('Pediste muchos códigos. Esperá unos minutos y probá de nuevo.', HttpStatus.TOO_MANY_REQUESTS);
    const codigo = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.db.query(`UPDATE segundo_factor_codigos SET usado_at = now() WHERE doctor_id = $1 AND usado_at IS NULL`, [doctorId]);
    await this.db.query(`INSERT INTO segundo_factor_codigos (doctor_id, codigo_hash, expira_at) VALUES ($1, $2, now() + interval '10 minutes')`, [doctorId, hashCodigo(doctorId, codigo)]);
    await this.email.send({
      to: d.email,
      subject: `${codigo} es tu código para recetar en TusRecetasMed`,
      html: `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto">
        <h2 style="color:#1F5130">Código de verificación</h2>
        <p>Hola ${String(d.first_name || '').replace(/</g, '')}, usá este código para confirmar que sos vos antes de emitir recetas:</p>
        <p style="font-size:34px;letter-spacing:8px;font-weight:700;color:#1B2A20;background:#F5F8F4;padding:16px;text-align:center;border-radius:12px">${codigo}</p>
        <p style="color:#555">Vale 10 minutos. Si no lo pediste vos, cambiá tu contraseña y escribinos a support@tusrecetasmed.com.</p></div>`,
    });
    this.registro.registrar({ actorTipo: 'doctor', actorId: doctorId, accion: 'segundo_factor_codigo', recurso: 'doctor', recursoId: doctorId, ip });
    return { enviado: true, vence_min: 10 };
  }

  /** Verifica el código (app o mail) y abre la sesión de prescripción */
  async verificar(doctorId: string, codigo: string, ip?: string) {
    const c = String(codigo || '').replace(/\D/g, '');
    if (c.length !== 6) throw new BadRequestException('El código tiene 6 números');
    let metodo: 'totp' | 'email' | null = null;

    const t = await this.totpDe(doctorId);
    if (t?.totp_activo && t.totp_secreto) {
      const paso = this.pasoValido(descifrar(t.totp_secreto), c, t.totp_ultimo_paso);
      if (paso != null) {
        await this.db.query(`UPDATE segundo_factor SET totp_ultimo_paso = $2, updated_at = now() WHERE doctor_id = $1`, [doctorId, paso]);
        metodo = 'totp';
      }
    }
    if (!metodo) {
      const fila = await this.db.queryOne(
        `SELECT id, codigo_hash, intentos FROM segundo_factor_codigos WHERE doctor_id = $1 AND usado_at IS NULL AND expira_at > now() ORDER BY created_at DESC LIMIT 1`, [doctorId]);
      if (fila && fila.intentos < 5 && igual(fila.codigo_hash, hashCodigo(doctorId, c))) {
        await this.db.query(`UPDATE segundo_factor_codigos SET usado_at = now() WHERE id = $1`, [fila.id]);
        metodo = 'email';
      } else if (fila) {
        await this.db.query(`UPDATE segundo_factor_codigos SET intentos = intentos + 1 WHERE id = $1`, [fila.id]);
      }
    }
    if (!metodo) {
      this.registro.registrar({ actorTipo: 'doctor', actorId: doctorId, accion: 'segundo_factor_fallido', recurso: 'doctor', recursoId: doctorId, ip });
      throw new BadRequestException('El código no es correcto o venció. Pedí uno nuevo.');
    }
    const s = await this.db.queryOne(
      `INSERT INTO segundo_factor_sesiones (doctor_id, metodo, expira_at) VALUES ($1, $2, now() + interval '${DURACION_MAX_H} hours') RETURNING id, expira_at`,
      [doctorId, metodo]);
    this.registro.registrar({ actorTipo: 'doctor', actorId: doctorId, accion: 'segundo_factor_ok', recurso: 'doctor', recursoId: doctorId, ip, detalle: { metodo } });
    return { sesion: s.id, metodo, inactividadMin: INACTIVIDAD_MIN, expira_at: s.expira_at };
  }

  private pasoValido(secreto: string, codigo: string, ultimo?: number | string | null) {
    const ahora = Math.floor(Date.now() / 30000);
    for (const d of [0, -1, 1]) {
      const paso = ahora + d;
      if (ultimo != null && paso <= Number(ultimo)) continue;
      if (igual(totp(secreto, paso), codigo)) return paso;
    }
    return null;
  }

  /** Revisa la sesión de prescripción; con renovar=true extiende la inactividad */
  async sesionValida(doctorId: string, sesionId: string, renovar = true) {
    if (!/^[0-9a-f-]{36}$/i.test(String(sesionId || ''))) return null;
    const s = await this.db.queryOne(
      `SELECT id, metodo FROM segundo_factor_sesiones
        WHERE id = $1 AND doctor_id = $2 AND cerrada_at IS NULL AND expira_at > now() AND ultimo_uso_at > now() - interval '${INACTIVIDAD_MIN} minutes'`,
      [sesionId, doctorId]);
    if (s && renovar) await this.db.query(`UPDATE segundo_factor_sesiones SET ultimo_uso_at = now() WHERE id = $1`, [s.id]);
    return s;
  }

  /** Lanza 428 con code "segundo_factor" si no hay sesión válida: la app pide el código y reintenta */
  async exigir(doctorId: string, sesionId?: string) {
    const s = sesionId ? await this.sesionValida(doctorId, sesionId) : null;
    if (!s) {
      throw new HttpException({ statusCode: 428, code: 'segundo_factor', message: 'Para recetar confirmá que sos vos con el código de verificación.' }, 428);
    }
    return s.metodo as string;
  }

  async cerrar(doctorId: string, sesionId?: string) {
    if (sesionId) await this.db.query(`UPDATE segundo_factor_sesiones SET cerrada_at = now() WHERE id = $1 AND doctor_id = $2`, [sesionId, doctorId]).catch(() => undefined);
    return { ok: true };
  }

  // ── App de autenticación (TOTP) ──────────────────────────
  async iniciarTotp(doctorId: string) {
    const d = await this.doctor(doctorId);
    const secreto = base32(randomBytes(20));
    await this.db.query(
      `INSERT INTO segundo_factor (doctor_id, totp_secreto, totp_activo) VALUES ($1, $2, false)
       ON CONFLICT (doctor_id) DO UPDATE SET totp_secreto = CASE WHEN segundo_factor.totp_activo THEN segundo_factor.totp_secreto ELSE EXCLUDED.totp_secreto END, updated_at = now()`,
      [doctorId, cifrar(secreto)]);
    const t = await this.totpDe(doctorId);
    if (t.totp_activo) throw new BadRequestException('Ya tenés la app de autenticación activada');
    const s = descifrar(t.totp_secreto);
    const uri = `otpauth://totp/${encodeURIComponent('TusRecetasMed:' + d.email)}?secret=${s}&issuer=TusRecetasMed&algorithm=SHA1&digits=6&period=30`;
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const qr = await require('qrcode').toDataURL(uri, { width: 220, margin: 1, color: { dark: '#1B2A20', light: '#FFFFFF' } }).catch(() => null);
    return { secreto: s.replace(/(.{4})/g, '$1 ').trim(), uri, qr };
  }

  async activarTotp(doctorId: string, codigo: string, ip?: string) {
    const t = await this.totpDe(doctorId);
    if (!t?.totp_secreto) throw new BadRequestException('Primero escaneá el código QR');
    const paso = this.pasoValido(descifrar(t.totp_secreto), String(codigo || '').replace(/\D/g, ''), null);
    if (paso == null) throw new BadRequestException('El código no coincide. Revisá que la hora del celular esté bien.');
    await this.db.query(`UPDATE segundo_factor SET totp_activo = true, totp_ultimo_paso = $2, activado_at = now(), updated_at = now() WHERE doctor_id = $1`, [doctorId, paso]);
    this.registro.registrar({ actorTipo: 'doctor', actorId: doctorId, accion: 'totp_activado', recurso: 'doctor', recursoId: doctorId, ip });
    return { activo: true };
  }

  async desactivarTotp(doctorId: string, codigo: string, ip?: string) {
    const t = await this.totpDe(doctorId);
    if (!t?.totp_activo) return { activo: false };
    if (this.pasoValido(descifrar(t.totp_secreto), String(codigo || '').replace(/\D/g, ''), t.totp_ultimo_paso) == null) {
      throw new BadRequestException('El código no coincide');
    }
    await this.db.query(`UPDATE segundo_factor SET totp_activo = false, totp_secreto = NULL, updated_at = now() WHERE doctor_id = $1`, [doctorId]);
    this.registro.registrar({ actorTipo: 'doctor', actorId: doctorId, accion: 'totp_desactivado', recurso: 'doctor', recursoId: doctorId, ip });
    return { activo: false };
  }
}
