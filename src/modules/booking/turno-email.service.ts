import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../../database/database.service';
import { EmailService } from '../email/email.service';
import { correTareas } from '../../common/rol';

/** Datos de un turno para el email y el calendario */
interface TurnoMail {
  id: string; fecha: string; inicio: string; fin: string; status: string;
  email: string | null; nombre: string; medico: string; consultorio: string; direccion: string | null; token: string | null;
  slug: string | null; incompleto: boolean;
}

const esc = (s: string) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const icsTxt = (s: string) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
/** Hora de Argentina (UTC-3, sin horario de verano) → UTC en formato iCalendar */
const utc = (fecha: string, hora: string) => {
  const d = new Date(`${fecha}T${hora.slice(0, 5)}:00-03:00`);
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
};

/**
 * Email del turno al paciente (plan base, gratis): confirmación al reservar y recordatorio el día anterior,
 * con la invitación de calendario (.ics: iPhone, Google, Outlook), el botón "Agregar a Google Calendar"
 * y links para confirmar o cancelar.
 */
@Injectable()
export class TurnoEmailService implements OnModuleInit {
  private readonly logger = new Logger(TurnoEmailService.name);
  constructor(private db: DatabaseService, private email: EmailService, private config: ConfigService) {}

  onModuleInit() {
    if (!correTareas()) return;
    const tarea = () => this.db.conBloqueo('tarea:recordatorios-email', () => this.recordatorios()).catch((e) => this.logger.error(e.message));
    setInterval(tarea, 30 * 60_000);
    setTimeout(tarea, 90_000);
  }

  private get base() { return (this.config.get<string>('BASE_URL') || 'https://tusrecetasmed.com').replace(/\/$/, ''); }

  private async turno(where: string, param: string): Promise<TurnoMail | null> {
    return this.db.queryOne<TurnoMail>(
      `SELECT a.id, to_char(a.date,'YYYY-MM-DD') fecha, to_char(a.start_time,'HH24:MI') inicio,
              to_char(COALESCE(a.end_time, a.start_time + interval '30 minutes'),'HH24:MI') fin, a.status::text status,
              NULLIF(trim(p.email),'') email, p.first_name nombre, d.first_name || ' ' || d.last_name medico,
              o.name consultorio, o.address direccion,
              (SELECT br.confirmation_token FROM booking_requests br WHERE br.appointment_id = a.id ORDER BY br.created_at DESC LIMIT 1) token,
              (SELECT bs.public_slug FROM booking_settings bs WHERE bs.org_doctor_id = a.org_doctor_id LIMIT 1) slug,
              (NULLIF(trim(coalesce(p.dni,'')),'') IS NULL OR NULLIF(trim(coalesce(p.insurance_provider,'')),'') IS NULL OR p.date_of_birth IS NULL) incompleto
         FROM appointments a JOIN patients p ON p.id = a.patient_id
         JOIN organization_doctors od ON od.id = a.org_doctor_id JOIN doctors d ON d.id = od.doctor_id
         JOIN organizations o ON o.id = a.organization_id
        WHERE ${where}`, [param]);
  }

  async turnoPorToken(token: string) {
    return this.turno(`a.id = (SELECT appointment_id FROM booking_requests WHERE confirmation_token = $1 LIMIT 1)`, token);
  }

  /** Invitación de calendario estándar: la abre Calendario de iPhone, Google Calendar y Outlook */
  ics(t: TurnoMail): string {
    const lugar = [t.consultorio, t.direccion].filter(Boolean).join(' · ');
    const desc = `Turno con Dr/a. ${t.medico}.` + (t.token ? `\nVer, confirmar o cancelar: ${this.base}/api/v1/public/booking/status/${t.token}/turno` : '');
    return [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//TusRecetasMed//Turnos//ES', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      'BEGIN:VEVENT', `UID:turno-${t.id}@tusrecetasmed.com`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')}`,
      `DTSTART:${utc(t.fecha, t.inicio)}`, `DTEND:${utc(t.fecha, t.fin)}`,
      `SUMMARY:${icsTxt(`Turno con Dr/a. ${t.medico}`)}`, `LOCATION:${icsTxt(lugar)}`, `DESCRIPTION:${icsTxt(desc)}`,
      t.status === 'cancelled' ? 'STATUS:CANCELLED' : 'STATUS:CONFIRMED',
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsTxt(`Turno con Dr/a. ${t.medico}`)}`, 'TRIGGER:-PT2H', 'END:VALARM',
      'END:VEVENT', 'END:VCALENDAR', '',
    ].join('\r\n');
  }

  googleLink(t: TurnoMail): string {
    const q = new URLSearchParams({
      action: 'TEMPLATE', text: `Turno con Dr/a. ${t.medico}`, dates: `${utc(t.fecha, t.inicio)}/${utc(t.fecha, t.fin)}`,
      details: `Turno con Dr/a. ${t.medico}` + (t.token ? `\n${this.base}/api/v1/public/booking/status/${t.token}/turno` : ''),
      location: [t.consultorio, t.direccion].filter(Boolean).join(' · '),
    });
    return `https://calendar.google.com/calendar/render?${q}`;
  }

  private cuando(t: TurnoMail) {
    const d = new Date(`${t.fecha}T12:00:00Z`).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
    return `${d} a las ${t.inicio} hs`;
  }

  private html(t: TurnoMail, tipo: 'confirmacion' | 'recordatorio') {
    const b = this.base, tk = t.token;
    const btn = (href: string, txt: string, bg: string, fg = '#fff') =>
      `<a href="${href}" style="display:inline-block;background:${bg};color:${fg};text-decoration:none;font-weight:700;padding:12px 18px;border-radius:10px;margin:4px 6px 4px 0">${txt}</a>`;
    return this.email.wrapTemplate(`
      <h2 style="color:#1B2A20;margin-bottom:12px;">${tipo === 'confirmacion' ? 'Tu turno quedó reservado' : 'Te recordamos tu turno de mañana'}</h2>
      <p>Hola ${esc(t.nombre)},</p>
      <div style="background:#F5F8F4;border-radius:12px;padding:18px 20px;margin:14px 0;">
        <p style="margin:4px 0;font-size:17px"><strong>${esc(this.cuando(t))}</strong></p>
        <p style="margin:4px 0;">Dr/a. ${esc(t.medico)}</p>
        <p style="margin:4px 0;">${esc([t.consultorio, t.direccion].filter(Boolean).join(' · '))}</p>
      </div>
      <p style="margin:14px 0 6px;font-weight:700">Agregalo a tu calendario</p>
      ${btn(this.googleLink(t), '📅 Google Calendar', '#1a73e8')}
      ${tk ? btn(`${b}/api/v1/public/booking/status/${tk}/calendario.ics`, '🍎 iPhone / Outlook', '#111')
           : '<span style="color:#666;font-size:13px">En iPhone, tocá el archivo adjunto "turno.ics".</span>'}
      ${tk ? `<p style="margin:18px 0 6px;font-weight:700">${tipo === 'recordatorio' ? '¿Asistís?' : '¿Todo bien con el horario?'}</p>
      ${btn(`${b}/api/v1/public/booking/status/${tk}/turno?accion=confirmar`, '✓ Confirmo', '#1F6B36')}
      ${btn(`${b}/api/v1/public/booking/status/${tk}/turno?accion=cancelar`, 'Necesito cancelar', '#F2F2F2', '#A32F2F')}` : ''}
      ${t.incompleto && t.slug ? `<div style="margin-top:18px;padding:14px 16px;border-radius:12px;background:#FFF7E0"><strong>📝 Completá tus datos antes de la consulta</strong><br>
        <span style="font-size:14px">DNI, fecha de nacimiento y obra social. Así el día del turno no esperás en recepción.</span><br>
        ${btn(`${b}/registro/${t.slug}`, 'Completar mis datos', '#B07A00')}</div>` : ''}
      <p style="color:#666;font-size:12px;margin-top:18px">Si no podés asistir, avisá con tiempo así el horario lo puede usar otro paciente.</p>`);
  }

  private async enviar(t: TurnoMail, tipo: 'confirmacion' | 'recordatorio') {
    if (!t.email) return false;
    const subject = tipo === 'confirmacion' ? `Turno reservado: ${this.cuando(t)} · Dr/a. ${t.medico}` : `Mañana tenés turno con Dr/a. ${t.medico} a las ${t.inicio} hs`;
    return this.email.sendWithAttachment({
      to: t.email, subject, html: this.html(t, tipo),
      attachments: [{ filename: 'turno.ics', content: Buffer.from(this.ics(t)), contentType: 'text/calendar; charset=utf-8; method=PUBLISH' }],
    });
  }

  /** Confirmación al reservar (o al aprobar una solicitud). Silenciosa si el paciente no dejó email. */
  async confirmacion(appointmentId: string) {
    try {
      const t = await this.turno(`a.id = $1`, appointmentId);
      if (!t?.email || t.status === 'cancelled') return;
      if (await this.enviar(t, 'confirmacion')) await this.db.query(`UPDATE appointments SET email_confirmacion_at = now() WHERE id = $1`, [appointmentId]);
    } catch (e: any) { this.logger.warn(`Email de confirmación ${appointmentId}: ${e.message}`); }
  }

  /** Recordatorio por email del día anterior (cada 30 min revisa los turnos de mañana) */
  private async recordatorios() {
    const filas = await this.db.queryMany<{ id: string }>(
      `SELECT a.id FROM appointments a JOIN patients p ON p.id = a.patient_id
        WHERE a.date = (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date + 1
          AND a.status IN ('confirmed','pending') AND a.email_recordatorio_at IS NULL AND NULLIF(trim(p.email),'') IS NOT NULL
          AND (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::time >= '09:00'
        LIMIT 200`);
    for (const f of filas) {
      // Se marca antes de enviar: nunca se manda dos veces
      const ok = await this.db.queryOne(`UPDATE appointments SET email_recordatorio_at = now() WHERE id = $1 AND email_recordatorio_at IS NULL RETURNING id`, [f.id]);
      if (!ok) continue;
      const t = await this.turno(`a.id = $1`, f.id);
      if (t) await this.enviar(t, 'recordatorio').catch((e) => this.logger.warn(`Recordatorio email ${f.id}: ${e.message}`));
    }
    if (filas.length) this.logger.log(`Recordatorios por email: ${filas.length}`);
  }

  /** El paciente confirma desde el email */
  async confirmarPorEmail(token: string) {
    const t = await this.turnoPorToken(token);
    if (!t) return null;
    if (t.status !== 'cancelled') {
      await this.db.query(`UPDATE appointments SET paciente_confirmo_at = COALESCE(paciente_confirmo_at, now()), confirmado_por = COALESCE(confirmado_por, 'email') WHERE id = $1`, [t.id]);
    }
    return t;
  }
}
