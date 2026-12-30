import { medicosDeSecretaria } from '../../common/secretaria';
import { hoyAR } from '../../common/fecha';
import { correTareas } from '../../common/rol';
import { BadRequestException, ForbiddenException, GoneException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'crypto';
import { DatabaseService } from '../../database/database.service';
import { WhatsappReminderService } from '../reminders/whatsapp-reminder.service';
import { WhatsappAccountService } from '../reminders/whatsapp-account.service';
import { PlanesService } from '../subscriptions/planes.service';
import { PushNotificationService } from '../push/push.service';
import { AppointmentService } from '../appointments/appointment.service';

const TZ = 'America/Argentina/Buenos_Aires';
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const DIAS_LINK = 180;          // el link del resumen vence a los 180 días
const MAX_FALLIDOS = 5;         // intentos de DNI antes de bloquear el link

export interface CierreConsultaDto {
  loQueVimos?: string;
  indicaciones?: string;
  controlFecha?: string | null;   // YYYY-MM-DD
  controlEnDias?: number | null;  // alternativa: "control en 90 días"
  controlConEstudios?: boolean;   // "cuando tenga los estudios realizados": sin fecha, se le recuerda a los N días
  estudios?: string | null;       // qué estudios se pidieron (para el mensaje)
  estudiosDias?: number | null;   // a los cuántos días se le recuerda (por defecto 15)
  recordarEnDias?: number | null; // avisarle al médico si en N días el paciente no volvió
  enviar?: boolean;               // mandar el resumen y programar seguimiento/control por WhatsApp
  consentimiento?: boolean;       // el paciente aceptó en el consultorio (si no lo aceptó al reservar)
  telefono?: string;
}

/** Clasifica la respuesta del paciente al seguimiento */
export function respuestaSeguimiento(texto: string): 'mejor' | 'igual' | 'peor' | null {
  const t = String(texto || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(estoy )?(mucho )?mejor( gracias)?$|^(estoy )?(muy )?bien( gracias)?$|^mejorando$/.test(t)) return 'mejor';
  if (/^(sigo )?igual( gracias)?$|^mas o menos$|^masomenos$/.test(t)) return 'igual';
  if (/^(estoy )?peor$|^(estoy )?mal$|^(estoy )?muy mal$/.test(t)) return 'peor';
  return null;
}

/**
 * Seguimiento post-consulta por WhatsApp:
 * 1. Resumen el mismo día (plantilla turno_finalizado_indicaciones, con link; el texto no tiene datos de salud).
 * 2. Seguimiento a los X días (plantilla seguimiento_consulta, botones Mejor / Igual / Peor).
 * 3. Aviso del control unas semanas antes (plantilla control_turno, botón para reservar).
 * 4. Pedido de reseña si responde que está mejor (texto libre, dentro de la ventana de 24 h que abre su respuesta).
 * Solo con consentimiento del paciente (Ley 25.326) y desde el WhatsApp del médico.
 */
@Injectable()
export class SeguimientoService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Seguimiento');
  private timer?: NodeJS.Timeout;

  constructor(
    private db: DatabaseService,
    private config: ConfigService,
    private wa: WhatsappReminderService,
    private cuentas: WhatsappAccountService,
    private planes: PlanesService,
    private push: PushNotificationService,
    private turnos: AppointmentService,
  ) {}

  private get base() { return (this.config.get<string>('BASE_URL') || 'https://tusrecetasmed.com').replace(/\/$/, ''); }

  onModuleInit() {
    if (!correTareas()) return;  // en el rol api las tareas corren en el worker
    const tarea = () => this.db.conBloqueo('tarea:seguimiento-pacientes', () => this.procesar()).catch((e) => this.logger.error(e.message));
    this.timer = setInterval(tarea, 5 * 60_000);
    setTimeout(tarea, 90_000);
    setTimeout(() => this.db.conBloqueo('tarea:plantillas-seguimiento', () => this.cuentas.sincronizarPlantillas())
      .catch((e) => this.logger.warn(`Plantillas: ${e.message}`)), 40_000);
  }

  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  // ═══════════════════════════ Lado del consultorio ═══════════════════════════

  private async turno(orgId: string, apptId: string) {
    const t = await this.db.queryOne<any>(
      `SELECT a.id, a.status, a.patient_id, a.organization_id, to_char(a.date,'YYYY-MM-DD') AS fecha, od.doctor_id,
              COALESCE(NULLIF(a.whatsapp_reminder_phone,''), p.phone) AS telefono, p.first_name, p.last_name, p.dni,
              p.wa_seguimiento_consent_at, p.wa_seguimiento_consent_origen
         FROM appointments a
         JOIN organization_doctors od ON od.id = a.org_doctor_id
         JOIN patients p ON p.id = a.patient_id
        WHERE a.id = $1 AND a.organization_id = $2`, [apptId, orgId]);
    if (!t) throw new NotFoundException('Turno no encontrado');
    return t;
  }

  async ajustes(doctorId: string) {
    const r = await this.db.queryOne<any>(
      `INSERT INTO doctor_reminder_settings (doctor_id) VALUES ($1)
       ON CONFLICT (doctor_id) DO UPDATE SET doctor_id = EXCLUDED.doctor_id
       RETURNING seguimiento_activo, seguimiento_dias, control_aviso_dias, resena_url`, [doctorId]);
    const cred = await this.cuentas.credenciales(doctorId);
    return {
      activo: r.seguimiento_activo, seguimientoDias: r.seguimiento_dias, controlAvisoDias: r.control_aviso_dias,
      resenaUrl: r.resena_url || '', whatsappConectado: !!cred || this.wa.centralMedicos,
    };
  }

  async guardarConfig(doctorId: string, b: { activo?: boolean; seguimientoDias?: number; controlAvisoDias?: number; resenaUrl?: string }) {
    await this.ajustes(doctorId);
    const dias = Math.min(Math.max(Math.round(Number(b.seguimientoDias ?? 7)), 1), 60);
    const aviso = Math.min(Math.max(Math.round(Number(b.controlAvisoDias ?? 14)), 1), 60);
    let url = String(b.resenaUrl || '').trim();
    if (url && !/^https:\/\/[^\s]+$/i.test(url)) throw new BadRequestException('El link de reseñas tiene que empezar con https://');
    if (url.length > 500) url = url.slice(0, 500);
    await this.db.query(
      `UPDATE doctor_reminder_settings SET seguimiento_activo = $2, seguimiento_dias = $3, control_aviso_dias = $4, resena_url = $5, updated_at = now()
        WHERE doctor_id = $1`, [doctorId, b.activo !== false, dias, aviso, url || null]);
    return this.ajustes(doctorId);
  }

  /** Datos para el formulario "Cerrar consulta" */
  async obtener(orgId: string, apptId: string) {
    const t = await this.turno(orgId, apptId);
    const cs = await this.db.queryOne<any>(
      `SELECT id, lo_que_vimos, indicaciones, to_char(control_fecha,'YYYY-MM-DD') AS control_fecha, resumen_pendiente, control_con_estudios, control_estudios,
              resumen_enviado_at, resumen_error, visto_at, seguimiento_at, seguimiento_enviado_at, seguimiento_respuesta,
              control_aviso_at, control_avisado_at, control_reservado_at
         FROM consulta_seguimientos WHERE appointment_id = $1`, [apptId]);
    const cfg = await this.ajustes(t.doctor_id);
    // Cómo va a salir el resumen: gratis (ventana abierta), a mano (modo sin costo) o con costo de Meta
    const abierta = await this.wa.ventana(await this.cuentas.credenciales(t.doctor_id), WhatsappReminderService.normalizarCelular(String(t.telefono || '')) || '');
    const envio = abierta ? 'gratis' : (await this.wa.soloGratis(t.doctor_id)) ? 'manual' : 'pago';
    return {
      envio,
      paciente: `${t.first_name || ''} ${t.last_name || ''}`.trim(),
      telefono: t.telefono || '',
      consentimiento: !!t.wa_seguimiento_consent_at,
      consentimientoOrigen: t.wa_seguimiento_consent_origen || null,
      config: cfg,
      seguimiento: cs,
    };
  }

  /** El médico cierra la consulta: guarda el resumen y, si corresponde, programa los mensajes */
  async cerrar(orgId: string, userId: string, apptId: string, dto: CierreConsultaDto) {
    const t = await this.turno(orgId, apptId);
    if (['cancelled', 'no_show'].includes(t.status)) throw new BadRequestException('El turno está cancelado o ausente');
    const loQueVimos = String(dto.loQueVimos || '').trim().slice(0, 2000);
    const indicaciones = String(dto.indicaciones || '').trim().slice(0, 3000);
    let control: string | null = null;
    if (dto.controlFecha) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dto.controlFecha)) throw new BadRequestException('Fecha de control inválida');
      control = dto.controlFecha;
    } else if (dto.controlEnDias && Number(dto.controlEnDias) > 0) {
      control = hoyAR(Math.min(Math.round(Number(dto.controlEnDias)), 730));
    }
    if (control && control <= hoyAR()) throw new BadRequestException('El control tiene que ser una fecha futura');
    const conEstudios = !!dto.controlConEstudios;
    if (conEstudios) control = null;
    const estudios = String(dto.estudios || '').trim().slice(0, 500) || null;
    const estudiosDias = Math.min(Math.max(Math.round(Number(dto.estudiosDias || 15)), 3), 120);
    if (!loQueVimos && !indicaciones && !control && !conEstudios) throw new BadRequestException('Completá al menos un campo: lo que vimos, indicaciones o próximo control');

    const enviar = dto.enviar !== false;
    let telefono: string | null = null;
    if (enviar) {
      telefono = WhatsappReminderService.normalizarCelular(String(dto.telefono || t.telefono || ''));
      if (!telefono) throw new BadRequestException('El paciente no tiene un celular válido para WhatsApp');
      if (!t.wa_seguimiento_consent_at) {
        if (!dto.consentimiento) throw new BadRequestException('Falta el consentimiento del paciente para recibir el resumen y el seguimiento por WhatsApp');
        await this.db.query(
          `UPDATE patients SET wa_seguimiento_consent_at = now(), wa_seguimiento_consent_origen = 'consultorio' WHERE id = $1`, [t.patient_id]);
        await this.db.query(`INSERT INTO audit_logs (doctor_id, action, entity_type, entity_id, details) VALUES ($1, 'consentimiento_wa_seguimiento', 'patient', $2, '{"origen":"consultorio"}')`,
          [userId, t.patient_id]).catch(() => {});
      }
      const cfg = await this.ajustes(t.doctor_id);
      if (!cfg.whatsappConectado) throw new BadRequestException('Conectá el WhatsApp Business del consultorio para enviar el resumen');
    }
    const settings = await this.db.queryOne<any>(
      `SELECT seguimiento_activo, seguimiento_dias, control_aviso_dias FROM doctor_reminder_settings WHERE doctor_id = $1`, [t.doctor_id]);

    const cs = await this.db.queryOne<any>(
      `INSERT INTO consulta_seguimientos (appointment_id, organization_id, doctor_id, patient_id, telefono, token, lo_que_vimos, indicaciones,
                                          control_fecha, resumen_pendiente, created_by,
                                          seguimiento_at, control_aviso_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::date, $10, $11,
               CASE WHEN $10 AND $12 THEN ((date_trunc('day', now() AT TIME ZONE '${TZ}') + make_interval(days => $13) + interval '10 hours') AT TIME ZONE '${TZ}') END,
               CASE WHEN $10 AND $9::date > (now() AT TIME ZONE '${TZ}')::date + 2
                    THEN GREATEST((($9::date - $14::int)::timestamp + interval '10 hours') AT TIME ZONE '${TZ}', now() + interval '1 day') END)
       ON CONFLICT (appointment_id) DO UPDATE SET
         telefono = EXCLUDED.telefono, lo_que_vimos = EXCLUDED.lo_que_vimos, indicaciones = EXCLUDED.indicaciones,
         control_fecha = EXCLUDED.control_fecha,
         resumen_pendiente = consulta_seguimientos.resumen_pendiente OR EXCLUDED.resumen_pendiente,
         seguimiento_at = COALESCE(consulta_seguimientos.seguimiento_at, EXCLUDED.seguimiento_at),
         control_aviso_at = CASE WHEN consulta_seguimientos.control_avisado_at IS NULL THEN EXCLUDED.control_aviso_at ELSE consulta_seguimientos.control_aviso_at END,
         control_omitido = NULL, updated_at = now()
       RETURNING id, resumen_enviado_at`,
      [apptId, orgId, t.doctor_id, t.patient_id, telefono ? '+' + telefono : null, randomBytes(18).toString('base64url'),
       loQueVimos || null, indicaciones || null, control, enviar, userId,
       settings?.seguimiento_activo !== false, Number(settings?.seguimiento_dias || 7), Number(settings?.control_aviso_dias || 14)],
    );

    // Control "con los estudios hechos": sin fecha, se le recuerda que saque turno a los N días
    await this.db.query(
      `UPDATE consulta_seguimientos SET control_con_estudios = $2, control_estudios = $3,
              control_aviso_at = CASE WHEN $2 AND control_avisado_at IS NULL AND resumen_pendiente THEN now() + make_interval(days => $4) ELSE control_aviso_at END
        WHERE id = $1`, [cs.id, conEstudios, conEstudios ? estudios : null, estudiosDias]);

    // El turno queda finalizado
    if (!['completed'].includes(t.status)) {
      await this.turnos.updateStatus(apptId, orgId, 'completed').catch(async () => {
        await this.db.query(`UPDATE appointments SET status = 'completed', updated_at = now() WHERE id = $1 AND status NOT IN ('cancelled','no_show')`, [apptId]);
      });
    }

    if (dto.recordarEnDias && Number(dto.recordarEnDias) > 0) {
      await this.crearRecordatorio(orgId, userId, t.doctor_id, { patientId: t.patient_id, appointmentId: apptId, enDias: Number(dto.recordarEnDias), soloSiNoVuelve: true,
        nota: 'No volvió desde la consulta del ' + this.fechaCorta(t.fecha) + '.' }).catch(() => {});
    }

    // Resumen: se envía ahora (si falla, el proceso lo reintenta)
    let envio: { ok: boolean; error?: string; manual?: { telefono: string; texto: string } } | null = null;
    if (enviar && !cs.resumen_enviado_at) envio = await this.enviarResumen(cs.id);
    return { ok: true, id: cs.id, resumenEnviado: envio ? envio.ok : !!cs.resumen_enviado_at, error: envio?.error || null, manual: envio?.manual || null };
  }

  // ═══════════════════════════ Envíos ═══════════════════════════

  private fechaCorta(iso: string) {
    const d = new Date(iso + 'T12:00:00Z');
    return `${DIAS[d.getUTCDay()]} ${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  }

  private cuandoControl(iso: string) {
    const d = new Date(iso + 'T12:00:00Z');
    const dias = Math.round((d.getTime() - Date.now()) / 86400_000);
    if (dias <= 45) return `el ${this.fechaCorta(iso)}`;
    return MESES[d.getUTCMonth()] + (d.getUTCFullYear() !== new Date().getUTCFullYear() ? ` de ${d.getUTCFullYear()}` : '');
  }

  private async datos(id: string) {
    return this.db.queryOne<any>(
      `SELECT cs.*, to_char(a.date,'YYYY-MM-DD') AS fecha_turno, to_char(cs.control_fecha,'YYYY-MM-DD') AS control_iso,
              p.first_name, d.first_name || ' ' || d.last_name AS medico, bs.public_slug
         FROM consulta_seguimientos cs
         JOIN appointments a ON a.id = cs.appointment_id
         JOIN patients p ON p.id = cs.patient_id
         JOIN doctors d ON d.id = cs.doctor_id
         LEFT JOIN booking_settings bs ON bs.org_doctor_id = a.org_doctor_id
        WHERE cs.id = $1`, [id]);
  }

  /** Envía una plantilla controlando WhatsApp conectado y cupo del plan. Devuelve el wamid o lanza error. */
  private async plantilla(c: any, nombre: string, vars: string[], boton: string | undefined, tipo: string) {
    const cred = await this.cuentas.credenciales(c.doctor_id);
    if (!cred && !this.wa.centralMedicos) throw new Error('El médico no tiene su WhatsApp conectado');
    const cupo = await this.planes.puedeEnviarWaAuto(c.doctor_id);
    if (!cupo.ok) throw new Error(`Se alcanzó el cupo de ${cupo.limite} avisos automáticos del mes`);
    const to = String(c.telefono || '').replace(/\D/g, '');
    const wamid = await this.wa.enviarPlantillaMedico(to, nombre, vars, cred, boton);
    await this.planes.registrarEnvio(c.doctor_id, tipo, c.telefono, c.appointment_id, wamid);
    return wamid;
  }

  /** Texto del resumen para mandar como mensaje común (sin datos de salud: el contenido se ve en el link con parte del DNI) */
  private textoResumen(c: any) {
    return `${this.saludoResumen(c)}\n\n${this.base}/consulta/${c.token}\n\nPor seguridad te va a pedir parte de tu DNI.`;
  }

  private saludoResumen(c: any) {
    return `Hola ${c.first_name || ''}, Dr/a. ${c.medico} te envió las indicaciones de tu consulta del ${this.fechaCorta(c.fecha_turno)}.`;
  }

  /** Primero gratis (si el paciente escribió en las últimas 24 h); si no, la plantilla paga, que el modo sin costo bloquea */
  private async mandarResumen(c: any) {
    const cred = await this.cuentas.credenciales(c.doctor_id);
    let wamid: string | null;
    try {
      wamid = await this.wa.enviarLibre(String(c.telefono || '').replace(/\D/g, ''), 
        `${this.saludoResumen(c)}\n\nPor seguridad te va a pedir parte de tu DNI.`, cred, { texto: 'Ver mis indicaciones', url: `${this.base}/consulta/${c.token}` });
    } catch (e: any) {
      if (e?.message !== 'SIN_VENTANA') throw e;
      return this.plantilla(c, 'turno_finalizado_indicaciones', [c.first_name || 'paciente', c.medico, this.fechaCorta(c.fecha_turno)], c.token, 'resumen');
    }
    await this.planes.registrarEnvio(c.doctor_id, 'resumen', c.telefono, c.appointment_id, wamid, false);
    return wamid;
  }

  async enviarResumen(id: string): Promise<{ ok: boolean; error?: string; manual?: { telefono: string; texto: string } }> {
    const c = await this.datos(id);
    if (!c || c.resumen_enviado_at || !c.resumen_pendiente) return { ok: !!c?.resumen_enviado_at };
    // Se marca antes de enviar para no duplicar si corren dos procesos
    const tomado = await this.db.queryOne(
      `UPDATE consulta_seguimientos SET resumen_enviado_at = now(), resumen_intentos = resumen_intentos + 1
        WHERE id = $1 AND resumen_enviado_at IS NULL RETURNING id`, [id]);
    if (!tomado) return { ok: true };
    try {
      const wamid = await this.mandarResumen(c);
      await this.db.query(`UPDATE consulta_seguimientos SET resumen_wamid = $2, resumen_error = NULL WHERE id = $1`, [id, wamid]);
      return { ok: true };
    } catch (e: any) {
      const msg = this.errorLegible(e);
      await this.db.query(`UPDATE consulta_seguimientos SET resumen_enviado_at = NULL, resumen_error = $2 WHERE id = $1`, [id, msg]);
      this.logger.warn(`Resumen ${id}: ${msg}`);
      // Siempre queda la salida de mandarlo desde el WhatsApp del consultorio con el mensaje ya escrito
      return { ok: false, error: msg, manual: { telefono: String(c.telefono || '').replace(/\D/g, ''), texto: this.textoResumen(c) } };
    }
  }

  private errorLegible(e: any) {
    const m = String(e?.message || e);
    if (m === 'SIN_VENTANA') return 'Tenés activado el modo sin costo de Meta y el paciente no escribió en las últimas 24 horas';
    if (/13200[01]|template.*(not|does not) exist|Template name does not exist/i.test(m)) return 'La plantilla todavía está en aprobación por Meta: se reintenta automáticamente';
    if (/131026|131030|not in allowed list/i.test(m)) return 'El número no tiene WhatsApp o no es válido';
    return m.replace(/\d{9,}/g, '#').slice(0, 300);
  }

  private reintentable(msg: string) { return /aprobación|cupo/i.test(msg); }

  async procesar() {
    const horario = await this.db.queryOne<{ ok: boolean }>(
      `SELECT extract(hour from now() AT TIME ZONE '${TZ}') BETWEEN 9 AND 19 AS ok`);
    let n = 0;

    // 1. Resúmenes pendientes (reintentos)
    const resumenes = await this.db.queryMany<{ id: string }>(
      `SELECT id FROM consulta_seguimientos
        WHERE resumen_pendiente AND EXISTS (SELECT 1 FROM doctors d WHERE d.id = consulta_seguimientos.doctor_id AND d.is_active) AND resumen_enviado_at IS NULL AND resumen_intentos < 15
          AND created_at > now() - interval '3 days'
          AND (resumen_error IS NULL OR resumen_error ~* 'aprobación|cupo')
          AND updated_at < now() - interval '20 minutes'
        LIMIT 30`);
    for (const r of resumenes) { await this.db.query(`UPDATE consulta_seguimientos SET updated_at = now() WHERE id = $1`, [r.id]); if ((await this.enviarResumen(r.id)).ok) n++; }

    if (horario?.ok) {
      // 2. Seguimiento a los X días
      const seg = await this.db.queryMany<{ id: string }>(
        `UPDATE consulta_seguimientos SET seguimiento_enviado_at = now()
          WHERE id IN (SELECT id FROM consulta_seguimientos
                        WHERE seguimiento_at <= now() AND EXISTS (SELECT 1 FROM doctors d WHERE d.id = consulta_seguimientos.doctor_id AND d.is_active) AND seguimiento_enviado_at IS NULL AND seguimiento_at > now() - interval '4 days'
                        LIMIT 40 FOR UPDATE SKIP LOCKED)
          RETURNING id`);
      for (const { id } of seg) {
        const c = await this.datos(id);
        try {
          await this.plantilla(c, 'seguimiento_consulta', [c.first_name || 'paciente', this.fechaCorta(c.fecha_turno), c.medico], undefined, 'seguimiento');
          await this.db.query(`UPDATE consulta_seguimientos SET seguimiento_error = NULL WHERE id = $1`, [id]);
          n++;
        } catch (e: any) {
          const msg = this.errorLegible(e);
          await this.db.query(
            `UPDATE consulta_seguimientos SET seguimiento_enviado_at = NULL, seguimiento_error = $2,
                    seguimiento_at = CASE WHEN $3 THEN now() + interval '3 hours' ELSE now() - interval '10 days' END WHERE id = $1`,
            [id, msg, this.reintentable(msg)]);
        }
      }

      // 3. Aviso de control (si el paciente no sacó turno por su cuenta)
      const ctl = await this.db.queryMany<{ id: string }>(
        `UPDATE consulta_seguimientos SET control_avisado_at = now()
          WHERE id IN (SELECT id FROM consulta_seguimientos
                        WHERE control_aviso_at <= now() AND EXISTS (SELECT 1 FROM doctors d WHERE d.id = consulta_seguimientos.doctor_id AND d.is_active) AND control_avisado_at IS NULL AND control_omitido IS NULL
                          AND (control_fecha >= (now() AT TIME ZONE '${TZ}')::date OR control_con_estudios)
                        LIMIT 40 FOR UPDATE SKIP LOCKED)
          RETURNING id`);
      for (const { id } of ctl) {
        const c = await this.datos(id);
        const yaTiene = await this.db.queryOne(
          `SELECT 1 FROM appointments a JOIN organization_doctors od ON od.id = a.org_doctor_id
            WHERE a.patient_id = $1 AND od.doctor_id = $2 AND a.id <> $3
              AND a.status NOT IN ('cancelled','no_show') AND a.date >= (now() AT TIME ZONE '${TZ}')::date`,
          [c.patient_id, c.doctor_id, c.appointment_id]);
        const omitir = yaTiene ? 'ya_tenia_turno' : !c.public_slug ? 'sin_pagina_de_reservas' : null;
        if (omitir) {
          await this.db.query(`UPDATE consulta_seguimientos SET control_avisado_at = NULL, control_omitido = $2 WHERE id = $1`, [id, omitir]);
          continue;
        }
        try {
          await this.plantilla(c, 'control_turno', [c.first_name || 'paciente', c.medico, c.control_con_estudios ? 'cuando tengas los resultados de los estudios' : this.cuandoControl(c.control_iso)], c.public_slug, 'control');
          await this.db.query(`UPDATE consulta_seguimientos SET control_error = NULL WHERE id = $1`, [id]);
          n++;
        } catch (e: any) {
          const msg = this.errorLegible(e);
          await this.db.query(
            `UPDATE consulta_seguimientos SET control_avisado_at = NULL, control_error = $2,
                    control_aviso_at = CASE WHEN $3 THEN now() + interval '3 hours' END,
                    control_omitido = CASE WHEN $3 THEN NULL ELSE 'error' END WHERE id = $1`,
            [id, msg, this.reintentable(msg)]);
        }
      }
    }

    // 4. ¿Volvió? Turno nuevo con el mismo médico dentro de los 90 días posteriores al aviso de control
    await this.db.query(
      `UPDATE consulta_seguimientos cs SET control_reservado_at = x.created_at, control_appointment_id = x.id
         FROM (SELECT DISTINCT ON (c.id) c.id AS cs_id, a.id, a.created_at
                 FROM consulta_seguimientos c
                 JOIN appointments a ON a.patient_id = c.patient_id
                 JOIN organization_doctors od ON od.id = a.org_doctor_id AND od.doctor_id = c.doctor_id
                WHERE c.control_avisado_at IS NOT NULL AND c.control_reservado_at IS NULL
                  AND c.control_avisado_at > now() - interval '90 days' AND a.id <> c.appointment_id
                  AND a.created_at > c.control_avisado_at AND a.created_at < c.control_avisado_at + interval '90 days'
                  AND a.status <> 'cancelled'
                ORDER BY c.id, a.created_at) x
        WHERE cs.id = x.cs_id`);
    // 5. Recordatorios del médico que vencieron
    if (horario?.ok) n += await this.procesarRecordatorios();
    if (n) this.logger.log(`Seguimiento de pacientes: ${n} mensajes/avisos enviados`);
    return { enviados: n };
  }

  // ═══════════════════════════ Recordatorios para el médico ═══════════════════════════

  /** "Avisame en un mes si no volvió": se descarta solo si el paciente sacó turno o escribió por WhatsApp */
  private async procesarRecordatorios() {
    const due = await this.db.queryMany<any>(
      `SELECT r.*, p.first_name || ' ' || p.last_name AS paciente, p.phone
         FROM recordatorios_medico r JOIN patients p ON p.id = r.patient_id
        WHERE r.estado = 'pendiente' AND r.avisar_at <= now() LIMIT 100`);
    let n = 0;
    for (const r of due) {
      if (r.condicion === 'si_no_volvio') {
        const turno = await this.db.queryOne(
          `SELECT 1 FROM appointments a JOIN organization_doctors od ON od.id = a.org_doctor_id
            WHERE a.patient_id = $1 AND od.doctor_id = $2 AND a.created_at > $3 AND a.status <> 'cancelled'
              AND ($4::uuid IS NULL OR a.id <> $4)`, [r.patient_id, r.doctor_id, r.created_at, r.appointment_id]);
        const tel = String(r.phone || '').replace(/\D/g, '').slice(-10);
        const escribio = !turno && tel.length >= 8 ? await this.db.queryOne(
          `SELECT 1 FROM whatsapp_events WHERE kind = 'message' AND created_at > $1
              AND right(regexp_replace(COALESCE(from_phone, ''), '\\D', '', 'g'), 10) = $2 LIMIT 1`, [r.created_at, tel]) : null;
        if (turno || escribio) {
          await this.db.query(`UPDATE recordatorios_medico SET estado = 'resuelto', resuelto_motivo = $2 WHERE id = $1`,
            [r.id, turno ? 'volvio_turno' : 'escribio']);
          continue;
        }
      }
      const titulo = r.condicion === 'si_no_volvio' ? `🔔 ${r.paciente} no volvió` : `🔔 Recordatorio: ${r.paciente}`;
      const cuerpo = r.nota ? String(r.nota).slice(0, 160) : (r.condicion === 'si_no_volvio' ? 'No sacó turno ni escribió desde que lo pediste. ¿Le escribís?' : 'Tenías que hacer un seguimiento de este paciente.');
      await this.db.query(`UPDATE recordatorios_medico SET estado = 'avisado', avisado_at = now() WHERE id = $1`, [r.id]);
      await this.db.query(
        `INSERT INTO inbox_notifications (recipient_type, recipient_id, title, body, category, data) VALUES ('doctor', $1, $2, $3, 'seguimiento', $4)`,
        [r.doctor_id, titulo, cuerpo, JSON.stringify({ link: '/portal#seguimiento', patientId: r.patient_id, recordatorioId: r.id })]).catch(() => {});
      this.push.sendToDoctor(r.doctor_id, { title: titulo, body: cuerpo, data: { type: 'recordatorio', patientId: r.patient_id }, sound: 'default' }).catch(() => {});
      n++;
    }
    return n;
  }

  async crearRecordatorio(orgId: string, userId: string, doctorId: string, b: { patientId?: string; appointmentId?: string; nota?: string; enDias?: number; fecha?: string; soloSiNoVuelve?: boolean }) {
    const pac = await this.db.queryOne(`SELECT id FROM patients WHERE id = $1 AND organization_id = $2`, [b.patientId, orgId]);
    if (!pac) throw new NotFoundException('Paciente no encontrado');
    let avisar: Date;
    if (b.fecha && /^\d{4}-\d{2}-\d{2}/.test(b.fecha)) avisar = new Date(b.fecha.length === 10 ? `${b.fecha}T10:00:00-03:00` : b.fecha);
    else avisar = new Date(Date.now() + Math.min(Math.max(Number(b.enDias || 30), 1), 730) * 86400_000);
    if (isNaN(avisar.getTime()) || avisar.getTime() < Date.now() - 60_000) throw new BadRequestException('La fecha del recordatorio tiene que ser futura');
    // A las 10 de la mañana (hora Argentina) del día elegido, si no vino una hora exacta
    if (!b.fecha || b.fecha.length === 10) avisar = new Date(avisar.toISOString().slice(0, 10) + 'T10:00:00-03:00');
    const r = await this.db.queryOne(
      `INSERT INTO recordatorios_medico (organization_id, doctor_id, patient_id, appointment_id, nota, avisar_at, condicion, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, avisar_at, condicion`,
      [orgId, doctorId, b.patientId, b.appointmentId || null, String(b.nota || '').trim().slice(0, 500) || null, avisar.toISOString(),
       b.soloSiNoVuelve === false ? 'siempre' : 'si_no_volvio', userId]);
    return { ok: true, ...r };
  }

  async recordatorios(doctorIds: string[], patientId?: string) {
    return this.db.queryMany(
      `SELECT r.id, r.patient_id, p.first_name || ' ' || p.last_name AS paciente, p.phone AS telefono, r.nota, r.avisar_at, r.condicion,
              r.estado, r.resuelto_motivo, r.avisado_at, r.created_at
         FROM recordatorios_medico r JOIN patients p ON p.id = r.patient_id
        WHERE r.doctor_id = ANY($1::uuid[]) AND ($2::uuid IS NULL OR r.patient_id = $2)
          AND (r.estado IN ('pendiente','avisado') OR ($2::uuid IS NOT NULL AND r.created_at > now() - interval '1 year'))
        ORDER BY (r.estado = 'avisado') DESC, r.avisar_at LIMIT 100`, [doctorIds, patientId || null]);
  }

  async cambiarRecordatorio(doctorIds: string[], id: string, estado: 'resuelto' | 'cancelado') {
    await this.db.query(
      `UPDATE recordatorios_medico SET estado = $3, resuelto_motivo = CASE WHEN $3 = 'resuelto' THEN 'hecho' END
        WHERE id = $1 AND doctor_id = ANY($2::uuid[])`, [id, doctorIds, estado]);
    return { ok: true };
  }

  /** Ficha de seguimiento de un paciente: consultas con resumen, respuestas y recordatorios */
  async paciente(orgId: string, doctorIds: string[], patientId: string) {
    const p = await this.db.queryOne<any>(
      `SELECT id, first_name || ' ' || last_name AS nombre, phone, wa_seguimiento_consent_at, wa_seguimiento_consent_origen
         FROM patients WHERE id = $1 AND organization_id = $2`, [patientId, orgId]);
    if (!p) throw new NotFoundException('Paciente no encontrado');
    const consultas = await this.db.queryMany(
      `SELECT cs.id, cs.appointment_id, to_char(a.date,'YYYY-MM-DD') AS fecha, cs.lo_que_vimos, cs.indicaciones,
              to_char(cs.control_fecha,'YYYY-MM-DD') AS control_fecha, cs.resumen_enviado_at, cs.resumen_error, cs.visto_at,
              cs.seguimiento_at, cs.seguimiento_enviado_at, cs.seguimiento_respuesta, cs.seguimiento_comentario, cs.seguimiento_respondido_at,
              cs.control_aviso_at, cs.control_avisado_at, cs.control_omitido, cs.control_reservado_at
         FROM consulta_seguimientos cs JOIN appointments a ON a.id = cs.appointment_id
        WHERE cs.patient_id = $1 AND cs.doctor_id = ANY($2::uuid[])
        ORDER BY a.date DESC LIMIT 30`, [patientId, doctorIds]);
    return {
      paciente: p.nombre, telefono: p.phone, consentimiento: !!p.wa_seguimiento_consent_at, consentimientoOrigen: p.wa_seguimiento_consent_origen,
      consultas, recordatorios: await this.recordatorios(doctorIds, patientId),
    };
  }

  /** Mandar ya el "¿cómo seguís?" de una consulta (en horario se envía en el próximo ciclo) */
  async seguimientoAhora(doctorIds: string[], id: string) {
    const r = await this.db.queryOne(
      `UPDATE consulta_seguimientos SET seguimiento_at = now(), seguimiento_enviado_at = NULL, seguimiento_respondido_at = NULL,
              seguimiento_respuesta = NULL, seguimiento_comentario = NULL, seguimiento_error = NULL, seguimiento_revisado_at = NULL, updated_at = now()
        WHERE id = $1 AND doctor_id = ANY($2::uuid[]) AND telefono IS NOT NULL RETURNING id`, [id, doctorIds]);
    if (!r) throw new BadRequestException('Esa consulta no tiene WhatsApp del paciente para el seguimiento');
    const h = await this.db.queryOne<{ ok: boolean }>(`SELECT extract(hour from now() AT TIME ZONE '${TZ}') BETWEEN 9 AND 19 AS ok`);
    if (h?.ok) setImmediate(() => this.db.conBloqueo('tarea:seguimiento-pacientes', () => this.procesar()).catch(() => {}));
    return { ok: true, programado: h?.ok ? 'ahora' : 'mañana a partir de las 9' };
  }

  // ═══════════════════════════ Respuestas del paciente ═══════════════════════════

  /**
   * Llamado desde el webhook con cada mensaje entrante. Si es la respuesta a un seguimiento la registra,
   * avisa al consultorio y devuelve el texto para responderle. null = no es una respuesta a un seguimiento.
   */
  async registrarRespuesta(clave10: string, doctorIds: string[] | null, texto: string, esBoton: boolean, puedeConfirmarTurno: boolean) {
    const c = await this.db.queryOne<any>(
      `SELECT cs.id, cs.doctor_id, cs.patient_id, cs.appointment_id, cs.seguimiento_enviado_at, p.first_name,
              p.first_name || ' ' || p.last_name AS paciente, d.first_name || ' ' || d.last_name AS medico,
              rs.resena_url, bs.public_slug
         FROM consulta_seguimientos cs
         JOIN patients p ON p.id = cs.patient_id
         JOIN doctors d ON d.id = cs.doctor_id
         JOIN appointments a ON a.id = cs.appointment_id
         LEFT JOIN booking_settings bs ON bs.org_doctor_id = a.org_doctor_id
         LEFT JOIN doctor_reminder_settings rs ON rs.doctor_id = cs.doctor_id
        WHERE right(regexp_replace(COALESCE(cs.telefono, ''), '\\D', '', 'g'), 10) = $1
          AND cs.seguimiento_enviado_at > now() - interval '5 days' AND cs.seguimiento_respondido_at IS NULL
          AND ($2::uuid[] IS NULL OR cs.doctor_id = ANY($2::uuid[]))
        ORDER BY cs.seguimiento_enviado_at DESC LIMIT 1`, [clave10, doctorIds]);
    if (!c) return null;
    let r: 'mejor' | 'igual' | 'peor' | 'otro' | null = respuestaSeguimiento(texto);
    // Texto libre: cuenta como respuesta si llega dentro de las 48 h y no es una confirmación de turno
    if (!r && !esBoton && !puedeConfirmarTurno && String(texto || '').trim().length >= 2
        && new Date(c.seguimiento_enviado_at).getTime() > Date.now() - 48 * 3600_000) r = 'otro';
    if (!r) return null;

    await this.db.query(
      `UPDATE consulta_seguimientos SET seguimiento_respuesta = $2, seguimiento_comentario = $3, seguimiento_respondido_at = now(), updated_at = now()
        WHERE id = $1`, [c.id, r, r === 'otro' ? String(texto).slice(0, 1000) : null]);

    if (r !== 'mejor') {
      const titulo = r === 'peor' ? `⚠️ ${c.paciente} dice que está peor` : r === 'igual' ? `${c.paciente} sigue igual` : `${c.paciente} respondió al seguimiento`;
      const cuerpo = r === 'otro' ? `"${String(texto).slice(0, 140)}"` : 'Respondió al seguimiento por WhatsApp después de la consulta. Conviene contactarlo.';
      await this.db.query(
        `INSERT INTO inbox_notifications (recipient_type, recipient_id, title, body, category, data)
         VALUES ('doctor', $1, $2, $3, 'seguimiento', $4)`,
        [c.doctor_id, titulo, cuerpo, JSON.stringify({ link: '/portal#seguimiento', patientId: c.patient_id })]).catch(() => {});
      this.push.sendToDoctor(c.doctor_id, { title: titulo, body: cuerpo, data: { type: 'seguimiento', patientId: c.patient_id }, sound: 'default' }).catch(() => {});
    }

    const nombre = c.first_name || '';
    if (r === 'mejor') {
      if (c.resena_url) {
        await this.db.query(`UPDATE consulta_seguimientos SET resena_pedida_at = now() WHERE id = $1`, [c.id]);
        return { doctorId: c.doctor_id, mensaje: `¡Qué bueno, ${nombre}! Gracias por contarnos. Si la atención de Dr/a. ${c.medico} te sirvió, nos ayudaría mucho una reseña: ${c.resena_url}` };
      }
      return { doctorId: c.doctor_id, mensaje: `¡Qué bueno, ${nombre}! Gracias por contarnos. Cualquier cosa, escribinos por acá.` };
    }
    if (r === 'peor') return { doctorId: c.doctor_id, mensaje: `Gracias por avisar, ${nombre}. Ya le avisamos a Dr/a. ${c.medico} para que el consultorio se comunique con vos. Si es urgente, acudí a una guardia o llamá al 107.` };
    if (r === 'igual') return { doctorId: c.doctor_id, mensaje: `Gracias por avisar, ${nombre}. Le pasamos tu respuesta a Dr/a. ${c.medico}.${c.public_slug ? ` Si necesitás un turno antes: ${this.base}/reservar/${c.public_slug}` : ''} Si empeorás o es urgente, acudí a una guardia o llamá al 107.` };
    return { doctorId: c.doctor_id, mensaje: `Gracias, ${nombre}. Le pasamos tu mensaje a Dr/a. ${c.medico}. Si es urgente, acudí a una guardia o llamá al 107.` };
  }

  /**
   * Duda sobre las indicaciones (botón "Tengo una duda" del resumen, o escrita con sus palabras): es un paciente que ya
   * se atendió, así que no se le ofrece reservar. Avisa al médico y devuelve la respuesta. null = no es una duda de una consulta.
   */
  async registrarDuda(clave10: string, doctorIds: string[] | null, texto: string) {
    const t = String(texto || '');
    const boton = /tengo una duda sobre las indicaciones/i.test(t);
    if (!boton && !(/\bdudas?\b/i.test(t) && /indicaci|medicaci|medicamento|tratamiento|remedio|estudios/i.test(t))) return null;
    const c = await this.db.queryOne<any>(
      `SELECT cs.doctor_id, cs.patient_id, p.first_name, p.first_name || ' ' || p.last_name AS paciente,
              d.first_name || ' ' || d.last_name AS medico, to_char(a.date,'YYYY-MM-DD') AS fecha
         FROM consulta_seguimientos cs
         JOIN patients p ON p.id = cs.patient_id
         JOIN doctors d ON d.id = cs.doctor_id
         JOIN appointments a ON a.id = cs.appointment_id
        WHERE right(regexp_replace(COALESCE(cs.telefono, ''), '\\D', '', 'g'), 10) = $1
          AND cs.created_at > now() - interval '${DIAS_LINK} days'
          AND ($2::uuid[] IS NULL OR cs.doctor_id = ANY($2::uuid[]))
        ORDER BY cs.created_at DESC LIMIT 1`, [clave10, doctorIds]);
    if (!c && !boton) return null;
    const pregunta = boton ? t.replace(/^[\s\S]*?tengo una duda sobre las indicaciones[\s:.]*/i, '').trim() : t.trim();
    if (c) {
      const titulo = `💬 ${c.paciente} tiene una duda sobre sus indicaciones`;
      await this.db.query(
        `INSERT INTO inbox_notifications (recipient_type, recipient_id, title, body, category, data) VALUES ('doctor', $1, $2, $3, 'seguimiento', $4)`,
        [c.doctor_id, titulo, pregunta ? `"${pregunta.slice(0, 300)}"` : 'Te está escribiendo por WhatsApp.', JSON.stringify({ link: '/portal#seguimiento', patientId: c.patient_id })]).catch(() => {});
      this.push.sendToDoctor(c.doctor_id, { title: titulo, body: 'Respondele por el WhatsApp del consultorio.', data: { type: 'seguimiento', patientId: c.patient_id }, sound: 'default' }).catch(() => {});
    }
    const hola = `Hola${c?.first_name ? ' ' + c.first_name : ''}`;
    const sobre = c ? ` de tu consulta del ${this.fechaCorta(c.fecha)} con Dr/a. ${c.medico}` : '';
    const mensaje = (pregunta
      ? `${hola}, recibimos tu duda sobre las indicaciones${sobre}. ${c ? 'Ya le avisamos al consultorio y te responden' : 'El consultorio te responde'} por este chat.`
      : `${hola}, contanos cuál es tu duda sobre las indicaciones${sobre}. Escribila acá y el consultorio te responde por este chat.`)
      + '\n\nSi es urgente, no esperes la respuesta: acudí a una guardia o llamá al 107.';
    return { doctorId: c?.doctor_id || null, mensaje };
  }

  /** El paciente responde BAJA: se retira el consentimiento y se cancelan los mensajes pendientes */
  async baja(clave10: string, doctorIds: string[] | null): Promise<boolean> {
    const filas = await this.db.queryMany<{ patient_id: string }>(
      `UPDATE consulta_seguimientos SET seguimiento_at = NULL, control_aviso_at = NULL, resumen_pendiente = false,
              control_omitido = COALESCE(control_omitido, 'baja'), updated_at = now()
        WHERE right(regexp_replace(COALESCE(telefono, ''), '\\D', '', 'g'), 10) = $1
          AND ($2::uuid[] IS NULL OR doctor_id = ANY($2::uuid[]))
          AND created_at > now() - interval '1 year'
        RETURNING patient_id`, [clave10, doctorIds]);
    const ids = [...new Set(filas.map((f) => f.patient_id))];
    if (!ids.length) return false;
    await this.db.query(`UPDATE patients SET wa_seguimiento_consent_at = NULL, wa_seguimiento_consent_origen = 'baja' WHERE id = ANY($1::uuid[])`, [ids]);
    return true;
  }

  // ═══════════════════════════ Página pública del resumen ═══════════════════════════

  private async porToken(token: string) {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(String(token || ''))) throw new NotFoundException('Link inválido');
    const c = await this.db.queryOne<any>(
      `SELECT cs.*, to_char(a.date,'YYYY-MM-DD') AS fecha_turno, to_char(cs.control_fecha,'YYYY-MM-DD') AS control_iso,
              p.first_name, p.dni, d.first_name || ' ' || d.last_name AS medico, d.specialty, o.name AS consultorio,
              bs.public_slug, bs.tema, d.avatar_url, (d.is_active AND COALESCE(bs.is_enabled, false)) AS reserva_activa
         FROM consulta_seguimientos cs
         JOIN appointments a ON a.id = cs.appointment_id
         JOIN patients p ON p.id = cs.patient_id
         JOIN doctors d ON d.id = cs.doctor_id
         JOIN organizations o ON o.id = cs.organization_id
         LEFT JOIN booking_settings bs ON bs.org_doctor_id = a.org_doctor_id
        WHERE cs.token = $1`, [token]);
    if (!c) throw new NotFoundException('Link inválido');
    if (new Date(c.created_at).getTime() < Date.now() - DIAS_LINK * 86400_000) throw new GoneException('Este link venció. Pedile el resumen al consultorio.');
    return c;
  }

  private verificacion(c: any): { tipo: 'dni' | 'celular'; digitos: number; valor: string } {
    const dni = String(c.dni || '').replace(/\D/g, '');
    if (dni.length >= 6) return { tipo: 'dni', digitos: 3, valor: dni.slice(-3) };
    return { tipo: 'celular', digitos: 4, valor: String(c.telefono || '').replace(/\D/g, '').slice(-4) };
  }

  async publicoInfo(token: string) {
    const c = await this.porToken(token);
    const v = this.verificacion(c);
    return {
      medico: c.medico, consultorio: c.consultorio, fecha: this.fechaCorta(c.fecha_turno), tema: c.tema || null, foto: c.avatar_url || null,
      verificacion: { tipo: v.tipo, digitos: v.digitos }, bloqueado: c.accesos_fallidos >= MAX_FALLIDOS,
    };
  }

  async publicoVer(token: string, digitos: string) {
    const c = await this.porToken(token);
    if (c.accesos_fallidos >= MAX_FALLIDOS) throw new ForbiddenException('Se bloqueó el link por intentos fallidos. Pedile al consultorio que te lo reenvíe.');
    const v = this.verificacion(c);
    if (!v.valor || String(digitos || '').replace(/\D/g, '') !== v.valor) {
      await this.db.query(`UPDATE consulta_seguimientos SET accesos_fallidos = accesos_fallidos + 1 WHERE id = $1`, [c.id]);
      const quedan = MAX_FALLIDOS - c.accesos_fallidos - 1;
      throw new BadRequestException(quedan > 0 ? `Los números no coinciden. Te quedan ${quedan} intentos.` : 'Se bloqueó el link por intentos fallidos. Pedile al consultorio que te lo reenvíe.');
    }
    await this.db.query(`UPDATE consulta_seguimientos SET visto_at = COALESCE(visto_at, now()), vistas = vistas + 1, accesos_fallidos = 0 WHERE id = $1`, [c.id]);
    return {
      paciente: c.first_name, medico: c.medico, especialidad: c.specialty || null, consultorio: c.consultorio,
      fecha: this.fechaCorta(c.fecha_turno),
      loQueVimos: c.lo_que_vimos, indicaciones: c.indicaciones,
      control: c.control_iso ? { fecha: c.control_iso, texto: this.cuandoControl(c.control_iso) }
        : c.control_con_estudios ? { fecha: null, conEstudios: true, estudios: c.control_estudios || null, texto: 'cuando tengas los resultados de los estudios' + (c.control_estudios ? ` (${c.control_estudios})` : '') } : null,
      reservar: c.public_slug && c.reserva_activa ? `${this.base}/reservar/${c.public_slug}` : null,
      foto: c.avatar_url || null,
      whatsapp: await this.whatsappConsultorio(c.doctor_id),
      // Acceso a su historia: 'crear' si todavía no tiene cuenta, 'ingresar' si ya la tiene
      historia: String(c.dni || '').replace(/\D/g, '').length < 6 ? null
        : (await this.db.queryOne(`SELECT 1 FROM patient_auth WHERE patient_id = $1`, [c.patient_id])) ? 'ingresar' : 'crear',
    };
  }

  /** Número del consultorio para que el paciente escriba si tiene dudas (y así quede abierta la ventana de 24 h) */
  private async whatsappConsultorio(doctorId: string): Promise<string | null> {
    const propio = await this.db.queryOne<any>(`SELECT w.display_phone FROM doctor_whatsapp_accounts w JOIN doctors d ON d.id = w.doctor_id WHERE w.doctor_id = $1 AND d.is_active`, [doctorId]).catch(() => null);
    const n = String((propio || await this.cuentas.cuentaCompartida(doctorId))?.display_phone || '').replace(/\D/g, '');
    return n.length >= 10 ? n : null;
  }

  /** PDF para guardar o imprimir. Pide la misma verificación que la página. */
  async publicoPdf(token: string, digitos: string): Promise<Buffer> {
    const d = await this.publicoVer(token, digitos);
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const PDFDocument = require('pdfkit');
    const doc = new PDFDocument({ size: 'A4', margin: 56, info: { Title: 'Indicaciones de tu consulta' } });
    const partes: Buffer[] = [];
    doc.on('data', (b: Buffer) => partes.push(b));
    const fin = new Promise<Buffer>((ok) => doc.on('end', () => ok(Buffer.concat(partes))));
    doc.font('Helvetica-Bold').fontSize(20).fillColor('#16233A').text('Indicaciones de tu consulta');
    doc.moveDown(0.3).font('Helvetica').fontSize(11).fillColor('#4E5A6E')
      .text([d.paciente, `Consulta del ${d.fecha}`].filter(Boolean).join(' · '))
      .text([`Dr/a. ${d.medico}`, d.especialidad, d.consultorio].filter(Boolean).join(' · '));
    doc.moveDown(0.8).moveTo(56, doc.y).lineTo(539, doc.y).strokeColor('#D5DCE8').stroke();
    const seccion = (t: string, x?: string | null) => {
      if (!x) return;
      doc.moveDown(1).font('Helvetica-Bold').fontSize(12).fillColor('#1E3A5F').text(t);
      doc.moveDown(0.3).font('Helvetica').fontSize(12).fillColor('#16233A').text(x, { lineGap: 4 });
    };
    seccion('Indicaciones', d.indicaciones);
    seccion('Lo que vimos', d.loQueVimos);
    seccion('Próximo control', d.control && d.control.texto.charAt(0).toUpperCase() + d.control.texto.slice(1));
    doc.moveDown(2).fontSize(9).fillColor('#4E5A6E').text('Este resumen es personal y no reemplaza la consulta médica. Si tenés una urgencia, acudí a una guardia o llamá al 107.');
    doc.end();
    return fin;
  }

  // ═══════════════════════════ Panel ═══════════════════════════

  async metricas(doctorIds: string[], dias = 90) {
    const d = Math.min(Math.max(Math.round(dias), 7), 365);
    const r = await this.db.queryOne<any>(
      `SELECT count(*) FILTER (WHERE resumen_enviado_at IS NOT NULL)::int AS resumenes,
              count(*) FILTER (WHERE visto_at IS NOT NULL)::int AS resumenes_vistos,
              count(*) FILTER (WHERE seguimiento_enviado_at IS NOT NULL)::int AS seguimientos,
              count(*) FILTER (WHERE seguimiento_respondido_at IS NOT NULL)::int AS respuestas,
              count(*) FILTER (WHERE seguimiento_respuesta = 'mejor')::int AS mejor,
              count(*) FILTER (WHERE seguimiento_respuesta = 'igual')::int AS igual,
              count(*) FILTER (WHERE seguimiento_respuesta = 'peor')::int AS peor,
              count(*) FILTER (WHERE control_fecha IS NOT NULL)::int AS controles_indicados,
              count(*) FILTER (WHERE control_avisado_at IS NOT NULL)::int AS controles_avisados,
              count(*) FILTER (WHERE control_reservado_at IS NOT NULL)::int AS volvieron,
              count(*) FILTER (WHERE control_omitido = 'ya_tenia_turno')::int AS ya_tenian_turno,
              count(*) FILTER (WHERE resena_pedida_at IS NOT NULL)::int AS resenas_pedidas
         FROM consulta_seguimientos
        WHERE doctor_id = ANY($1::uuid[]) AND created_at > now() - make_interval(days => $2)`, [doctorIds, d]);
    return { dias: d, ...r };
  }

  async alertas(doctorIds: string[]) {
    return this.db.queryMany(
      `SELECT cs.id, cs.patient_id, p.first_name || ' ' || p.last_name AS paciente, cs.telefono, cs.seguimiento_respuesta AS respuesta,
              cs.seguimiento_comentario AS comentario, cs.seguimiento_respondido_at AS respondido_at, to_char(a.date,'YYYY-MM-DD') AS fecha_consulta
         FROM consulta_seguimientos cs
         JOIN patients p ON p.id = cs.patient_id
         JOIN appointments a ON a.id = cs.appointment_id
        WHERE cs.doctor_id = ANY($1::uuid[]) AND cs.seguimiento_respuesta IN ('igual','peor','otro')
          AND cs.seguimiento_revisado_at IS NULL AND cs.seguimiento_respondido_at > now() - interval '30 days'
        ORDER BY (cs.seguimiento_respuesta = 'peor') DESC, cs.seguimiento_respondido_at DESC LIMIT 50`, [doctorIds]);
  }

  async revisado(doctorIds: string[], id: string) {
    await this.db.query(`UPDATE consulta_seguimientos SET seguimiento_revisado_at = now() WHERE id = $1 AND doctor_id = ANY($2::uuid[])`, [id, doctorIds]);
    return { ok: true };
  }

  /** Médicos cuyos datos ve el usuario: el propio, o los del consultorio si es secretaria */
  async medicosVisibles(orgId: string, doctorId: string, tipo: string) {
    if (tipo === 'doctor') return [doctorId];
    const r = await this.db.queryMany<{ doctor_id: string }>(`SELECT doctor_id FROM organization_doctors WHERE organization_id = $1`, [orgId]);
    const asignados = await medicosDeSecretaria(this.db, orgId, doctorId);
    return r.map((x) => x.doctor_id).filter((d) => !asignados || asignados.includes(d));
  }

  /** Para el administrador: resultados por médico (pilotos) */
  async metricasAdmin(adminId: string) {
    const a = await this.db.queryOne(`SELECT is_platform_admin FROM doctors WHERE id = $1`, [adminId]);
    if (!a?.is_platform_admin) throw new ForbiddenException('Solo administradores');
    return this.db.queryMany(
      `SELECT d.first_name || ' ' || d.last_name AS medico,
              count(*) FILTER (WHERE resumen_enviado_at IS NOT NULL)::int AS resumenes,
              count(*) FILTER (WHERE seguimiento_respondido_at IS NOT NULL)::int AS respuestas,
              count(*) FILTER (WHERE control_avisado_at IS NOT NULL)::int AS controles_avisados,
              count(*) FILTER (WHERE control_reservado_at IS NOT NULL)::int AS volvieron
         FROM consulta_seguimientos cs JOIN doctors d ON d.id = cs.doctor_id
        WHERE cs.created_at > now() - interval '180 days'
        GROUP BY d.id, d.first_name, d.last_name ORDER BY volvieron DESC, resumenes DESC`);
  }
}
