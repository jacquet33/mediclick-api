import { Injectable, UnauthorizedException, ConflictException, BadRequestException, ForbiddenException, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { AvisosAdminService } from '../../common/avisos-admin.service';
import * as bcrypt from 'bcrypt';
import { DatabaseService } from '../../database/database.service';
import { EmailService } from '../email/email.service';
import { createHash, timingSafeEqual, randomUUID } from 'crypto';
import { problemaClave } from '../../common/cifrado';
import { RegistroActividadService } from '../../common/registro-actividad.service';

/** Rechaza contraseñas que no cumplen la política (10+ caracteres, mayúscula, minúscula, número y símbolo) */
export function exigirClaveSegura(clave: string) {
  const p = problemaClave(clave);
  if (p) throw new BadRequestException(p);
}

const sha256 = (t: string) => createHash('sha256').update(t).digest('hex');
const safeEqual = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export interface TokenPayload {
  sub: string;
  email: string;
  role: string;
  userType: 'doctor' | 'patient' | 'staff';
  patientId?: string;
  staffId?: string;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

export interface DoctorOrg {
  org_doctor_id: string;
  org_id: string;
  org_name: string;
  org_type: string;
  role: string;
  is_owner: boolean;
}

export interface AuthSession extends AuthTokens {
  userType: 'doctor' | 'patient' | 'staff';
  user: Record<string, unknown>;
  organizations?: DoctorOrg[];
  subscription?: Record<string, unknown>;
  // Compat: la app vieja busca "doctor"
  doctor?: Record<string, unknown>;
}

export interface RegisterDto {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  phone?: string;
  medicalLicense: string;
  specialty?: string;
}

export interface RegisterPatientDto {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  phone: string;
  dni?: string;
  dateOfBirth?: string;
  insuranceProvider?: string;
  insuranceNumber?: string;
  organizationId?: string;
}

export interface LoginDto {
  email: string;
  password: string;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private db: DatabaseService,
    private jwt: JwtService,
    private config: ConfigService,
    private emailService: EmailService,
    private avisos: AvisosAdminService,
    private registro: RegistroActividadService,
  ) {}

  // ═══════════════════════════════════════════════════════════
  // LOGIN UNIFICADO
  // ═══════════════════════════════════════════════════════════

  async login(dto: LoginDto, ip?: string): Promise<AuthSession> {
    const email = dto.email.toLowerCase().trim();

    // Buscar en la vista unificada
    const user = await this.db.queryOne(
      `SELECT * FROM v_login_lookup WHERE email = $1 AND is_active = true`,
      [email],
    );

    if (!user) {
      this.registro.registrar({ actorTipo: 'publico', accion: 'login_fallido', recurso: 'login', ip, detalle: { email } });
      throw new UnauthorizedException('Credenciales inválidas');
    }

    const valid = await bcrypt.compare(dto.password, user.password_hash);
    if (!valid) {
      this.registro.registrar({ actorTipo: user.user_type, actorId: user.user_id, accion: 'login_fallido', recurso: 'login', ip });
      throw new UnauthorizedException('Credenciales inválidas');
    }
    this.registro.registrar({ actorTipo: user.user_type, actorId: user.user_id, accion: 'login', recurso: 'login', ip });
    // Si la contraseña no cumple la política vigente, se le pide cambiarla (y no puede recetar hasta hacerlo)
    const claveSegura = !problemaClave(dto.password);
    if (user.user_type === 'doctor') await this.db.query(`UPDATE doctors SET clave_segura = $2 WHERE id = $1`, [user.user_id, claveSegura]).catch(() => undefined);
    if (!claveSegura) user.debe_cambiar_clave = true;

    switch (user.user_type) {
      case 'doctor': return this.buildDoctorSession(user);
      case 'patient': return this.buildPatientSession(user);
      case 'staff': return this.buildStaffSession(user);
      default: throw new UnauthorizedException('Tipo de usuario desconocido');
    }
  }

  // ─── Sesión de doctor ────────────────────────────────────

  async buildDoctorSession(user: any): Promise<AuthSession> {
    const tokens = await this.generateTokens({
      sub: user.user_id, email: user.email, role: 'doctor', userType: 'doctor',
    });

    await this.updateRefreshToken('doctors', user.user_id, tokens.refreshToken);
    await this.db.query('UPDATE doctors SET last_login_at = NOW() WHERE id = $1', [user.user_id]);

    const { password_hash, ...safeUser } = user;

    const organizations = await this.db.queryMany(
      `SELECT org_doctor_id, org_id, org_name, org_type, role, is_owner
       FROM v_doctor_orgs WHERE doctor_id = $1 ORDER BY org_name`,
      [user.user_id],
    );

    const subscription = await this.db.queryOne(
      `SELECT plan, is_pro, max_appointments_per_month, max_organizations
       FROM v_doctor_subscription WHERE doctor_id = $1`,
      [user.user_id],
    );

    this.logger.log(`Doctor login: ${user.email}`);
    return {
      ...tokens,
      userType: 'doctor',
      user: safeUser,
      doctor: safeUser,  // backward compat
      organizations,
      subscription: subscription || { plan: 'free', is_pro: false },
    };
  }

  // ─── Sesión de paciente ──────────────────────────────────

  async buildPatientSession(user: any): Promise<AuthSession> {
    const tokens = await this.generateTokens({
      sub: user.user_id, email: user.email, role: 'patient',
      userType: 'patient', patientId: user.patient_id,
    });

    await this.updateRefreshToken('patient_auth', user.user_id, tokens.refreshToken);
    await this.db.query('UPDATE patient_auth SET last_login_at = NOW() WHERE id = $1', [user.user_id]);

    // Datos del paciente
    const patient = await this.db.queryOne(
      `SELECT id, first_name, last_name, email, phone, dni, date_of_birth, gender,
              insurance_provider, insurance_plan, insurance_number
       FROM patients WHERE id = $1`, [user.patient_id],
    );

    // Turnos próximos
    const upcomingAppts = await this.db.queryMany(
      `SELECT a.id, a.date, a.start_time, a.end_time, a.status, a.reason,
              d.first_name || ' ' || d.last_name AS doctor_name, d.specialty,
              o.name AS org_name, o.address AS org_address
       FROM appointments a
       JOIN organization_doctors od ON od.id = a.org_doctor_id
       JOIN doctors d ON d.id = od.doctor_id
       JOIN organizations o ON o.id = a.organization_id
       WHERE a.patient_id = $1 AND a.date >= CURRENT_DATE AND a.status NOT IN ('cancelled','no_show')
       ORDER BY a.date, a.start_time LIMIT 10`,
      [user.patient_id],
    );

    this.logger.log(`Patient login: ${user.email}`);
    return {
      ...tokens,
      userType: 'patient',
      user: { ...patient, upcomingAppointments: upcomingAppts },
    };
  }

  // ─── Sesión de staff/admin ───────────────────────────────

  async buildStaffSession(user: any): Promise<AuthSession> {
    const tokens = await this.generateTokens({
      sub: user.user_id, email: user.email, role: 'staff',
      userType: 'staff', staffId: user.staff_id,
    });

    await this.updateRefreshToken('staff', user.user_id, tokens.refreshToken);
    await this.db.query('UPDATE staff SET last_login_at = NOW() WHERE id = $1', [user.user_id]);

    const { password_hash, ...safeUser } = user;

    // Organizaciones del staff con roles
    const organizations = await this.db.queryMany(
      `SELECT om.id AS member_id, om.organization_id AS org_id,
              o.name AS org_name, o.type AS org_type,
              r.code AS role_code, r.name AS role_name,
              r.level AS role_level, r.category AS role_category
       FROM organization_members om
       JOIN organizations o ON o.id = om.organization_id
       JOIN roles r ON r.id = om.role_id
       WHERE om.staff_id = $1 AND om.is_active = true
       ORDER BY o.name`,
      [user.staff_id],
    );

    this.logger.log(`Staff login: ${user.email}`);
    return {
      ...tokens,
      userType: 'staff',
      user: safeUser,
      organizations,
    };
  }

  // ═══════════════════════════════════════════════════════════
  // REGISTRO DE DOCTOR (existente)
  // ═══════════════════════════════════════════════════════════

  async register(dto: RegisterDto): Promise<AuthSession> {
    // La matrícula no identifica a una persona (las MP se repiten entre provincias): solo se valida el email.
    // El DNI se controla en la verificación profesional.
    const exists = await this.db.queryOne('SELECT id FROM doctors WHERE lower(email) = $1', [dto.email.toLowerCase()]);
    if (exists) {
      this.avisos.avisar('registro', 'Intento de registro con un email que ya existe', `${dto.firstName} ${dto.lastName} (${dto.email.toLowerCase()}) intentó crear una cuenta, pero ese email ya está registrado.`, { mail: false });
      throw new ConflictException('Ya existe una cuenta con ese email. Ingresá con tu contraseña o recuperala.');
    }

    exigirClaveSegura(dto.password);
    const passwordHash = await bcrypt.hash(dto.password, 12);

    // Transacción: crear doctor + org individual + agenda default + booking page
    const result = await this.db.transaction(async (client) => {
      const doc = await client.query(
        `INSERT INTO doctors (email, password_hash, first_name, last_name, phone, medical_license, specialty)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, email, role`,
        [dto.email.toLowerCase(), passwordHash, dto.firstName, dto.lastName,
         dto.phone || null, dto.medicalLicense, dto.specialty || 'Clínica médica'],
      );
      const doctor = doc.rows[0];

      // Auto-crear organización individual
      const orgName = `Dr. ${dto.firstName} ${dto.lastName}`.trim();
      const org = await client.query(
        `INSERT INTO organizations (name, type) VALUES ($1, 'individual') RETURNING id`,
        [orgName],
      );
      const orgId = org.rows[0].id;

      // Vincular doctor como owner
      const membership = await client.query(
        `INSERT INTO organization_doctors (organization_id, doctor_id, role, is_owner) VALUES ($1, $2, 'owner', true) RETURNING id`,
        [orgId, doctor.id],
      );
      const orgDoctorId = membership.rows[0].id;

      // Agenda default: Lunes a Viernes 9:00-18:00, turnos de 30min
      for (let day = 1; day <= 5; day++) {
        await client.query(
          `INSERT INTO doctor_schedules (org_doctor_id, day_of_week, start_time, end_time, slot_duration_minutes, max_patients_per_slot)
           VALUES ($1, $2, '09:00'::time, '18:00'::time, 30, 1)`,
          [orgDoctorId, day],
        );
      }

      // La página de turnos NO se crea acá: recién cuando se aprueba la matrícula (VerificationService.resolver)
      this.logger.log(`Onboarding completo para ${doctor.email}: org=${orgId} (en revisión)`);
      return doctor;
    });
    this.avisos.avisar('registro', `Nuevo médico: ${dto.firstName} ${dto.lastName}`,
      `${dto.firstName} ${dto.lastName} se registró con ${dto.email.toLowerCase()}${dto.specialty ? ` (${dto.specialty})` : ''}${dto.phone ? ` · Tel. ${dto.phone}` : ''}. La cuenta queda bloqueada hasta que apruebes su matrícula.`);

    // Enviar email de bienvenida (fire-and-forget, no bloquea el registro)
    this.emailService.sendWelcome(
      result.email,
      `${dto.firstName} ${dto.lastName}`,
    ).catch((err) => this.logger.warn('Welcome email failed', err));

    return this.buildDoctorSession({ ...result, user_id: result.id, password_hash: passwordHash, user_type: 'doctor' });
  }

  // ═══════════════════════════════════════════════════════════
  // REGISTRO DE PACIENTE (nuevo)
  // ═══════════════════════════════════════════════════════════

  async registerPatient(dto: RegisterPatientDto): Promise<AuthSession> {
    const email = dto.email.toLowerCase().trim();
    const phone = dto.phone?.replace(/\D/g, '') || '';

    // ¿Ya tiene cuenta?
    const existingAuth = await this.db.queryOne('SELECT id FROM patient_auth WHERE email = $1', [email]);
    if (existingAuth) throw new ConflictException('Ya tenés una cuenta con este email');

    exigirClaveSegura(dto.password);
    const passwordHash = await bcrypt.hash(dto.password, 12);

    // Vincular con un paciente existente solo si se demuestra que es la misma persona:
    //  - el email coincide con el cargado en su ficha, o
    //  - acaba de reservar un turno y crea la cuenta desde la confirmación (token de esa reserva, últimas 48 h).
    // Antes alcanzaba con conocer el DNI o el teléfono, lo que permitía ver la historia de otra persona.
    let patient: { id: string } | null = null;
    const token = String((dto as any).bookingToken || '').trim();
    if (token) {
      patient = await this.db.queryOne(
        // Solo si esa reserva CREÓ la ficha (paciente nuevo). Si la reserva se asoció a una ficha que ya existía
        // (por DNI), no alcanza: cualquiera que conozca un DNI podría reservar y quedarse con la historia clínica.
        `SELECT p.id FROM booking_requests br LEFT JOIN appointments a ON a.id = br.appointment_id
           JOIN patients p ON p.id = COALESCE(a.patient_id, br.patient_id)
          WHERE br.confirmation_token = $1 AND br.created_at > now() - interval '48 hours'
            AND p.created_at >= br.created_at - interval '2 minutes'`,
        [token],
      );
      if (patient && !(await this.db.queryOne(`SELECT 1 FROM patient_auth WHERE patient_id = $1`, [patient.id]))) {
        await this.db.query(`UPDATE patients SET email = COALESCE(NULLIF(email, ''), $1) WHERE id = $2`, [email, patient.id]);
      } else patient = null;
    }
    if (!patient) {
      patient = await this.db.queryOne(
        `SELECT p.id FROM patients p WHERE lower(p.email) = $1 AND NOT EXISTS (SELECT 1 FROM patient_auth pa WHERE pa.patient_id = p.id) LIMIT 1`,
        [email],
      );
    }

    if (!patient) {
      // Necesitamos un organization_id — buscar la primera org activa o la del dto
      let orgId = dto.organizationId;
      if (!orgId) {
        const defaultOrg = await this.db.queryOne('SELECT id FROM organizations WHERE is_active = true ORDER BY created_at LIMIT 1');
        orgId = defaultOrg?.id;
      }
      if (!orgId) throw new BadRequestException('No hay organizaciones disponibles');

      patient = await this.db.queryOne(
        `INSERT INTO patients (organization_id, first_name, last_name, email, phone, dni, date_of_birth,
          insurance_provider, insurance_number)
         VALUES ($1, $2, $3, $4, $5, $6, $7::date, $8, $9) RETURNING id`,
        [
          orgId, dto.firstName, dto.lastName, email,
          dto.phone, dto.dni || null, dto.dateOfBirth || null,
          dto.insuranceProvider || null, dto.insuranceNumber || null,
        ],
      );
    } else {
      // Actualizar email si no tenía
      await this.db.query(
        `UPDATE patients SET email = COALESCE(NULLIF(email, ''), $1) WHERE id = $2`,
        [email, patient.id],
      );
    }

    // Crear auth
    const auth = await this.db.queryOne(
      `INSERT INTO patient_auth (patient_id, email, password_hash, phone) VALUES ($1,$2,$3,$4) RETURNING id`,
      [patient.id, email, passwordHash, dto.phone],
    );

    this.logger.log(`Patient registered: ${email}`);
    return this.buildPatientSession({
      user_id: auth.id, email, patient_id: patient.id,
      password_hash: passwordHash, user_type: 'patient',
      first_name: dto.firstName, last_name: dto.lastName,
    });
  }

  /**
   * Cuenta creada desde el link de indicaciones. Se vincula con la ficha solo si tiene el link (llegó al WhatsApp del
   * paciente), pone el DNI completo que figura en la ficha y esa ficha todavía no tiene cuenta. Nunca crea otra ficha.
   */
  async registerPatientDesdeConsulta(dto: { consultaToken: string; dni: string; email: string; password: string }): Promise<AuthSession> {
    const c = await this.db.queryOne<any>(
      `SELECT cs.id, cs.accesos_fallidos, cs.created_at < now() - interval '60 days' AS vencido, p.id AS patient_id, p.dni, p.phone, p.first_name, p.last_name,
              EXISTS (SELECT 1 FROM patient_auth pa WHERE pa.patient_id = p.id) AS tiene
         FROM consulta_seguimientos cs JOIN patients p ON p.id = cs.patient_id WHERE cs.token = $1`, [String(dto.consultaToken || '')]);
    if (!c) throw new BadRequestException('Link inválido');
    if (c.accesos_fallidos >= 5) throw new ForbiddenException('Se bloqueó el link por intentos fallidos. Pedile al consultorio que te lo reenvíe.');
    if (c.vencido) throw new BadRequestException('Este link es de hace más de 60 días. Pedile uno nuevo al consultorio.');
    const dni = String(c.dni || '').replace(/\D/g, '');
    if (dni.length < 6) throw new BadRequestException('Tu ficha no tiene el DNI cargado. Pedile al consultorio que lo complete.');
    if (String(dto.dni || '').replace(/\D/g, '') !== dni) {
      await this.db.query(`UPDATE consulta_seguimientos SET accesos_fallidos = accesos_fallidos + 1 WHERE id = $1`, [c.id]);
      throw new BadRequestException('El DNI no coincide con el de tu ficha');
    }
    if (c.tiene) throw new ConflictException('Ya tenés una cuenta. Ingresá con tu email y contraseña.');
    const email = dto.email.toLowerCase().trim();
    if (await this.db.queryOne('SELECT id FROM patient_auth WHERE email = $1', [email])) throw new ConflictException('Ya hay una cuenta con ese email. Ingresá con tu contraseña o usá otro.');
    exigirClaveSegura(dto.password);
    const passwordHash = await bcrypt.hash(dto.password, 12);
    const auth = await this.db.queryOne(
      `INSERT INTO patient_auth (patient_id, email, password_hash, phone) VALUES ($1,$2,$3,$4) RETURNING id`, [c.patient_id, email, passwordHash, c.phone]);
    await this.db.query(`UPDATE patients SET email = COALESCE(NULLIF(email, ''), $1) WHERE id = $2`, [email, c.patient_id]);
    return this.buildPatientSession({ user_id: auth.id, email, patient_id: c.patient_id, password_hash: passwordHash, user_type: 'patient', first_name: c.first_name, last_name: c.last_name });
  }

  // ═══════════════════════════════════════════════════════════
  // REGISTRO DE STAFF (nuevo)
  // ═══════════════════════════════════════════════════════════

  async registerStaff(dto: {
    email: string; password: string; firstName: string; lastName: string;
    phone?: string; organizationId: string; roleCode: string;
  }): Promise<AuthSession> {
    const email = dto.email.toLowerCase().trim();
    const exists = await this.db.queryOne('SELECT id FROM staff WHERE email = $1', [email]);
    if (exists) throw new ConflictException('Email ya registrado');

    exigirClaveSegura(dto.password);
    const passwordHash = await bcrypt.hash(dto.password, 12);
    const staffMember = await this.db.queryOne(
      `INSERT INTO staff (email, password_hash, first_name, last_name, phone)
       VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [email, passwordHash, dto.firstName, dto.lastName, dto.phone || null],
    );

    // Asignar rol en la org
    const role = await this.db.queryOne('SELECT id FROM roles WHERE code = $1', [dto.roleCode]);
    if (role) {
      await this.db.query(
        `INSERT INTO organization_members (organization_id, staff_id, role_id, is_active)
         VALUES ($1,$2,$3,true)`,
        [dto.organizationId, staffMember.id, role.id],
      );
    }

    this.logger.log(`Staff registered: ${email} as ${dto.roleCode}`);
    return this.buildStaffSession({
      user_id: staffMember.id, email, staff_id: staffMember.id,
      password_hash: passwordHash, user_type: 'staff',
      first_name: dto.firstName, last_name: dto.lastName,
    });
  }

  // ═══════════════════════════════════════════════════════════
  // REFRESH / LOGOUT / CHANGE PASSWORD
  // ═══════════════════════════════════════════════════════════

  async refreshTokens(userId: string, refreshToken: string): Promise<AuthTokens> {
    // 1) La firma del refresh token tiene que ser válida y pertenecer al mismo usuario.
    let payload: any;
    try {
      payload = await this.jwt.verifyAsync(refreshToken, { secret: this.config.get('JWT_REFRESH_SECRET') });
    } catch {
      throw new UnauthorizedException('Token inválido');
    }
    if (!payload?.sub || payload.sub !== userId) throw new UnauthorizedException('Token inválido');
    // 2) Además tiene que ser el último emitido (rotación): se compara el SHA-256 completo del token
    //    (bcrypt solo mira 72 bytes y en un JWT esos bytes son casi fijos).
    const hash = sha256(refreshToken);
    for (const table of ['doctors', 'patient_auth', 'staff']) {
      const user = await this.db.queryOne(
        `SELECT id, email, refresh_token_hash FROM ${table} WHERE id = $1`,
        [userId],
      );
      if (user?.refresh_token_hash && safeEqual(user.refresh_token_hash, hash)) {
        const userType = table === 'doctors' ? 'doctor' : table === 'patient_auth' ? 'patient' : 'staff';
        const tokens = await this.generateTokens({
          sub: user.id, email: user.email, role: userType, userType: userType as any,
        });
        await this.updateRefreshToken(table, user.id, tokens.refreshToken);
        return tokens;
      }
    }
    throw new UnauthorizedException('Token inválido');
  }

  async logout(userId: string): Promise<void> {
    for (const table of ['doctors', 'patient_auth', 'staff']) {
      await this.db.query(`UPDATE ${table} SET refresh_token_hash = NULL WHERE id = $1`, [userId]);
    }
  }

  async changePassword(userId: string, currentPassword: string, newPassword: string): Promise<void> {
    // Buscar en las 3 tablas
    for (const table of ['doctors', 'patient_auth', 'staff']) {
      const user = await this.db.queryOne(`SELECT id, password_hash FROM ${table} WHERE id = $1`, [userId]);
      if (user) {
        const valid = await bcrypt.compare(currentPassword, user.password_hash);
        if (!valid) throw new UnauthorizedException('Contraseña actual incorrecta');
        exigirClaveSegura(newPassword);
        const newHash = await bcrypt.hash(newPassword, 12);
        await this.db.query(`UPDATE ${table} SET password_hash = $1, refresh_token_hash = NULL WHERE id = $2`, [newHash, userId]);
        if (table === 'doctors') await this.db.query(`UPDATE doctors SET clave_segura = true WHERE id = $1`, [userId]).catch(() => undefined);
        this.registro.registrar({ actorTipo: table === 'doctors' ? 'doctor' : table === 'staff' ? 'staff' : 'patient', actorId: userId, accion: 'cambio_clave', recurso: 'login' });
        return;
      }
    }
    throw new UnauthorizedException('Usuario no encontrado');
  }

  // ─── Recuperar contraseña ───────────────────────────────

  async pedirRecuperacion(emailIn: string, ip?: string) {
    const email = emailIn.toLowerCase().trim();
    if (!email.includes('@')) return;
    const user = await this.db.queryOne(`SELECT user_id, user_type FROM v_login_lookup WHERE email = $1 AND is_active = true`, [email]);
    if (!user) return;
    const recientes = await this.db.queryOne(`SELECT count(*)::int AS n FROM clave_recuperaciones WHERE email = $1 AND created_at > now() - interval '1 hour'`, [email]);
    if (recientes.n >= 3) return;
    const token = randomUUID() + randomUUID().replace(/-/g, '');
    await this.db.query(
      `INSERT INTO clave_recuperaciones (email, user_id, user_type, token_hash, expira_at) VALUES ($1,$2,$3,$4, now() + interval '1 hour')`,
      [email, user.user_id, user.user_type, sha256(token)]);
    const base = this.config.get('BASE_URL') || 'https://tusrecetasmed.com';
    const link = `${base}/portal#nueva-clave=${token}`;
    await this.emailService.send({
      to: email,
      subject: 'Elegí una contraseña nueva en TusRecetasMed',
      html: `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto"><h2 style="color:#1E3A5F">Recuperar contraseña</h2>
        <p>Recibimos un pedido para cambiar la contraseña de tu cuenta. El enlace vale 1 hora y sirve una sola vez.</p>
        <p><a href="${link}" style="display:inline-block;background:#1E3A5F;color:#fff;padding:12px 22px;border-radius:10px;text-decoration:none">Elegir contraseña nueva</a></p>
        <p style="color:#666;font-size:13px">Si no lo pediste vos, ignorá este mail: tu contraseña no cambia.</p></div>`,
    });
    this.registro.registrar({ actorTipo: user.user_type, actorId: user.user_id, accion: 'recuperar_clave', recurso: 'login', ip });
  }

  async restablecerClave(token: string, password: string, ip?: string) {
    const r = await this.db.queryOne(
      `SELECT id, user_id, user_type FROM clave_recuperaciones WHERE token_hash = $1 AND usado_at IS NULL AND expira_at > now()`, [sha256(token)]);
    if (!r) throw new BadRequestException('El enlace venció o ya se usó. Pedí uno nuevo.');
    exigirClaveSegura(password);
    const table = r.user_type === 'doctor' ? 'doctors' : r.user_type === 'staff' ? 'staff' : 'patient_auth';
    const hash = await bcrypt.hash(password, 12);
    await this.db.query(`UPDATE ${table} SET password_hash = $1, refresh_token_hash = NULL WHERE id = $2`, [hash, r.user_id]);
    if (table === 'doctors') await this.db.query(`UPDATE doctors SET clave_segura = true WHERE id = $1`, [r.user_id]);
    await this.db.query(`UPDATE clave_recuperaciones SET usado_at = now() WHERE id = $1`, [r.id]);
    // Cierra las sesiones de prescripción abiertas
    if (table === 'doctors') await this.db.query(`UPDATE segundo_factor_sesiones SET cerrada_at = now() WHERE doctor_id = $1 AND cerrada_at IS NULL`, [r.user_id]).catch(() => undefined);
    this.registro.registrar({ actorTipo: r.user_type, actorId: r.user_id, accion: 'cambio_clave', recurso: 'login', ip, detalle: { via: 'recuperacion' } });
  }

  // ─── Helpers ────────────────────────────────────────────

  private async generateTokens(payload: TokenPayload): Promise<AuthTokens> {
    const [accessToken, refreshToken] = await Promise.all([
      this.jwt.signAsync(payload, {
        secret: this.config.get('JWT_SECRET'),
        expiresIn: '7d',
      }),
      this.jwt.signAsync(payload, {
        secret: this.config.get('JWT_REFRESH_SECRET'),
        expiresIn: '30d',
        jwtid: randomUUID(), // cada refresh es único: el anterior deja de servir
      }),
    ]);
    return { accessToken, refreshToken };
  }

  private async updateRefreshToken(table: string, userId: string, refreshToken: string): Promise<void> {
    const hash = sha256(refreshToken);
    await this.db.query(`UPDATE ${table} SET refresh_token_hash = $1 WHERE id = $2`, [hash, userId]);
  }
}
