import { bloquearAgenda } from '../../common/agenda';
import { sqlBloqueada } from '../../common/matricula';
import { TurnoEmailService } from './turno-email.service';
import { Injectable, NotFoundException, BadRequestException, ConflictException, Logger } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { AppointmentService } from '../appointments/appointment.service';
import { PushNotificationService } from '../push/push.service';

// ─── DTOs ───────────────────────────────────────────────────

export interface BookingSettingsDto {
  tema?: { primario?: string; fondo?: string } | null;
  isEnabled?: boolean;
  publicSlug?: string;
  bookingMode?: 'open' | 'approval' | 'deposit' | 'deposit_approval';
  requiresDeposit?: boolean;
  depositAmount?: number;
  depositPercentage?: number;
  consultationFee?: number;
  paymentMethods?: 'transfer' | 'cash' | 'both';
  bankName?: string;
  bankAccountHolder?: string;
  bankCbu?: string;
  bankAlias?: string;
  paymentDeadlineMinutes?: number;
  chargeOnNoShow?: boolean;
  noShowFee?: number;
  keepsDepositOnNoShow?: boolean;
  minHoursBeforeCancel?: number;
  refundOnEarlyCancel?: boolean;
  maxDaysInAdvance?: number;
  minHoursInAdvance?: number;
  allowNewPatients?: boolean;
  requiresInsuranceInfo?: boolean;
  allowsPrepaidPrescription?: boolean;
  prescriptionRequiresPayment?: boolean;
  welcomeMessage?: string;
  instructions?: string;
  cancellationPolicyText?: string;
}

export interface CreateBookingDto {
  firstName: string;
  lastName: string;
  phone: string;
  email?: string;
  dni?: string;
  dateOfBirth?: string;
  insuranceProvider?: string;
  insuranceNumber?: string;
  requestedDate: string;
  requestedStartTime: string;
  requestedEndTime: string;
  reason?: string;
  paymentMethod?: 'transfer' | 'cash';
  source?: string;
  aceptaSeguimientoWa?: boolean;
}

@Injectable()
export class BookingService {
  private readonly logger = new Logger(BookingService.name);

  constructor(
    private db: DatabaseService,
    private apptService: AppointmentService,
    private pushService: PushNotificationService,
    private turnoEmail: TurnoEmailService,
  ) {}

  // ═══════════════════════════════════════════════════════════
  // CONFIGURACIÓN (lado médico)
  // ═══════════════════════════════════════════════════════════

  async getSettings(orgId: string, doctorId: string) {
    const orgDoctorId = await this.getOrgDoctorId(orgId, doctorId);

    let settings = await this.db.queryOne(
      `SELECT * FROM booking_settings WHERE org_doctor_id = $1`,
      [orgDoctorId],
    );

    // Si no existe, crear con defaults
    if (!settings) {
      const doctor = await this.db.queryOne(
        `SELECT first_name, last_name FROM doctors WHERE id = $1`,
        [doctorId],
      );
      const baseSlug = this.slugify(`${doctor.first_name}-${doctor.last_name}`);
      const slug = await this.uniqueSlug(baseSlug);

      settings = await this.db.queryOne(
        `INSERT INTO booking_settings (org_doctor_id, public_slug, is_enabled)
         VALUES ($1, $2, true) RETURNING *`,
        [orgDoctorId, slug],
      );
    }

    return settings;
  }

  /** Tema del consultorio: el del profesional logueado; si no tiene, el del titular u otro del equipo que lo haya elegido */
  async temaConsultorio(orgId: string, userId: string) {
    if (!orgId) return { tema: null };
    const r = await this.db.queryOne<any>(
      `SELECT bs.tema, d.avatar_url, o.logo_url, o.name AS org_name, od.doctor_id = $2 AS propio
         FROM organization_doctors od JOIN organizations o ON o.id = od.organization_id
         JOIN doctors d ON d.id = od.doctor_id
         LEFT JOIN booking_settings bs ON bs.org_doctor_id = od.id
        WHERE od.organization_id = $1 AND od.is_active = true
        ORDER BY (od.doctor_id = $2) DESC, (bs.tema IS NOT NULL) DESC, od.is_owner DESC NULLS LAST LIMIT 1`, [orgId, userId]).catch(() => null);
    if (!r) return { tema: null };
    // Si el propio no eligió colores, toma los del equipo
    let tema = r.tema;
    if (!tema) tema = (await this.db.queryOne<any>(
      `SELECT bs.tema FROM organization_doctors od JOIN booking_settings bs ON bs.org_doctor_id = od.id
        WHERE od.organization_id = $1 AND od.is_active = true AND bs.tema IS NOT NULL ORDER BY od.is_owner DESC NULLS LAST LIMIT 1`, [orgId]).catch(() => null))?.tema || null;
    return { tema, logo: r.logo_url || r.avatar_url || null, nombre: r.org_name || null };
  }

  async updateSettings(orgId: string, doctorId: string, dto: BookingSettingsDto) {
    const orgDoctorId = await this.getOrgDoctorId(orgId, doctorId);
    await this.getSettings(orgId, doctorId); // asegura que exista

    // Validar slug único
    if (dto.publicSlug) {
      const existing = await this.db.queryOne(
        `SELECT id FROM booking_settings WHERE public_slug = $1 AND org_doctor_id != $2`,
        [dto.publicSlug, orgDoctorId],
      );
      if (existing) throw new ConflictException('Ese enlace ya está en uso');
    }

    const mapping: Record<string, string> = {
      isEnabled: 'is_enabled',
      publicSlug: 'public_slug',
      bookingMode: 'booking_mode',
      requiresDeposit: 'requires_deposit',
      depositAmount: 'deposit_amount',
      depositPercentage: 'deposit_percentage',
      consultationFee: 'consultation_fee',
      paymentMethods: 'payment_methods',
      bankName: 'bank_name',
      bankAccountHolder: 'bank_account_holder',
      bankCbu: 'bank_cbu',
      bankAlias: 'bank_alias',
      paymentDeadlineMinutes: 'payment_deadline_minutes',
      chargeOnNoShow: 'charge_on_no_show',
      noShowFee: 'no_show_fee',
      keepsDepositOnNoShow: 'keeps_deposit_on_no_show',
      minHoursBeforeCancel: 'min_hours_before_cancel',
      refundOnEarlyCancel: 'refund_on_early_cancel',
      maxDaysInAdvance: 'max_days_in_advance',
      minHoursInAdvance: 'min_hours_in_advance',
      allowNewPatients: 'allow_new_patients',
      requiresInsuranceInfo: 'requires_insurance_info',
      allowsPrepaidPrescription: 'allows_prepaid_prescription',
      prescriptionRequiresPayment: 'prescription_requires_payment',
      welcomeMessage: 'welcome_message',
      instructions: 'instructions',
      cancellationPolicyText: 'cancellation_policy_text',
    };

    const fields: string[] = [];
    const values: any[] = [];
    let idx = 1;

    if (dto.tema !== undefined) {
      const hex = (x: any) => (typeof x === 'string' && /^#[0-9a-fA-F]{6}$/.test(x) ? x.toUpperCase() : null);
      const t = dto.tema ? { primario: hex(dto.tema.primario), fondo: hex(dto.tema.fondo) } : null;
      if (dto.tema && !t!.primario) throw new BadRequestException('Elegí un color principal válido');
      fields.push(`tema = $${idx++}`); values.push(t ? JSON.stringify(t) : null);
    }

    for (const [key, col] of Object.entries(mapping)) {
      if (dto[key] !== undefined) {
        fields.push(`${col} = $${idx}`);
        values.push(dto[key]);
        idx++;
      }
    }

    if (fields.length === 0) return this.getSettings(orgId, doctorId);

    values.push(orgDoctorId);
    return this.db.queryOne(
      `UPDATE booking_settings SET ${fields.join(', ')} WHERE org_doctor_id = $${idx} RETURNING *`,
      values,
    );
  }

  // ═══════════════════════════════════════════════════════════
  // PÚBLICO (lado paciente — sin auth)
  // ═══════════════════════════════════════════════════════════

  /** Todos los consultorios de un doctor por doctor-slug */
  async getPublicDoctorLocations(doctorSlug: string) {
    // Buscar doctor por slug derivado del nombre
    const locations = await this.db.queryMany(
      `SELECT
        bs.public_slug,
        bs.booking_mode,
        bs.requires_deposit,
        bs.deposit_amount,
        d.id AS doctor_id,
        d.first_name || ' ' || d.last_name AS doctor_name,
        d.specialty,
        d.avatar_url,
        d.medical_license,
        o.id AS organization_id,
        o.name AS org_name,
        o.type AS org_type,
        o.address,
        o.city,
        o.province,
        o.phone AS org_phone,
        o.logo_url
      FROM booking_settings bs
      JOIN organization_doctors od ON od.id = bs.org_doctor_id AND od.is_active = true
      JOIN doctors d ON d.id = od.doctor_id
      JOIN organizations o ON o.id = od.organization_id
      WHERE bs.is_enabled = true AND NOT ${sqlBloqueada('d')}
        AND EXISTS (
          SELECT 1 FROM booking_settings bs2
          JOIN organization_doctors od2 ON od2.id = bs2.org_doctor_id
          JOIN doctors d2 ON d2.id = od2.doctor_id
          WHERE d2.id = d.id
            AND bs2.public_slug LIKE $1 || '%'
        )
      ORDER BY o.name`,
      [doctorSlug],
    );

    if (locations.length === 0) {
      // Intentar match exacto: tal vez el slug es "alejandro-jacquet" y hay "alejandro-jacquet" y "alejandro-jacquet-1"
      // Buscar por doctor_id que tenga algún slug que empiece con doctorSlug
      const byName = await this.db.queryMany(
        `SELECT
          bs.public_slug,
          bs.booking_mode,
          bs.requires_deposit,
          bs.deposit_amount,
          d.id AS doctor_id,
          d.first_name || ' ' || d.last_name AS doctor_name,
          d.specialty,
          d.avatar_url,
          d.medical_license,
          o.id AS organization_id,
          o.name AS org_name,
          o.type AS org_type,
          o.address,
          o.city,
          o.province,
          o.phone AS org_phone,
          o.logo_url
        FROM doctors d
        JOIN organization_doctors od ON od.doctor_id = d.id AND od.is_active = true
        JOIN booking_settings bs ON bs.org_doctor_id = od.id AND bs.is_enabled = true
        JOIN organizations o ON o.id = od.organization_id
        WHERE LOWER(REPLACE(TRANSLATE(d.first_name || '-' || d.last_name, 'áéíóúñÁÉÍÓÚÑ', 'aeiounAEIOUN'), ' ', '-')) = $1
          AND NOT ${sqlBloqueada('d')}
        ORDER BY o.name`,
        [doctorSlug.toLowerCase()],
      );

      if (byName.length === 0) {
        throw new NotFoundException('Doctor no encontrado');
      }
      return {
        doctor_name: byName[0].doctor_name,
        specialty: byName[0].specialty,
        avatar_url: byName[0].avatar_url,
        medical_license: byName[0].medical_license,
        locations: byName.map(l => ({
          public_slug: l.public_slug,
          org_name: l.org_name,
          org_type: l.org_type,
          address: l.address,
          city: l.city,
          province: l.province,
          org_phone: l.org_phone,
          logo_url: l.logo_url,
          booking_mode: l.booking_mode,
          requires_deposit: l.requires_deposit,
          deposit_amount: l.deposit_amount,
        })),
      };
    }

    return {
      doctor_name: locations[0].doctor_name,
      specialty: locations[0].specialty,
      avatar_url: locations[0].avatar_url,
      medical_license: locations[0].medical_license,
      locations: locations.map(l => ({
        public_slug: l.public_slug,
        org_name: l.org_name,
        org_type: l.org_type,
        address: l.address,
        city: l.city,
        province: l.province,
        org_phone: l.org_phone,
        logo_url: l.logo_url,
        booking_mode: l.booking_mode,
        requires_deposit: l.requires_deposit,
        deposit_amount: l.deposit_amount,
      })),
    };
  }

  /** Perfil público del médico por slug */
  async getPublicProfile(slug: string) {
    const profile = await this.db.queryOne(
      `SELECT * FROM v_public_doctor_profile WHERE public_slug = $1`,
      [slug],
    );
    if (!profile) throw new NotFoundException('Página de reservas no encontrada');
    const extra = await this.db.queryOne<{ campos_obligatorios: string[]; tema: any; verificada: boolean; bloqueada: boolean }>(
      `SELECT bs.campos_obligatorios, bs.tema, d.license_status = 'verified' AS verificada, ${sqlBloqueada('d')} AS bloqueada
         FROM booking_settings bs LEFT JOIN organization_doctors od ON od.id = bs.org_doctor_id LEFT JOIN doctors d ON d.id = od.doctor_id
        WHERE bs.public_slug = $1`, [slug]).catch(() => null);
    if (extra?.bloqueada) throw new NotFoundException('Página de reservas no encontrada');
    profile.matricula_verificada = !!extra?.verificada;
    profile.campos_obligatorios = extra?.campos_obligatorios || [];
    profile.tema = extra?.tema || null;
    return profile;
  }

  /** Slots disponibles para el público */
  async getPublicSlots(slug: string, date: string) {
    const profile = await this.getPublicProfile(slug);

    // Validar rango de fechas permitido
    const requested = new Date(date + 'T00:00:00');
    const now = new Date();
    const daysAhead = Math.floor((requested.getTime() - now.getTime()) / 86400000);

    if (daysAhead > profile.max_days_in_advance) {
      throw new BadRequestException(
        `Solo se puede reservar con ${profile.max_days_in_advance} días de anticipación`,
      );
    }

    // Obtener slots del doctor
    const slots = await this.apptService.getAvailableSlots(
      profile.organization_id,
      profile.doctor_id,
      date,
    );

    // Filtrar por anticipación mínima
    const minTime = new Date(now.getTime() + profile.min_hours_in_advance * 3600000);

    // Excluir slots con hold activo
    const holds = await this.db.queryMany(
      `SELECT start_time::text FROM slot_holds
       WHERE org_doctor_id = $1 AND date = $2::date AND expires_at > NOW()`,
      [profile.org_doctor_id, date],
    );
    const heldTimes = new Set(holds.map(h => h.start_time.substring(0, 5)));

    return slots
      .filter(s => {
        const slotDateTime = new Date(`${date}T${s.startTime}:00-03:00`); // hora de Argentina
        return slotDateTime >= minTime;
      })
      // Los ocupados (o retenidos por otra reserva en curso) se devuelven igual, como no disponibles:
      // la página los muestra en gris para que se vea la agenda real
      .map(s => ({
        startTime: s.startTime,
        endTime: s.endTime,
        isAvailable: s.isAvailable && !heldTimes.has(s.startTime),
      }));
  }

  /** Crear solicitud de reserva */
  async createBooking(slug: string, dto: CreateBookingDto) {
    const profile = await this.getPublicProfile(slug);

    // Campos que este médico pide como obligatorios (la página los marca; acá se controla igual)
    const req: string[] = profile.campos_obligatorios || [];
    const falta = (v: any) => !String(v ?? '').trim();
    if (req.includes('dni') && (falta(dto.dni) || !/^\d{7,9}$/.test(String(dto.dni).replace(/\D/g, '')))) throw new BadRequestException('Ingresá un DNI válido (7 u 8 números)');
    if (req.includes('dob')) {
      const f = new Date(String(dto.dateOfBirth || '') + 'T12:00:00');
      if (falta(dto.dateOfBirth) || isNaN(f.getTime()) || f > new Date() || f.getFullYear() < 1900) throw new BadRequestException('Ingresá tu fecha de nacimiento');
    }
    if (req.includes('reason') && falta(dto.reason)) throw new BadRequestException('Contanos el motivo de la consulta');
    if (req.includes('email') && falta(dto.email)) throw new BadRequestException('Ingresá tu email');
    if (req.includes('insurance_number') && !falta(dto.insuranceProvider) && falta(dto.insuranceNumber)) {
      throw new BadRequestException('Ingresá el número de credencial de tu obra social');
    }

    // Validaciones
    if (!profile.allow_new_patients) {
      const existing = await this.db.queryOne(
        `SELECT id FROM patients WHERE organization_id = $1 AND (phone = $2 OR dni = $3)`,
        [profile.organization_id, dto.phone, dto.dni],
      );
      if (!existing) {
        throw new BadRequestException('Este médico solo atiende pacientes existentes');
      }
    }

    if (profile.requires_insurance_info && !dto.insuranceProvider) {
      throw new BadRequestException('Se requieren datos de obra social');
    }

    // Verificar disponibilidad real
    const conflict = await this.apptService.checkConflicts(
      profile.doctor_id,
      dto.requestedDate,
      dto.requestedStartTime,
      dto.requestedEndTime,
    );
    if (conflict.hasConflict) {
      throw new ConflictException('Ese horario ya no está disponible');
    }

    // Determinar estado inicial según modalidad
    const mode = profile.booking_mode;
    let status: string;
    let depositRequired: number | null = null;
    let paymentDeadline: Date | null = null;

    // Si el paciente eligió pagar en el consultorio no hay seña que esperar
    const pagaEnConsultorio = dto.paymentMethod === 'cash';

    if (mode === 'open' || (mode === 'deposit' && pagaEnConsultorio)) {
      status = 'confirmed';
    } else if (mode === 'approval' || (mode === 'deposit_approval' && pagaEnConsultorio)) {
      status = 'pending_approval';
    } else {
      // deposit o deposit_approval
      status = 'pending_payment';
      depositRequired = profile.deposit_amount
        ?? (profile.consultation_fee && profile.deposit_percentage
            ? (profile.consultation_fee * profile.deposit_percentage / 100)
            : null);
      paymentDeadline = new Date(Date.now() + profile.payment_deadline_minutes * 60000);
    }

    // Buscar paciente existente. El DNI identifica a la persona; el teléfono solo si además coincide
    // el nombre (una familia suele compartir celular: antes el turno quedaba a nombre de otro paciente).
    const dni = (dto.dni || '').replace(/\D/g, '');
    let existingPatient: { id: string } | null = null;
    if (dni) {
      existingPatient = await this.db.queryOne(
        `SELECT id FROM patients WHERE organization_id = $1 AND regexp_replace(COALESCE(dni, ''), '\\D', '', 'g') = $2
         ORDER BY created_at LIMIT 1`,
        [profile.organization_id, dni],
      );
    }
    if (!existingPatient && dto.phone) {
      existingPatient = await this.db.queryOne(
        `SELECT id FROM patients
         WHERE organization_id = $1 AND phone = $2
           AND (dni IS NULL OR $5 = '' OR regexp_replace(dni, '\\D', '', 'g') = $5)
           AND lower(unaccent_simple(first_name)) = lower(unaccent_simple($3))
           AND lower(unaccent_simple(last_name)) = lower(unaccent_simple($4))
         ORDER BY created_at LIMIT 1`,
        [profile.organization_id, dto.phone, (dto.firstName || '').trim(), (dto.lastName || '').trim(), dni],
      );
    }
    if (existingPatient) {
      // Completa lo que el paciente no tenía cargado, sin pisar datos
      await this.db.query(
        `UPDATE patients SET
           email = COALESCE(NULLIF(email, ''), $2), dni = COALESCE(NULLIF(dni, ''), $3),
           date_of_birth = COALESCE(date_of_birth, $4::date),
           insurance_provider = COALESCE(NULLIF(insurance_provider, ''), $5),
           insurance_number = COALESCE(NULLIF(insurance_number, ''), $6)
         WHERE id = $1`,
        [existingPatient.id, dto.email || null, dto.dni || null, dto.dateOfBirth || null, dto.insuranceProvider || null, dto.insuranceNumber || null],
      ).catch((e) => this.logger.warn(`No se pudo completar el paciente: ${e.message}`));
    }

    const creado = await this.db.transaction(async (client) => {
      // Otra persona pudo tomar el horario mientras se completaba la reserva: se vuelve a mirar con la agenda bloqueada
      await bloquearAgenda(client, profile.doctor_id, dto.requestedDate);
      const ocupado = await this.apptService.checkConflicts(
        profile.doctor_id, dto.requestedDate, dto.requestedStartTime, dto.requestedEndTime, undefined, client);
      if (ocupado.hasConflict) throw new ConflictException('Ese horario ya no está disponible');
      // Crear solicitud
      const booking = await client.query(
        `INSERT INTO booking_requests (
          org_doctor_id, organization_id, patient_id,
          first_name, last_name, dni, email, phone, date_of_birth,
          insurance_provider, insurance_number,
          requested_date, requested_start_time, requested_end_time, reason,
          is_first_visit, status, deposit_required, payment_method, payment_deadline, source
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::time,$14::time,$15,$16,$17,$18,$19,$20,$21)
        RETURNING *`,
        [
          profile.org_doctor_id, profile.organization_id, existingPatient?.id || null,
          dto.firstName, dto.lastName, dto.dni, dto.email, dto.phone, dto.dateOfBirth,
          dto.insuranceProvider, dto.insuranceNumber,
          dto.requestedDate, dto.requestedStartTime, dto.requestedEndTime, dto.reason,
          !existingPatient, status, depositRequired, dto.paymentMethod,
          paymentDeadline?.toISOString() || null, dto.source || 'public_link',
        ],
      );

      const bookingRow = booking.rows[0];

      // Bloquear el slot temporalmente
      const holdExpiry = paymentDeadline || new Date(Date.now() + 30 * 60000);
      await client.query(
        `INSERT INTO slot_holds (org_doctor_id, date, start_time, end_time, booking_request_id, expires_at)
         VALUES ($1, $2::date, $3::time, $4::time, $5, $6)`,
        [profile.org_doctor_id, dto.requestedDate, dto.requestedStartTime,
         dto.requestedEndTime, bookingRow.id, holdExpiry.toISOString()],
      );

      // Siempre crear el appointment con el status correspondiente
      // para que aparezca en la agenda del médico (iOS y web)
      const appt = await this.createAppointmentFromBooking(client, bookingRow, profile, status);
      await client.query(
        `UPDATE booking_requests SET appointment_id = $1 WHERE id = $2`,
        [appt.id, bookingRow.id],
      );
      bookingRow.appointment_id = appt.id;
      // Consentimiento para recibir resumen, indicaciones y seguimiento por WhatsApp (Ley 25.326)
      if (dto.aceptaSeguimientoWa && appt.patient_id) {
        await client.query(
          `UPDATE patients SET wa_seguimiento_consent_at = COALESCE(wa_seguimiento_consent_at, now()), wa_seguimiento_consent_origen = COALESCE(wa_seguimiento_consent_origen, 'reserva') WHERE id = $1`,
          [appt.patient_id]);
      }

      // Notificar al médico (push real + DB)
      const pushTitle = status === 'confirmed' ? 'Nuevo turno reservado' : 'Nueva solicitud de turno';
      const dia = new Date(dto.requestedDate + 'T12:00:00Z').toLocaleDateString('es-AR', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' });
      const pushBody = `${dto.firstName} ${dto.lastName} · ${dia} ${String(dto.requestedStartTime).slice(0, 5)} hs`;
      this.pushService.sendToDoctor(profile.doctor_id, {
        title: pushTitle,
        body: pushBody,
        data: { bookingRequestId: bookingRow.id, appointmentId: appt.id, patientId: appt.patient_id, status, type: 'new_booking' },
        sound: 'default',
        category: status === 'confirmed' ? 'NEW_APPOINTMENT' : 'BOOKING_REQUEST',
      }).catch(err => this.logger.warn(`Push notification failed: ${err.message}`));

      this.logger.log(`Booking created: ${bookingRow.id} (${status}) for ${slug}`);

      return {
        booking: bookingRow,
        confirmationToken: bookingRow.confirmation_token,
        status,
        depositRequired,
        paymentDeadline,
        paymentInfo: depositRequired ? {
          amount: depositRequired,
          methods: profile.payment_methods,
          bankName: profile.bank_name,
          accountHolder: profile.bank_account_holder,
          cbu: profile.bank_cbu,
          alias: profile.bank_alias,
          deadlineMinutes: profile.payment_deadline_minutes,
        } : null,
      };
    });
    // Email con la invitación de calendario (si el paciente dejó su email)
    if (creado.status === 'confirmed' && creado.booking?.appointment_id) this.turnoEmail.confirmacion(creado.booking.appointment_id);
    return creado;
  }

  /** Consultar estado de una reserva por token */
  async getBookingByToken(token: string) {
    const booking = await this.db.queryOne(
      `SELECT br.*, 
              d.first_name || ' ' || d.last_name AS doctor_name,
              d.specialty, o.name AS org_name, o.address, o.phone AS org_phone,
              bs.bank_name, bs.bank_account_holder, bs.bank_cbu, bs.bank_alias,
              bs.payment_methods, bs.cancellation_policy_text, bs.instructions
       FROM booking_requests br
       JOIN organization_doctors od ON od.id = br.org_doctor_id
       JOIN doctors d ON d.id = od.doctor_id
       JOIN organizations o ON o.id = br.organization_id
       LEFT JOIN booking_settings bs ON bs.org_doctor_id = br.org_doctor_id
       WHERE br.confirmation_token = $1`,
      [token],
    );
    if (!booking) throw new NotFoundException('Reserva no encontrada');
    return booking;
  }

  /** Subir comprobante de pago */
  async uploadPaymentProof(token: string, proofUrl: string, reference?: string) {
    const booking = await this.getBookingByToken(token);

    if (booking.status !== 'pending_payment') {
      throw new BadRequestException('Esta reserva no requiere pago');
    }

    return this.db.transaction(async (client) => {
      await client.query(
        `UPDATE booking_requests
         SET payment_status = 'proof_uploaded', payment_proof_url = $1, payment_reference = $2
         WHERE confirmation_token = $3`,
        [proofUrl, reference, token],
      );

      await client.query(
        `INSERT INTO payments (organization_id, booking_request_id, amount, method, status, proof_url, reference)
         VALUES ($1, $2, $3, $4, 'proof_uploaded', $5, $6)`,
        [booking.organization_id, booking.id, booking.deposit_required,
         booking.payment_method || 'transfer', proofUrl, reference],
      );

      // Notificar al médico (push real)
      const orgDoctor = await client.query(
        `SELECT doctor_id FROM organization_doctors WHERE id = $1`,
        [booking.org_doctor_id],
      );

      this.pushService.sendToDoctor(orgDoctor.rows[0].doctor_id, {
        title: 'Comprobante de pago recibido',
        body: `${booking.first_name} ${booking.last_name} subió el comprobante`,
        data: { bookingRequestId: booking.id, type: 'booking_payment' },
        sound: 'default',
        category: 'PAYMENT_RECEIVED',
      }).catch(err => this.logger.warn(`Push notification failed: ${err.message}`));

      return { message: 'Comprobante recibido. El médico lo va a verificar.' };
    });
  }

  /** Cancelar reserva (paciente) */
  async cancelBooking(token: string, reason?: string) {
    const booking = await this.getBookingByToken(token);

    const apptDateTime = new Date(`${booking.requested_date}T${booking.requested_start_time}`);
    const hoursUntil = (apptDateTime.getTime() - Date.now()) / 3600000;

    const settings = await this.db.queryOne(
      `SELECT min_hours_before_cancel, refund_on_early_cancel FROM booking_settings WHERE org_doctor_id = $1`,
      [booking.org_doctor_id],
    );

    const canRefund = hoursUntil >= (settings?.min_hours_before_cancel || 24)
                      && settings?.refund_on_early_cancel;

    await this.db.transaction(async (client) => {
      await client.query(
        `UPDATE booking_requests SET status = 'cancelled' WHERE confirmation_token = $1`,
        [token],
      );

      if (booking.appointment_id) {
        await client.query(
          `UPDATE appointments SET status = 'cancelled', cancelled_at = NOW(), cancelled_by = 'patient', cancelled_reason = $1
           WHERE id = $2`,
          [reason || 'Cancelado por el paciente', booking.appointment_id],
        );
      }

      await client.query(`DELETE FROM slot_holds WHERE booking_request_id = $1`, [booking.id]);

      if (canRefund && booking.payment_status === 'confirmed') {
        await client.query(
          `UPDATE payments SET status = 'refunded' WHERE booking_request_id = $1`,
          [booking.id],
        );
      }
    });

    // Notificar al doctor que el paciente canceló
    const doctorInfo = await this.db.queryOne(
      `SELECT od.doctor_id FROM organization_doctors od WHERE od.id = $1`,
      [booking.org_doctor_id],
    );
    if (doctorInfo) {
      this.pushService.sendToDoctor(doctorInfo.doctor_id, {
        title: '❌ Turno cancelado por paciente',
        body: `${booking.first_name} ${booking.last_name} canceló el turno del ${booking.requested_date} a las ${booking.requested_start_time?.substring(0, 5)}${reason ? ': ' + reason : ''}`,
        category: 'appointment_cancelled',
        data: { type: 'booking_cancelled', bookingId: booking.id, date: booking.requested_date },
        sound: 'default',
      }).catch(err => this.logger.warn(`Push notification failed: ${err.message}`));
    }

    // Notificar a la waitlist que se liberó un slot
    try {
      const waitlistEntries = await this.db.queryMany(
        `SELECT we.*, d.first_name || ' ' || d.last_name AS doctor_name
         FROM waitlist_entries we
         JOIN organization_doctors od ON od.id = we.org_doctor_id
         JOIN doctors d ON d.id = od.doctor_id
         WHERE we.org_doctor_id = $1 AND we.status = 'waiting'
         ORDER BY we.priority DESC, we.created_at ASC LIMIT 3`,
        [booking.org_doctor_id],
      );
      for (const entry of waitlistEntries) {
        if (entry.patient_auth_id) {
          this.pushService.sendToPatient(entry.patient_auth_id, {
            title: '🎉 ¡Se liberó un turno!',
            body: `Hay disponibilidad con Dr/a. ${entry.doctor_name} el ${booking.requested_date}. Reservá antes de que se ocupe.`,
            category: 'slot_released',
            data: { type: 'slot_released', date: booking.requested_date },
            sound: 'default',
          }).catch(err => this.logger.warn(`Waitlist push failed: ${err.message}`));
        }
      }
    } catch (err) {
      this.logger.warn(`Waitlist notification failed: ${err.message}`);
    }

    return {
      message: 'Reserva cancelada',
      refundEligible: canRefund,
      hoursBeforeAppointment: Math.round(hoursUntil),
    };
  }

  // ═══════════════════════════════════════════════════════════
  // GESTIÓN (lado médico)
  // ═══════════════════════════════════════════════════════════

  /** Solicitudes pendientes */
  async getPendingRequests(orgId: string, doctorId: string) {
    const orgDoctorId = await this.getOrgDoctorId(orgId, doctorId);

    return this.db.queryMany(
      `SELECT br.*, p.id AS existing_patient_id
       FROM booking_requests br
       LEFT JOIN patients p ON p.id = br.patient_id
       WHERE br.org_doctor_id = $1
         AND br.status IN ('pending_payment', 'pending_approval')
       ORDER BY br.created_at DESC`,
      [orgDoctorId],
    );
  }

  /** Aprobar solicitud */
  async approveRequest(orgId: string, doctorId: string, requestId: string) {
    const booking = await this.db.queryOne(
      `SELECT * FROM booking_requests WHERE id = $1 AND organization_id = $2`,
      [requestId, orgId],
    );
    if (!booking) throw new NotFoundException('Solicitud no encontrada');

    const profile = await this.db.queryOne(
      `SELECT od.id AS org_doctor_id, od.doctor_id, od.organization_id
       FROM organization_doctors od WHERE od.id = $1`,
      [booking.org_doctor_id],
    );

    const aprobado = await this.db.transaction(async (client) => {
      // El paciente pudo cancelar, u otra persona responder, mientras la solicitud estaba en pantalla
      const vigente = (await client.query(`SELECT status FROM booking_requests WHERE id = $1 FOR UPDATE`, [requestId])).rows[0];
      if (['cancelled', 'rejected', 'expired'].includes(vigente?.status)) {
        throw new ConflictException('Esta solicitud ya no está pendiente. Actualizá la lista.');
      }
      // Crear paciente si no existe
      let patientId = booking.patient_id;
      if (!patientId) {
        const newPatient = await client.query(
          `INSERT INTO patients (organization_id, first_name, last_name, dni, email, phone,
                                 date_of_birth, insurance_provider, insurance_number)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
          [orgId, booking.first_name, booking.last_name, booking.dni, booking.email,
           booking.phone, booking.date_of_birth, booking.insurance_provider, booking.insurance_number],
        );
        patientId = newPatient.rows[0].id;
      }

      // Actualizar el appointment existente a 'confirmed' (ya fue creado en createBooking)
      let apptResult;
      if (booking.appointment_id) {
        apptResult = await client.query(
          `UPDATE appointments SET status = 'confirmed', patient_id = $1
           WHERE id = $2 RETURNING *`,
          [patientId, booking.appointment_id],
        );
      } else {
        // Fallback: crear appointment si no existe (bookings antiguos pre-fix)
        apptResult = await client.query(
          `INSERT INTO appointments (organization_id, org_doctor_id, patient_id, date,
                                     start_time, end_time, status, reason, is_first_visit,
                                     created_by_type, created_by_id)
           VALUES ($1,$2,$3,$4::date,$5::time,$6::time,'confirmed',$7,$8,'patient',$3)
           RETURNING *`,
          [orgId, booking.org_doctor_id, patientId, booking.requested_date,
           booking.requested_start_time, booking.requested_end_time,
           booking.reason, booking.is_first_visit],
        );
      }

      await client.query(
        `UPDATE booking_requests
         SET status = 'confirmed', patient_id = $1, appointment_id = $2,
             reviewed_at = NOW(), reviewed_by = $3
         WHERE id = $4`,
        [patientId, apptResult.rows[0].id, doctorId, requestId],
      );

      await client.query(`DELETE FROM slot_holds WHERE booking_request_id = $1`, [requestId]);

      this.logger.log(`Booking approved: ${requestId} → appointment ${apptResult.rows[0].id}`);

      return { appointment: apptResult.rows[0], patientId };
    });
    if (aprobado?.appointment?.id) this.turnoEmail.confirmacion(aprobado.appointment.id);
    return aprobado;
  }

  /** Rechazar solicitud */
  async rejectRequest(orgId: string, doctorId: string, requestId: string, reason?: string) {
    await this.db.transaction(async (client) => {
      await client.query(
        `UPDATE booking_requests
         SET status = 'rejected', rejection_reason = $1, reviewed_at = NOW(), reviewed_by = $2
         WHERE id = $3 AND organization_id = $4`,
        [reason, doctorId, requestId, orgId],
      );
      // El turno que se creó al reservar queda cancelado (si no, seguía figurando como pendiente)
      await client.query(
        `UPDATE appointments SET status = 'cancelled', cancelled_at = NOW(), cancelled_reason = $1
         WHERE id = (SELECT appointment_id FROM booking_requests WHERE id = $2 AND organization_id = $3)
           AND status IN ('pending_approval','pending_payment','pending')`,
        [reason || 'Solicitud rechazada', requestId, orgId],
      );
      await client.query(`DELETE FROM slot_holds WHERE booking_request_id = $1`, [requestId]);
    });
    return { message: 'Solicitud rechazada' };
  }

  /** Confirmar pago recibido */
  async confirmPayment(orgId: string, doctorId: string, requestId: string) {
    const booking = await this.db.queryOne(
      `SELECT * FROM booking_requests WHERE id = $1 AND organization_id = $2`,
      [requestId, orgId],
    );
    if (!booking) throw new NotFoundException('Solicitud no encontrada');

    await this.db.query(
      `UPDATE booking_requests
       SET payment_status = 'confirmed', payment_confirmed_at = NOW()
       WHERE id = $1`,
      [requestId],
    );

    await this.db.query(
      `UPDATE payments SET status = 'confirmed', confirmed_by = $1, confirmed_at = NOW()
       WHERE booking_request_id = $2`,
      [doctorId, requestId],
    );

    // Si la modalidad es solo depósito (sin aprobación), aprobar automáticamente
    const settings = await this.db.queryOne(
      `SELECT booking_mode FROM booking_settings WHERE org_doctor_id = $1`,
      [booking.org_doctor_id],
    );

    if (settings?.booking_mode === 'deposit') {
      return this.approveRequest(orgId, doctorId, requestId);
    }

    await this.db.query(
      `UPDATE booking_requests SET status = 'pending_approval' WHERE id = $1`,
      [requestId],
    );

    return { message: 'Pago confirmado. Pendiente de aprobación.' };
  }

  /** Registrar no-show y cobrar si corresponde */
  async registerNoShow(orgId: string, doctorId: string, appointmentId: string) {
    const appt = await this.db.queryOne(
      `SELECT a.*, od.id AS org_doctor_id FROM appointments a
       JOIN organization_doctors od ON od.id = a.org_doctor_id
       WHERE a.id = $1 AND a.organization_id = $2`,
      [appointmentId, orgId],
    );
    if (!appt) throw new NotFoundException('Turno no encontrado');

    const settings = await this.db.queryOne(
      `SELECT charge_on_no_show, no_show_fee, keeps_deposit_on_no_show
       FROM booking_settings WHERE org_doctor_id = $1`,
      [appt.org_doctor_id],
    );

    await this.db.query(
      `UPDATE appointments SET status = 'no_show' WHERE id = $1`,
      [appointmentId],
    );

    let charged = null;

    if (settings?.charge_on_no_show && settings.no_show_fee) {
      const payment = await this.db.queryOne(
        `INSERT INTO payments (organization_id, appointment_id, patient_id, amount, method, status, payment_type, notes)
         VALUES ($1, $2, $3, $4, 'cash', 'pending', 'no_show_fee', 'Cargo por inasistencia')
         RETURNING *`,
        [orgId, appointmentId, appt.patient_id, settings.no_show_fee],
      );
      charged = payment;
    }

    return {
      message: 'Inasistencia registrada',
      keepsDeposit: settings?.keeps_deposit_on_no_show ?? false,
      noShowCharge: charged,
    };
  }

  // ═══════════════════════════════════════════════════════════
  // REGISTRO PÚBLICO DE PACIENTE EN CARTILLA
  // ═══════════════════════════════════════════════════════════

  async registerPatientPublic(slug: string, dto: any) {
    const profile = await this.getPublicProfile(slug);

    // Verificar duplicado por DNI o teléfono
    if (dto.dni || dto.phone) {
      const existing = await this.db.queryOne(
        `SELECT id, first_name, last_name FROM patients
         WHERE organization_id = $1 AND is_active = true
           AND (($2::text IS NOT NULL AND dni = $2) OR ($3::text IS NOT NULL AND phone = $3))`,
        [profile.organization_id, dto.dni || null, dto.phone || null],
      );
      if (existing) {
        throw new ConflictException(
          `Ya existe un paciente registrado con ese ${dto.dni ? 'DNI' : 'teléfono'}: ${existing.first_name} ${existing.last_name}`,
        );
      }
    }

    const patient = await this.db.queryOne(
      `INSERT INTO patients (
        organization_id, first_name, last_name, dni, email, phone,
        date_of_birth, gender, address, city, province,
        insurance_provider, insurance_number, insurance_plan,
        notes, primary_doctor_id
      ) VALUES ($1,$2,$3,$4,$5,$6,$7::date,$8,$9,$10,$11,$12,$13,$14,$15,$16)
      RETURNING *`,
      [
        profile.organization_id,
        dto.firstName || dto.first_name,
        dto.lastName || dto.last_name,
        dto.dni || null,
        dto.email || null,
        dto.phone || null,
        dto.dateOfBirth || dto.date_of_birth || null,
        ({ M: 'male', masculino: 'male', male: 'male', F: 'female', femenino: 'female', female: 'female', X: 'other', otro: 'other', other: 'other' } as Record<string, string>)[dto.gender || ''] || null,
        dto.address || null,
        dto.city || null,
        dto.province || null,
        dto.insuranceProvider || dto.insurance_provider || null,
        dto.insuranceNumber || dto.insurance_number || null,
        dto.insurancePlan || dto.insurance_plan || null,
        dto.notes || null,
        profile.doctor_id,
      ],
    );

    // Notificar al médico
    this.pushService.sendToDoctor(profile.doctor_id, {
      title: 'Nuevo paciente registrado',
      body: `${patient.first_name} ${patient.last_name} se sumó a tu cartilla`,
      data: { patientId: patient.id, type: 'new_patient' },
      sound: 'default',
      category: 'NEW_PATIENT',
    }).catch(err => this.logger.warn(`Push notification failed: ${err.message}`));

    this.logger.log(`Patient self-registered: ${patient.first_name} ${patient.last_name} via ${slug}`);

    return {
      message: '¡Registro exitoso!',
      patient: {
        id: patient.id,
        firstName: patient.first_name,
        lastName: patient.last_name,
        email: patient.email,
      },
      doctor: {
        name: profile.doctor_name,
        specialty: profile.specialty,
        orgName: profile.org_name,
      },
    };
  }

  // ─── Helpers ────────────────────────────────────────────

  private async getOrgDoctorId(orgId: string, doctorId: string): Promise<string> {
    const r = await this.db.queryOne(
      `SELECT id FROM organization_doctors WHERE organization_id = $1 AND doctor_id = $2 AND is_active = true`,
      [orgId, doctorId],
    );
    if (!r) throw new NotFoundException('Doctor no pertenece a esta organización');
    return r.id;
  }

  private slugify(text: string): string {
    return text.toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  private async uniqueSlug(base: string): Promise<string> {
    // El link corto es tusrecetasmed.com/<slug>: no puede pisar páginas del sitio
    const reservadas = ['portal', 'medicos', 'reservar', 'registro', 'turno', 'farmacia', 'privacidad', 'terminos', 'api', 'admin', 'app', 'precios', 'login', 'consulta'];
    if (!base || base.length < 3 || reservadas.includes(base)) base = `dr-${base || 'consultorio'}`;
    let slug = base;
    let n = 1;
    while (await this.db.queryOne(`SELECT id FROM booking_settings WHERE public_slug = $1`, [slug])) {
      slug = `${base}-${n}`;
      n++;
    }
    return slug;
  }

  private async createAppointmentFromBooking(client: any, booking: any, profile: any, appointmentStatus = 'confirmed') {
    let patientId = booking.patient_id;

    // Dos reservas a la vez de la misma persona: la segunda espera y usa la ficha que creó la primera
    const dni = String(booking.dni || '').replace(/\D/g, '');
    if (!patientId && dni) {
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('paciente'), hashtext($1 || ':' || $2))`, [profile.organization_id, dni]);
      const ya = await client.query(
        `SELECT id FROM patients WHERE organization_id = $1 AND regexp_replace(COALESCE(dni, ''), '\\D', '', 'g') = $2 ORDER BY created_at LIMIT 1`,
        [profile.organization_id, dni]);
      if (ya.rows[0]) {
        patientId = ya.rows[0].id;
        await client.query(`UPDATE booking_requests SET patient_id = $1 WHERE id = $2`, [patientId, booking.id]);
      }
    }

    if (!patientId) {
      const newPatient = await client.query(
        `INSERT INTO patients (organization_id, first_name, last_name, dni, email, phone,
                               date_of_birth, insurance_provider, insurance_number)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [profile.organization_id, booking.first_name, booking.last_name, booking.dni,
         booking.email, booking.phone, booking.date_of_birth,
         booking.insurance_provider, booking.insurance_number],
      );
      patientId = newPatient.rows[0].id;
      await client.query(`UPDATE booking_requests SET patient_id = $1 WHERE id = $2`, [patientId, booking.id]);
    }

    const appt = await client.query(
      `INSERT INTO appointments (organization_id, org_doctor_id, patient_id, date,
                                 start_time, end_time, status, reason, is_first_visit,
                                 created_by_type, created_by_id)
       VALUES ($1,$2,$3,$4::date,$5::time,$6::time,$7,$8,$9,'patient',$3)
       RETURNING *`,
      [profile.organization_id, profile.org_doctor_id, patientId, booking.requested_date,
       booking.requested_start_time, booking.requested_end_time,
       appointmentStatus, booking.reason, booking.is_first_visit],
    );

    return appt.rows[0];
  }
}
