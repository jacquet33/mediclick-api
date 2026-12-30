import { medicosDeSecretaria } from '../../common/secretaria';
import { PushNotificationService } from '../push/push.service';
import { bloquearAgenda } from '../../common/agenda';
import { Injectable, BadRequestException, NotFoundException, ConflictException, Logger, Inject, forwardRef } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { OrganizationService } from '../organizations/organization.service';
import { WaitlistService } from '../waitlist/waitlist.service';
import { WhatsappReminderService } from '../reminders/whatsapp-reminder.service';

// ─── DTOs ───────────────────────────────────────────────────

export interface CreateAppointmentDto {
  patientId: string;
  doctorId: string;         // El doctor que atiende
  date: string;             // "2026-08-28"
  startTime: string;        // "09:30"
  endTime: string;          // "10:00"
  reason?: string;
  isFirstVisit?: boolean;
  isOnline?: boolean;
  roomNumber?: string;
}

export interface ConflictDetail {
  appointmentId: string;
  organizationId: string;
  organizationName: string;
  patientName: string;
  date: string;
  startTime: string;
  endTime: string;
  status: string;
}

export interface ConflictCheckResult {
  hasConflict: boolean;
  conflicts: ConflictDetail[];
}

export interface AvailableSlot {
  startTime: string;
  endTime: string;
  isAvailable: boolean;
  conflictOrg?: string;     // Si está ocupado, en qué org
}

/** Normaliza horas: "9:05", "09:05", "09:05:00" y "5:13 p. m." (teléfonos con reloj de 12 h) → "HH:MM" */
function hora(v: any, campo: string): string {
  const m = String(v ?? '').trim().toLowerCase().match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap])?\.?\s*(?:m\.?)?$/);
  if (!m) throw new BadRequestException(`Formato de hora inválido en ${campo}: usá HH:MM`);
  let h = Number(m[1]); const min = Number(m[2]);
  if (m[3] === 'p' && h < 12) h += 12;
  if (m[3] === 'a' && h === 12) h = 0;
  if (h > 23 || min > 59) throw new BadRequestException(`Hora inválida en ${campo}`);
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

@Injectable()
export class AppointmentService {
  private readonly logger = new Logger(AppointmentService.name);

  constructor(
    private db: DatabaseService,
    private orgService: OrganizationService,
    @Inject(forwardRef(() => WaitlistService)) private waitlistService: WaitlistService,
    @Inject(forwardRef(() => WhatsappReminderService)) private waReminder: WhatsappReminderService,
    private push: PushNotificationService,
  ) {}

  // ═══════════════════════════════════════════════════════════
  // DETECCIÓN DE CONFLICTOS CROSS-CONSULTORIO
  // ═══════════════════════════════════════════════════════════

  /**
   * Busca conflictos de horario para un doctor en TODAS sus organizaciones.
   * 
   * Un conflicto existe cuando:
   *   - Mismo doctor
   *   - Misma fecha
   *   - Los rangos horarios se superponen (parcial o total)
   *   - El turno existente NO está cancelado ni fue no-show
   * 
   * Excluye opcionalmente un appointmentId (para edición de turnos).
   */
  async checkConflicts(
    doctorId: string,
    date: string,
    startTime: string,
    endTime: string,
    excludeAppointmentId?: string,
    /** Transacción en curso: con el bloqueo de agenda tomado, lo que se lee acá ya no cambia hasta guardar */
    tx?: { query: (q: string, p?: any[]) => Promise<any> },
  ): Promise<ConflictCheckResult> {
    
    const query = `
      SELECT 
        a.id AS appointment_id,
        a.organization_id,
        o.name AS organization_name,
        p.first_name || ' ' || p.last_name AS patient_name,
        a.date::text,
        a.start_time::text,
        a.end_time::text,
        a.status
      FROM appointments a
      JOIN organization_doctors od ON od.id = a.org_doctor_id
      JOIN organizations o ON o.id = a.organization_id
      JOIN patients p ON p.id = a.patient_id
      WHERE od.doctor_id = $1                           -- Mismo doctor
        AND a.date = $2::date                           -- Misma fecha
        AND a.status NOT IN ('cancelled', 'no_show')    -- Turnos activos
        AND (
          -- Superposición de rangos: A empieza antes de que B termine
          -- Y A termina después de que B empiece
          (a.start_time < $4::time AND a.end_time > $3::time)
        )
        ${excludeAppointmentId ? 'AND a.id != $5' : ''}
      ORDER BY a.start_time
    `;

    const params = excludeAppointmentId
      ? [doctorId, date, startTime, endTime, excludeAppointmentId]
      : [doctorId, date, startTime, endTime];

    const conflicts: ConflictDetail[] = tx ? (await tx.query(query, params)).rows : await this.db.queryMany<ConflictDetail>(query, params);

    return {
      hasConflict: conflicts.length > 0,
      conflicts,
    };
  }

  /** Los datos de turnos de otro consultorio solo los ve el propio médico; para el resto quedan como "Ocupado" */
  private ocultarAjenos(conflicts: ConflictDetail[], orgId: string, userId: string | null, doctorId: string): ConflictDetail[] {
    if (userId && userId === doctorId) return conflicts;
    return (conflicts as any[]).map((c) => c.organization_id === orgId ? c
      : { ...c, appointment_id: null, organization_id: null, organization_name: 'otro consultorio', patient_name: 'Ocupado' });
  }

  /** Consulta de conflictos desde la API: el médico tiene que ser de este consultorio */
  async checkConflictsFor(orgId: string, userId: string, doctorId: string, date: string, startTime: string, endTime: string): Promise<ConflictCheckResult> {
    if (doctorId !== userId) await this.orgService.getOrgDoctorId(orgId, doctorId);
    const r = await this.checkConflicts(doctorId, date, startTime, endTime);
    return { ...r, conflicts: this.ocultarAjenos(r.conflicts, orgId, userId, doctorId) };
  }

  // ═══════════════════════════════════════════════════════════
  // CREAR TURNO (con validación de conflictos)
  // ═══════════════════════════════════════════════════════════

  /**
   * Crea un turno nuevo.
   * 
   * Flujo:
   *   1. Validar que el doctor pertenece a la org
   *   2. Validar que el paciente pertenece a la org
   *   3. Verificar conflictos cross-org
   *   4. Si hay conflicto → error con detalle
   *   5. Si no hay conflicto → crear turno
   *   6. Crear notificación para el paciente
   */
  async create(
    organizationId: string,
    createdById: string,
    createdByType: 'doctor' | 'secretary',
    dto: CreateAppointmentDto,
    forceCreate: boolean = false,     // Forzar creación ignorando conflictos
  ) {
    // 1. Obtener org_doctor_id
    const orgDoctorId = await this.orgService.getOrgDoctorId(organizationId, dto.doctorId);

    // 2. Validar paciente pertenece a la org
    const patient = await this.db.queryOne(
      'SELECT id, first_name, last_name FROM patients WHERE id = $1 AND organization_id = $2 AND is_active = true',
      [dto.patientId, organizationId],
    );
    if (!patient) {
      throw new NotFoundException('Paciente no encontrado en esta organización');
    }

    // 2b. Formatos: el body no pasa por el DTO (tipo intersección), así que se valida y normaliza acá.
    // Acepta "9:05", "09:05", "09:05:00" y "5:13 p. m." (teléfonos con reloj de 12 h).
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dto.date || ''))) throw new BadRequestException('Formato de fecha: AAAA-MM-DD');
    dto.startTime = hora(dto.startTime, 'la hora de inicio');
    dto.endTime = hora(dto.endTime, 'la hora de fin');

    // 3. Validar que la hora no sea pasada (con 5 minutos de margen: un turno "para ahora" es válido)
    const appointmentDateTime = new Date(`${dto.date}T${dto.startTime}:00-03:00`); // hora de Argentina
    if (appointmentDateTime.getTime() < Date.now() - 5 * 60_000) {
      throw new BadRequestException('No se puede crear un turno en el pasado');
    }

    // 4. Validar que startTime < endTime
    if (dto.startTime >= dto.endTime) {
      throw new BadRequestException('La hora de inicio debe ser anterior a la hora de fin');
    }

    // 5 y 6. Verificar conflictos y guardar, como una sola operación (ver common/agenda.ts)
    const { appointment, conflictCheck } = await this.db.transaction(async (tx) => {
    await bloquearAgenda(tx, dto.doctorId, dto.date);
    const conflictCheck = await this.checkConflicts(dto.doctorId, dto.date, dto.startTime, dto.endTime, undefined, tx);

    conflictCheck.conflicts = this.ocultarAjenos(conflictCheck.conflicts, organizationId, createdById, dto.doctorId);

    if (conflictCheck.hasConflict && !forceCreate) {
      // Devolver error con detalle de los conflictos
      const conflictMessages = conflictCheck.conflicts.map(c =>
        {
          // Las filas vienen de SQL en snake_case: se aceptan ambas formas
          const r: any = c;
          const ini = String(r.startTime ?? r.start_time ?? '').substring(0, 5);
          const fin = String(r.endTime ?? r.end_time ?? '').substring(0, 5);
          const org = r.organizationName ?? r.organization_name ?? r.org_name ?? 'otro consultorio';
          const pac = r.patientName ?? r.patient_name ?? 'paciente';
          return `${ini}-${fin} en "${org}" con ${pac} (${r.status})`;
        }
      );

      throw new ConflictException({
        message: 'El doctor tiene turnos que se superponen en otro/s consultorio/s',
        conflicts: conflictCheck.conflicts,
        conflictSummary: conflictMessages,
        hint: 'Podés forzar la creación enviando forceCreate: true, o elegir otro horario',
      });
    }

    const appointment = (await tx.query(
      `INSERT INTO appointments (
        organization_id, org_doctor_id, patient_id,
        date, start_time, end_time,
        status, reason, is_first_visit, is_online, room_number,
        created_by_type, created_by_id
      ) VALUES ($1, $2, $3, $4, $5::time, $6::time, 'pending', $7, $8, $9, $10, $11, $12)
      RETURNING *`,
      [
        organizationId, orgDoctorId, dto.patientId,
        dto.date, dto.startTime, dto.endTime,
        dto.reason, dto.isFirstVisit || false, dto.isOnline || false, dto.roomNumber,
        createdByType, createdById,
      ],
    )).rows[0];
    return { appointment, conflictCheck };
    });

    // 7. Notificar al paciente (si tiene auth)
    await this.createNotification(
      dto.patientId,
      'appointment_confirmed',
      'Turno confirmado',
      `Tenés turno el ${dto.date} a las ${dto.startTime}`,
      { appointmentId: appointment.id, organizationId },
    );

    // 8. Si se forzó la creación con conflictos, notificar al doctor
    if (conflictCheck.hasConflict && forceCreate) {
      await this.createNotification(
        dto.doctorId,
        'appointment_reminder',
        'Turno con superposición',
        `Se creó un turno el ${dto.date} a las ${dto.startTime} en "${(await this.getOrgName(organizationId))}" que se superpone con otro consultorio`,
        {
          appointmentId: appointment.id,
          conflicts: conflictCheck.conflicts,
          type: 'forced_overlap',
        },
      );
    }

    this.logger.log(`Appointment created: ${appointment.id} (${dto.date} ${dto.startTime}) ${forceCreate ? '[FORCED]' : ''}`);

    return {
      appointment,
      warnings: conflictCheck.hasConflict ? {
        message: 'Turno creado con superposición forzada',
        conflicts: conflictCheck.conflicts,
      } : null,
    };
  }

  // ═══════════════════════════════════════════════════════════
  // HORARIOS DISPONIBLES (considerando TODAS las orgs)
  // ═══════════════════════════════════════════════════════════

  /**
   * Obtener slots disponibles para un doctor en una fecha.
   * Cruza los horarios configurados para esta org con los turnos
   * existentes en TODAS las orgs del doctor.
   */
  async getAvailableSlots(
    organizationId: string,
    doctorId: string,
    date: string,
  ): Promise<AvailableSlot[]> {
    
    const orgDoctorId = await this.orgService.getOrgDoctorId(organizationId, doctorId);

    // 1. Obtener día de la semana
    const dayOfWeek = new Date(date + 'T12:00:00Z').getUTCDay(); // independiente de la zona horaria del servidor

    // 2. Obtener horario del doctor para este día EN ESTA ORG
    const schedule = await this.db.queryOne(
      `SELECT start_time::text, end_time::text, slot_duration_minutes
       FROM doctor_schedules
       WHERE org_doctor_id = $1 AND day_of_week = $2 AND is_active = true`,
      [orgDoctorId, dayOfWeek],
    );

    if (!schedule) {
      return []; // El doctor no atiende este día en esta org
    }

    // 3. Verificar excepciones
    const exception = await this.db.queryOne(
      `SELECT is_available, start_time::text, end_time::text
       FROM schedule_exceptions
       WHERE org_doctor_id = $1 AND date = $2::date`,
      [orgDoctorId, date],
    );

    if (exception && !exception.is_available) {
      return []; // Día bloqueado (feriado, ausencia)
    }

    const startTime = exception?.start_time || schedule.start_time;
    const endTime = exception?.end_time || schedule.end_time;
    const slotMinutes = schedule.slot_duration_minutes;

    // 4. Generar slots
    const slots: AvailableSlot[] = [];
    let current = this.timeToMinutes(startTime);
    const end = this.timeToMinutes(endTime);

    while (current + slotMinutes <= end) {
      const slotStart = this.minutesToTime(current);
      const slotEnd = this.minutesToTime(current + slotMinutes);
      slots.push({ startTime: slotStart, endTime: slotEnd, isAvailable: true });
      current += slotMinutes;
    }

    // 5. Obtener TODOS los turnos del doctor en TODAS las orgs para esa fecha
    const existingAppointments = await this.db.queryMany(
      `SELECT 
        a.start_time::text AS start_time,
        a.end_time::text AS end_time,
        o.name AS org_name
       FROM appointments a
       JOIN organization_doctors od ON od.id = a.org_doctor_id
       JOIN organizations o ON o.id = a.organization_id
       WHERE od.doctor_id = $1
         AND a.date = $2::date
         AND a.status NOT IN ('cancelled', 'no_show')
       ORDER BY a.start_time`,
      [doctorId, date],
    );

    // 6. Marcar slots ocupados
    for (const slot of slots) {
      for (const appt of existingAppointments) {
        const slotStartMin = this.timeToMinutes(slot.startTime);
        const slotEndMin = this.timeToMinutes(slot.endTime);
        const apptStartMin = this.timeToMinutes(appt.start_time);
        const apptEndMin = this.timeToMinutes(appt.end_time);

        // Superposición
        if (slotStartMin < apptEndMin && slotEndMin > apptStartMin) {
          slot.isAvailable = false;
          slot.conflictOrg = appt.org_name;
          break;
        }
      }
    }

    return slots;
  }

  // ═══════════════════════════════════════════════════════════
  // AGENDA DEL DÍA
  // ═══════════════════════════════════════════════════════════

  /**
   * Agenda de un doctor en una organización para una fecha.
   * Incluye indicador de si tiene turnos en OTRAS orgs ese día.
   */
  async getDailyAgenda(organizationId: string, doctorId: string, date: string) {
    const orgDoctorId = await this.orgService.getOrgDoctorId(organizationId, doctorId);

    // Turnos de esta org
    const appointments = await this.db.queryMany(
      `SELECT 
        a.*,
        p.first_name || ' ' || p.last_name AS patient_name,
        p.phone AS patient_phone,
        p.insurance_provider,
        p.insurance_plan
       FROM appointments a
       JOIN patients p ON p.id = a.patient_id
       WHERE a.org_doctor_id = $1 AND a.date = $2::date AND a.status != 'cancelled'
       ORDER BY a.start_time`,
      [orgDoctorId, date],
    );

    // Turnos en OTRAS orgs (solo resumen, por privacidad)
    const otherOrgAppointments = await this.db.queryMany(
      `SELECT 
        a.start_time::text,
        a.end_time::text,
        o.name AS org_name,
        a.status
       FROM appointments a
       JOIN organization_doctors od ON od.id = a.org_doctor_id
       JOIN organizations o ON o.id = a.organization_id
       WHERE od.doctor_id = $1
         AND a.date = $2::date
         AND a.organization_id != $3
         AND a.status NOT IN ('cancelled', 'no_show')
       ORDER BY a.start_time`,
      [doctorId, date, organizationId],
    );

    return {
      date,
      organizationId,
      appointments,
      otherOrgBlocks: otherOrgAppointments.map(a => ({
        startTime: a.start_time.substring(0, 5),
        endTime: a.end_time.substring(0, 5),
        orgName: a.org_name,
        status: a.status,
        // NO muestra datos del paciente de otra org (privacidad)
      })),
      totalThisOrg: appointments.length,
      totalOtherOrgs: otherOrgAppointments.length,
    };
  }

  // ═══════════════════════════════════════════════════════════
  // VISTA UNIFICADA (todas las orgs del doctor)
  // ═══════════════════════════════════════════════════════════

  /**
   * Vista panorámica del día del doctor en TODOS sus consultorios.
   * Para la pantalla de "mi día completo" en la app.
   */
  async getDoctorFullDay(doctorId: string, date: string) {
    const allAppointments = await this.db.queryMany(
      `SELECT 
        a.id,
        a.organization_id,
        o.name AS org_name,
        o.type AS org_type,
        a.date::text,
        a.start_time::text,
        a.end_time::text,
        a.status,
        a.reason,
        a.is_online,
        a.room_number,
        p.first_name || ' ' || p.last_name AS patient_name,
        p.phone AS patient_phone,
        a.is_first_visit
       FROM appointments a
       JOIN organization_doctors od ON od.id = a.org_doctor_id
       JOIN organizations o ON o.id = a.organization_id
       JOIN patients p ON p.id = a.patient_id
       WHERE od.doctor_id = $1
         AND a.date = $2::date
         AND a.status NOT IN ('cancelled')
       ORDER BY a.start_time`,
      [doctorId, date],
    );

    // Agrupar por organización
    const byOrg: Record<string, any> = {};
    for (const appt of allAppointments) {
      if (!byOrg[appt.organization_id]) {
        byOrg[appt.organization_id] = {
          orgId: appt.organization_id,
          orgName: appt.org_name,
          orgType: appt.org_type,
          appointments: [],
        };
      }
      byOrg[appt.organization_id].appointments.push(appt);
    }

    // Detectar superposiciones
    const overlaps: any[] = [];
    for (let i = 0; i < allAppointments.length; i++) {
      for (let j = i + 1; j < allAppointments.length; j++) {
        const a = allAppointments[i];
        const b = allAppointments[j];
        if (a.start_time < b.end_time && a.end_time > b.start_time) {
          overlaps.push({
            appointment1: { id: a.id, time: `${a.start_time.substring(0,5)}-${a.end_time.substring(0,5)}`, org: a.org_name, patient: a.patient_name },
            appointment2: { id: b.id, time: `${b.start_time.substring(0,5)}-${b.end_time.substring(0,5)}`, org: b.org_name, patient: b.patient_name },
          });
        }
      }
    }

    return {
      date,
      totalAppointments: allAppointments.length,
      organizations: Object.values(byOrg),
      timeline: allAppointments,       // Línea de tiempo unificada
      overlaps,                        // Alertas de superposición
      hasOverlaps: overlaps.length > 0,
    };
  }

  // ═══════════════════════════════════════════════════════════
  // OPERACIONES ESTÁNDAR
  // ═══════════════════════════════════════════════════════════

  // ═══════════════════════════════════════════════════════════
  // REPROGRAMAR (cambiar día y hora de un turno existente)
  // ═══════════════════════════════════════════════════════════

  /**
   * Mueve el turno a otro día/hora: valida formato, que no sea pasado y que no se superponga con otro
   * turno del médico en cualquier consultorio (409 con detalle; forceCreate para forzar).
   * Libera el horario viejo (lista de espera), vuelve a programar el recordatorio y avisa al paciente
   * por WhatsApp si pidió avisos.
   */
  async reschedule(appointmentId: string, organizationId: string, dto: { date: string; startTime: string; endTime?: string }, force = false) {
    const a = await this.db.queryOne(
      `SELECT a.id, a.org_doctor_id, a.patient_id, a.status, a.date::text AS date,
              to_char(a.start_time, 'HH24:MI') AS start_time, to_char(a.end_time, 'HH24:MI') AS end_time,
              extract(epoch from (a.end_time - a.start_time))::int / 60 AS minutos, od.doctor_id
         FROM appointments a JOIN organization_doctors od ON od.id = a.org_doctor_id
        WHERE a.id = $1 AND a.organization_id = $2`, [appointmentId, organizationId]);
    if (!a) throw new NotFoundException('Turno no encontrado');
    if (['cancelled', 'completed', 'no_show', 'in_progress'].includes(a.status)) {
      throw new BadRequestException('Este turno ya no se puede reprogramar (está cancelado, atendido o en curso)');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dto?.date || ''))) throw new BadRequestException('Formato de fecha: AAAA-MM-DD');
    const inicio = hora(dto.startTime, 'la hora de inicio');
    let fin: string;
    if (dto.endTime) fin = hora(dto.endTime, 'la hora de fin');
    else {
      const [h, m] = inicio.split(':').map(Number);
      const t = h * 60 + m + Math.max(5, Number(a.minutos) || 30);
      if (t >= 24 * 60) throw new BadRequestException('El turno tiene que terminar el mismo día');
      fin = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
    }
    if (fin <= inicio) throw new BadRequestException('La hora de fin tiene que ser posterior a la de inicio');
    if (new Date(`${dto.date}T${inicio}:00-03:00`).getTime() < Date.now() - 5 * 60_000) {
      throw new BadRequestException('No se puede mover un turno a un horario que ya pasó');
    }
    if (a.date === dto.date && a.start_time === inicio && a.end_time === fin) return { appointment: a, whatsapp: 'sin_cambios' };

    const { updated, conflictos } = await this.db.transaction(async (tx) => {
    await bloquearAgenda(tx, a.doctor_id, dto.date);
    const vigente = (await tx.query(`SELECT status FROM appointments WHERE id = $1 FOR UPDATE`, [appointmentId])).rows[0];
    if (vigente?.status !== a.status) throw new ConflictException('Otra persona acaba de cambiar este turno. Actualizá la agenda y volvé a intentar.');
    const conflictos = await this.checkConflicts(a.doctor_id, dto.date, inicio, fin, appointmentId, tx);
    conflictos.conflicts = this.ocultarAjenos(conflictos.conflicts, organizationId, null, a.doctor_id);
    if (conflictos.hasConflict && !force) {
      throw new ConflictException({
        message: 'Ese horario se superpone con otro turno',
        conflicts: conflictos.conflicts,
        conflictSummary: conflictos.conflicts.map((c: any) => `${String(c.start_time ?? c.startTime ?? '').substring(0, 5)} – ${String(c.end_time ?? c.endTime ?? '').substring(0, 5)} en ${c.organization_name ?? c.organizationName ?? ''}`),
        hint: 'Elegí otro horario o enviá forceCreate: true para moverlo igual',
      });
    }

    const updated = (await tx.query(
      `UPDATE appointments
          SET date = $3::date, start_time = $4::time, end_time = $5::time,
              whatsapp_reminder_sent_at = NULL, whatsapp_reminder_channel = NULL, whatsapp_auto_omitido_at = NULL
        WHERE id = $1 AND organization_id = $2
        RETURNING *`,
      [appointmentId, organizationId, dto.date, inicio, fin],
    )).rows[0];
    return { updated, conflictos };
    });

    // El horario viejo queda libre: avisar a la lista de espera
    this.waitlistService.onSlotReleased(a.org_doctor_id, a.date, a.start_time, a.end_time, appointmentId)
      .catch((e) => this.logger.warn(`Waitlist (reprogramación): ${e.message}`));
    await this.createNotification(a.patient_id, 'appointment_confirmed', 'Turno reprogramado',
      `Tu turno pasó al ${dto.date} a las ${inicio}`, { appointmentId, organizationId }).catch(() => undefined);
    const whatsapp = await this.waReminder.avisarCambio(appointmentId).catch(() => 'error' as const);

    this.logger.log(`Appointment rescheduled: ${appointmentId} ${a.date} ${a.start_time} → ${dto.date} ${inicio}${force ? ' [FORCED]' : ''}`);
    return { appointment: updated, whatsapp, warnings: conflictos.hasConflict ? { message: 'Movido con superposición forzada', conflicts: conflictos.conflicts } : null };
  }

  async updateStatus(appointmentId: string, organizationId: string, status: string, cancelReason?: string, userId?: string) {
    const validTransitions: Record<string, string[]> = {
      pending: ['confirmed', 'checked_in', 'cancelled', 'no_show'],
      pending_approval: ['confirmed', 'cancelled'],
      pending_payment: ['confirmed', 'cancelled'],
      confirmed: ['checked_in', 'in_progress', 'completed', 'cancelled', 'no_show'],
      checked_in: ['in_progress', 'completed', 'cancelled', 'no_show'],
      in_progress: ['completed', 'cancelled'],
      cancelled: ['confirmed'],
      no_show: ['confirmed'],
    };

    const current = await this.db.queryOne(
      `SELECT a.status, a.date::text AS date, a.start_time::text AS ini, a.end_time::text AS fin, od.doctor_id
         FROM appointments a JOIN organization_doctors od ON od.id = a.org_doctor_id
        WHERE a.id = $1 AND a.organization_id = $2`,
      [appointmentId, organizationId],
    );

    if (!current) throw new NotFoundException('Turno no encontrado');

    if (!validTransitions[current.status]?.includes(status)) {
      throw new BadRequestException(
        `No se puede cambiar de "${current.status}" a "${status}"`,
      );
    }

    let extraFields = '';
    if (status === 'cancelled') extraFields = ', cancelled_at = NOW(), cancelled_reason = $4';
    else if (status === 'checked_in') extraFields = ', checked_in_at = NOW()';

    const params = status === 'cancelled'
      ? [status, appointmentId, organizationId, cancelReason || null]
      : [status, appointmentId, organizationId];

    const updated = await this.db.transaction(async (tx) => {
      // Volver a activar un turno cancelado o ausente: el horario pudo haberse dado a otro paciente
      if (['cancelled', 'no_show'].includes(current.status)) {
        await bloquearAgenda(tx, current.doctor_id, current.date);
        const c = await this.checkConflicts(current.doctor_id, current.date, current.ini, current.fin, appointmentId, tx);
        if (c.hasConflict) throw new ConflictException('Ese horario ya se ocupó con otro turno. Reprogramalo a un horario libre.');
      }
      // Solo cambia si sigue en el estado que se validó: si otra persona lo tocó en el medio, se avisa y no se pisa
      const fila = (await tx.query(
        `UPDATE appointments SET status = $1 ${extraFields}
         WHERE id = $2 AND organization_id = $3 AND status = '${current.status}'
         RETURNING *`,
        params,
      )).rows[0];
      if (!fila) throw new ConflictException('Otra persona acaba de cambiar este turno. Actualizá la agenda y volvé a intentar.');
      return fila;
    });

    // Turnos reservados online: la solicitud acompaña el estado del turno y se libera el bloqueo del horario
    if (updated && ['confirmed', 'cancelled'].includes(status) && ['pending_approval', 'pending_payment', 'pending'].includes(current.status)) {
      await this.db.query(
        `UPDATE booking_requests SET status = $1::text::booking_status, reviewed_at = NOW(),
                rejection_reason = CASE WHEN $1::text = 'rejected' THEN $3::text ELSE rejection_reason END
         WHERE appointment_id = $2 AND status IN ('pending_approval','pending_payment')`,
        [status === 'confirmed' ? 'confirmed' : 'rejected', appointmentId, cancelReason || null],
      ).catch((e) => this.logger.warn(`booking_requests: ${e.message}`));
      await this.db.query(
        `DELETE FROM slot_holds WHERE booking_request_id IN (SELECT id FROM booking_requests WHERE appointment_id = $1)`,
        [appointmentId],
      ).catch(() => undefined);
    }

    // Recepción marcó que llegó: se le avisa al médico de ese turno (si no lo marcó él mismo)
    if (status === 'checked_in' && userId && userId !== current.doctor_id) this.avisarLlegada(current.doctor_id, updated).catch((e) => this.logger.warn(`Aviso de llegada: ${e.message}`));

    // Si se canceló, notificar a la lista de espera
    if (status === 'cancelled' && updated) {
      try {
        await this.waitlistService.onSlotReleased(
          updated.org_doctor_id,
          updated.date instanceof Date ? updated.date.toISOString().split('T')[0] : updated.date,
          updated.start_time?.substring(0, 5),
          updated.end_time?.substring(0, 5),
          appointmentId,
        );
      } catch (e) {
        this.logger.warn(`Waitlist notify failed: ${e.message}`);
      }
    }

    return updated;
  }

  private async avisarLlegada(doctorId: string, turno: any) {
    const p = await this.db.queryOne<any>(`SELECT first_name || ' ' || last_name AS n FROM patients WHERE id = $1`, [turno.patient_id]);
    const title = `🪑 Llegó ${p?.n || 'tu paciente'}`.slice(0, 250), body = `Está en la sala de espera. Turno de las ${String(turno.start_time).slice(0, 5)}.`;
    await this.db.query(
      `INSERT INTO inbox_notifications (recipient_type, recipient_id, title, body, category, data) VALUES ('doctor', $1, $2, $3, 'sala', $4)`,
      [doctorId, title, body, JSON.stringify({ link: '/portal#sala-espera', patientId: turno.patient_id, appointmentId: turno.id })]);
    await this.push.sendToDoctor(doctorId, { title, body, data: { type: 'llegada', patientId: turno.patient_id, appointmentId: turno.id }, sound: 'default' });
  }

  async getByDateRange(organizationId: string, doctorId: string, from: string, to: string) {
    const orgDoctorId = await this.orgService.getOrgDoctorId(organizationId, doctorId);

    return this.db.queryMany(
      `SELECT a.*, to_char(a.date, 'YYYY-MM-DD') AS date,
              p.first_name || ' ' || p.last_name AS patient_name,
              p.phone AS patient_phone, p.insurance_provider, p.insurance_plan, p.dni AS patient_dni
       FROM appointments a
       JOIN patients p ON p.id = a.patient_id
       WHERE a.org_doctor_id = $1 AND a.date BETWEEN $2::date AND $3::date
       ORDER BY a.date, a.start_time`,
      [orgDoctorId, from, to],
    );
  }

  // ─── Listado por estado (médico, dueño/admin o secretaría) ──

  /**
   * org_doctor_id que puede ver quien consulta:
   * - staff (secretaría, etc.) y médicos dueños/admin: todos los médicos del consultorio, o el elegido
   * - médico común: solo su propia agenda
   */
  async visibleOrgDoctorIds(orgId: string, user: { doctorId: string; userType: string; orgRole?: string }, doctorId?: string): Promise<string[]> {
    const ve_todo = user.userType === 'staff'
      || ['owner', 'admin'].includes(user.orgRole || '')
      || !!(await this.db.queryOne(
        `SELECT 1 FROM organization_doctors WHERE organization_id = $1 AND doctor_id = $2 AND is_active = true AND (is_owner OR role IN ('owner','admin'))`,
        [orgId, user.doctorId],
      ));
    if (user.userType !== 'staff' && !ve_todo) {
      return [await this.orgService.getOrgDoctorId(orgId, user.doctorId)];
    }
    const asignados = user.userType === 'staff' ? await medicosDeSecretaria(this.db, orgId, user.doctorId) : null;
    const rows = await this.db.queryMany<{ id: string }>(
      `SELECT id FROM organization_doctors WHERE organization_id = $1 AND is_active = true
          AND ($2::uuid IS NULL OR doctor_id = $2) AND ($3::uuid[] IS NULL OR doctor_id = ANY($3))`,
      [orgId, doctorId || null, asignados],
    );
    return rows.map((r) => r.id);
  }

  async listByStatus(orgId: string, orgDoctorIds: string[], f: { status?: string; from?: string; to?: string; q?: string; limit?: number }) {
    if (!orgDoctorIds.length) return { appointments: [], total: 0 };
    const params: any[] = [orgId, orgDoctorIds];
    let where = 'a.organization_id = $1 AND a.org_doctor_id = ANY($2::uuid[])';
    const statuses = (f.status || '').split(',').map((x) => x.trim()).filter(Boolean);
    if (statuses.length) { params.push(statuses); where += ` AND a.status::text = ANY($${params.length}::text[])`; }
    if (f.from) { params.push(f.from); where += ` AND a.date >= $${params.length}::date`; }
    if (f.to) { params.push(f.to); where += ` AND a.date <= $${params.length}::date`; }
    if (f.q) {
      params.push(`%${f.q.toLowerCase()}%`);
      where += ` AND (lower(p.first_name || ' ' || p.last_name) LIKE $${params.length} OR p.dni LIKE $${params.length} OR p.phone LIKE $${params.length})`;
    }
    const limit = Math.min(Math.max(f.limit || 200, 1), 500);
    // Próximos primero para pendientes/confirmados; los finalizados del más reciente al más viejo
    const finalizados = statuses.length > 0 && statuses.every((x) => ['completed', 'cancelled', 'no_show'].includes(x));
    const order = finalizados ? 'a.date DESC, a.start_time DESC' : 'a.date ASC, a.start_time ASC';
    const appointments = await this.db.queryMany(
      `SELECT a.id, to_char(a.date, 'YYYY-MM-DD') AS date, a.start_time, a.end_time, a.status, a.reason, a.notes, a.is_first_visit,
              a.paciente_confirmo_at, a.confirmado_por, a.whatsapp_reminder_sent_at, a.email_confirmacion_at, a.email_recordatorio_at,
              a.created_by_type, a.created_at, a.cancelled_reason,
              p.id AS patient_id, p.first_name || ' ' || p.last_name AS patient_name, p.phone AS patient_phone,
              p.email AS patient_email, p.dni AS patient_dni, p.insurance_provider,
              d.id AS doctor_id, d.first_name || ' ' || d.last_name AS doctor_name, d.specialty
       FROM appointments a
       JOIN patients p ON p.id = a.patient_id
       JOIN organization_doctors od ON od.id = a.org_doctor_id
       JOIN doctors d ON d.id = od.doctor_id
       WHERE ${where}
       ORDER BY ${order}
       LIMIT ${limit}`,
      params,
    );
    return { appointments, total: appointments.length };
  }

  async countsByStatus(orgId: string, orgDoctorIds: string[], from?: string, to?: string) {
    const out: Record<string, number> = {};
    if (!orgDoctorIds.length) return out;
    const params: any[] = [orgId, orgDoctorIds];
    let where = 'organization_id = $1 AND org_doctor_id = ANY($2::uuid[])';
    if (from) { params.push(from); where += ` AND date >= $${params.length}::date`; }
    if (to) { params.push(to); where += ` AND date <= $${params.length}::date`; }
    const rows = await this.db.queryMany(`SELECT status::text AS status, COUNT(*)::int AS n FROM appointments WHERE ${where} GROUP BY status`, params);
    for (const r of rows) out[r.status] = r.n;
    return out;
  }

  /** Agenda del día de todo el consultorio (para secretaría / dueño) */
  async getOrgDailyAgenda(orgId: string, orgDoctorIds: string[], date: string) {
    const r = await this.listByStatus(orgId, orgDoctorIds, { from: date, to: date, limit: 500 });
    return { date, organizationId: orgId, appointments: r.appointments.filter((a: any) => a.status !== 'cancelled'), otherOrgBlocks: [] };
  }

  // ─── Helpers ────────────────────────────────────────────

  private timeToMinutes(time: string): number {
    const parts = time.substring(0, 5).split(':');
    return parseInt(parts[0]) * 60 + parseInt(parts[1]);
  }

  private minutesToTime(minutes: number): string {
    const h = Math.floor(minutes / 60).toString().padStart(2, '0');
    const m = (minutes % 60).toString().padStart(2, '0');
    return `${h}:${m}`;
  }

  private async getOrgName(orgId: string): Promise<string> {
    const org = await this.db.queryOne('SELECT name FROM organizations WHERE id = $1', [orgId]);
    return org?.name || 'Desconocido';
  }

  private async createNotification(
    recipientId: string,
    type: string,
    title: string,
    body: string,
    data: any,
  ) {
    try {
      await this.db.query(
        `INSERT INTO notifications (recipient_type, recipient_id, type, title, body, data)
         VALUES ('patient', $1, $2, $3, $4, $5)`,
        [recipientId, type, title, body, JSON.stringify(data)],
      );
    } catch (err) {
      this.logger.warn(`Failed to create notification: ${err.message}`);
    }
  }
}
