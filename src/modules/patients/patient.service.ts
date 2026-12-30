import { diaAR, hoyAR, listaTextos, nacimientoValido, textoONulo } from '../../common/fecha';
import { Injectable, NotFoundException, BadRequestException, Logger } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';

export interface CreatePatientDto {
  firstName: string;
  lastName: string;
  dni?: string;
  email?: string;
  phone?: string;
  dateOfBirth?: string;
  gender?: string;
  bloodType?: string;
  address?: string;
  city?: string;
  province?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  insuranceProvider?: string;
  insuranceNumber?: string;
  insurancePlan?: string;
  cuil?: string;
  primaryDoctorId?: string;
  allergies?: string[];
  chronicConditions?: string[];
  currentMedications?: string[];
  notes?: string;
}

const GENEROS: Record<string, string> = { male: 'male', female: 'female', other: 'other', not_specified: 'not_specified', M: 'male', F: 'female', X: 'other' };

@Injectable()
export class PatientService {
  private readonly logger = new Logger(PatientService.name);

  constructor(private db: DatabaseService) {}

  async findAll(orgId: string, query?: { search?: string; updatedSince?: string; page?: number; limit?: number }) {
    const page = query?.page || 1;
    const limit = Math.min(query?.limit || 50, 100);
    const offset = (page - 1) * limit;
    let whereClause = 'WHERE p.organization_id = $1 AND p.is_active = true';
    const params: any[] = [orgId];
    let idx = 2;

    if (query?.search) {
      // Cada palabra tiene que aparecer en el apellido, el nombre o el DNI (índice idx_patients_busqueda)
      const palabras = String(query.search).trim().split(/\s+/).filter(Boolean).slice(0, 6);
      for (const w of palabras) {
        const limpia = /^[\d.]+$/.test(w) ? w.replace(/\./g, '') : w.replace(/,/g, '');
        if (!limpia) continue;
        whereClause += ` AND texto_busqueda(COALESCE(p.last_name, '') || ' ' || COALESCE(p.first_name, '') || ' ' || COALESCE(p.dni, '')) LIKE texto_busqueda($${idx})`;
        params.push(`%${limpia.replace(/[\\%_]/g, '\\$&')}%`);
        idx++;
      }
    }

    if (query?.updatedSince) {
      whereClause += ` AND p.updated_at > $${idx}::timestamptz`;
      params.push(query.updatedSince);
      idx++;
    }

    const countResult = await this.db.queryOne(`SELECT COUNT(*) as total FROM patients p ${whereClause}`, params);

    params.push(limit, offset);
    const patients = await this.db.queryMany(
      `SELECT p.*, d.first_name || ' ' || d.last_name AS primary_doctor_name
       FROM patients p
       LEFT JOIN doctors d ON d.id = p.primary_doctor_id
       ${whereClause}
       ORDER BY p.last_name, p.first_name
       LIMIT $${idx} OFFSET $${idx + 1}`,
      params,
    );

    return { data: patients, total: parseInt(countResult.total), page, limit };
  }

  async findById(orgId: string, id: string) {
    const patient = await this.db.queryOne(
      `SELECT p.*, d.first_name || ' ' || d.last_name AS primary_doctor_name
       FROM patients p
       LEFT JOIN doctors d ON d.id = p.primary_doctor_id
       WHERE p.id = $1 AND p.organization_id = $2 AND p.is_active = true`,
      [id, orgId],
    );
    if (!patient) throw new NotFoundException('Paciente no encontrado');
    return patient;
  }

  async create(orgId: string, dto: any) {
    // Accept both camelCase and snake_case from iOS/web
    const firstName = dto.firstName || dto.first_name;
    const lastName = dto.lastName || dto.last_name;
    
    if (!textoONulo(firstName) || !textoONulo(lastName)) throw new BadRequestException('Completá nombre y apellido');
    const t = textoONulo;
    
    const patient = await this.db.queryOne(
      `INSERT INTO patients (
        organization_id, first_name, last_name, dni, cuil, email, phone,
        date_of_birth, address, city, province,
        insurance_provider, insurance_number, insurance_plan,
        primary_doctor_id, notes, allergies, chronic_conditions, current_medications, gender,
        emergency_contact_name, emergency_contact_phone
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::date,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,COALESCE($20,'not_specified')::gender_type,$21,$22)
      RETURNING *`,
      [
        orgId, t(firstName), t(lastName),
        t(dto.dni), t(dto.cuil),
        t(dto.email), t(dto.phone),
        nacimientoValido(dto.dateOfBirth ?? dto.date_of_birth),
        t(dto.address), t(dto.city), t(dto.province),
        t(dto.insuranceProvider ?? dto.insurance_provider),
        t(dto.insuranceNumber ?? dto.insurance_number),
        t(dto.insurancePlan ?? dto.insurance_plan),
        t(dto.primaryDoctorId ?? dto.primary_doctor_id),
        t(dto.notes),
        listaTextos(dto.allergies), listaTextos(dto.chronicConditions ?? dto.chronic_conditions), listaTextos(dto.currentMedications ?? dto.current_medications),
        GENEROS[dto.gender] || null,
        t(dto.emergencyContactName ?? dto.emergency_contact_name), t(dto.emergencyContactPhone ?? dto.emergency_contact_phone),
      ],
    );
    this.logger.log(`Patient created: ${firstName} ${lastName} in org ${orgId}`);
    return patient;
  }

  /** Valor listo para guardar: sin textos "null", fechas verificadas y listas sin vacíos */
  private valor(campo: string, v: any): any {
    if (campo === 'dateOfBirth') return nacimientoValido(v);
    if (['allergies', 'chronicConditions', 'currentMedications'].includes(campo)) return listaTextos(v);
    if (campo === 'gender') return GENEROS[v] || 'not_specified';
    const t = textoONulo(v);
    if (!t && (campo === 'firstName' || campo === 'lastName')) throw new BadRequestException('Completá nombre y apellido');
    return t;
  }

  async update(orgId: string, id: string, dto: Partial<CreatePatientDto>) {
    await this.findById(orgId, id);

    const fields: string[] = [];
    const values: any[] = [];
    let idx = 1;

    const mapping: Record<string, string> = {
      firstName: 'first_name', lastName: 'last_name', dni: 'dni', cuil: 'cuil',
      email: 'email', phone: 'phone', dateOfBirth: 'date_of_birth',
      gender: 'gender', bloodType: 'blood_type', address: 'address',
      city: 'city', province: 'province',
      emergencyContactName: 'emergency_contact_name',
      emergencyContactPhone: 'emergency_contact_phone',
      insuranceProvider: 'insurance_provider',
      insuranceNumber: 'insurance_number', insurancePlan: 'insurance_plan',
      primaryDoctorId: 'primary_doctor_id', allergies: 'allergies',
      chronicConditions: 'chronic_conditions',
      currentMedications: 'current_medications', notes: 'notes',
    };

    for (const [key, col] of Object.entries(mapping)) {
      if (dto[key] !== undefined) {
        fields.push(`${col} = $${idx}`);
        values.push(this.valor(key, dto[key]));
        idx++;
      }
    }

    // Coberturas adicionales (la principal va en insurance_*): [{ nombre, plan, afiliado }], hasta 4
    const extraIn = (dto as any).coberturasExtra ?? (dto as any).coberturas_extra;
    if (extraIn !== undefined) {
      const lista = (Array.isArray(extraIn) ? extraIn : []).map((c: any) => ({
        nombre: String(c?.nombre || '').trim().slice(0, 200), plan: String(c?.plan || '').trim().slice(0, 100), afiliado: String(c?.afiliado || '').trim().slice(0, 50),
      })).filter((c: any) => c.nombre).slice(0, 4);
      fields.push(`coberturas_extra = $${idx}::jsonb`);
      values.push(JSON.stringify(lista));
      idx++;
    }

    if (fields.length === 0) return this.findById(orgId, id);

    values.push(id, orgId);
    return this.db.queryOne(
      `UPDATE patients SET ${fields.join(', ')} WHERE id = $${idx} AND organization_id = $${idx + 1} RETURNING *`,
      values,
    );
  }

  async delete(orgId: string, id: string) {
    await this.findById(orgId, id);
    await this.db.query(
      `UPDATE patients SET is_active = false WHERE id = $1 AND organization_id = $2`,
      [id, orgId],
    );
    return { message: 'Paciente desactivado' };
  }

  /**
   * Obras sociales con las que el consultorio realmente trabaja.
   *
   * Sale de lo que hay cargado en los pacientes, matcheado contra
   * el padrón. Es lo que se ofrece al armar un lote — no tiene
   * sentido mostrar las 300 si el médico atiende 6.
   */
  async insurersInUse(orgId: string) {
    return this.db.queryMany(
      `SELECT DISTINCT i.id, i.name, i.short_name, i.kind, i.province,
              COUNT(p.id) AS patient_count
       FROM patients p
       JOIN insurers i ON (
         LOWER(p.insurance_provider) = LOWER(i.name)
         OR LOWER(p.insurance_provider) = LOWER(i.short_name)
         OR p.insurance_provider = ANY(i.aliases)
       )
       WHERE p.organization_id = $1
         AND p.is_active
         AND p.insurance_provider IS NOT NULL
       GROUP BY i.id
       ORDER BY COUNT(p.id) DESC, i.name`,
      [orgId],
    );
  }

  async getTimeline(orgId: string, patientId: string) {
    await this.findById(orgId, patientId);

    const [appointments, records, prescriptions] = await Promise.all([
      this.db.queryMany(
        `SELECT id, date, start_time, end_time, status, reason, 'appointment' as type
         FROM appointments WHERE patient_id = $1 AND organization_id = $2
         ORDER BY date DESC LIMIT 50`,
        [patientId, orgId],
      ),
      this.db.queryMany(
        `SELECT id, date, chief_complaint, diagnosis, diagnosis_code, 'record' as type
         FROM medical_records WHERE patient_id = $1 AND organization_id = $2
         ORDER BY date DESC LIMIT 50`,
        [patientId, orgId],
      ),
      this.db.queryMany(
        `SELECT id, issued_at as date, diagnosis, status, verification_code, 'prescription' as type
         FROM prescriptions WHERE patient_id = $1 AND organization_id = $2
         ORDER BY issued_at DESC LIMIT 50`,
        [patientId, orgId],
      ),
    ]);

    const timeline = [...appointments, ...records, ...prescriptions]
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    return timeline;
  }

  /**
   * Ficha completa del paciente: datos personales, foto, cobertura, turnos y resumen.
   * Con clinico=false (secretaría) no incluye historias clínicas ni recetas.
   */
  async getFicha(orgId: string, patientId: string, clinico: boolean, doctorId?: string, medicos: string[] | null = null) {
    const patient = await this.findById(orgId, patientId);
    const q = (sql: string, p: any[] = [patientId, orgId]) => this.db.queryMany(sql, p).catch(() => []);
    // Lo clínico nunca falla en silencio: una ficha vacía por un error parecería un paciente sin historia
    const hc = (sql: string, p: any[] = [patientId, orgId]) => this.db.queryMany(sql, p);
    const [photo, appointments, stats, cuenta, records, prescriptions, consents] = await Promise.all([
      this.db.queryOne(`SELECT data_url FROM patient_photos WHERE patient_id = $1`, [patientId]).catch(() => null),
      q(`SELECT a.id, to_char(a.date, 'YYYY-MM-DD') AS date, a.start_time, a.end_time, a.status, a.reason,
                a.cancelled_reason, a.created_by_type, d.first_name || ' ' || d.last_name AS doctor_name
         FROM appointments a
         JOIN organization_doctors od ON od.id = a.org_doctor_id
         JOIN doctors d ON d.id = od.doctor_id
         WHERE a.patient_id = $1 AND a.organization_id = $2 AND ($3::uuid[] IS NULL OR od.doctor_id = ANY($3))
         ORDER BY a.date DESC, a.start_time DESC LIMIT 100`, [patientId, orgId, medicos]),
      this.db.queryOne(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE status = 'completed')::int AS atendidos,
                COUNT(*) FILTER (WHERE status = 'no_show')::int AS ausentes,
                COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelados,
                to_char(MIN(date) FILTER (WHERE status = 'completed'), 'YYYY-MM-DD') AS primera,
                to_char(MAX(date) FILTER (WHERE status = 'completed'), 'YYYY-MM-DD') AS ultima
         FROM appointments WHERE patient_id = $1 AND organization_id = $2
          AND ($3::uuid[] IS NULL OR org_doctor_id IN (SELECT id FROM organization_doctors WHERE doctor_id = ANY($3)))`,
        [patientId, orgId, medicos],
      ).catch(() => null),
      this.db.queryOne(`SELECT email, created_at, last_login_at FROM patient_auth WHERE patient_id = $1`, [patientId]).catch(() => null),
      clinico ? hc(`SELECT id, to_char(date, 'YYYY-MM-DD') AS date, record_type, chief_complaint, diagnosis, diagnosis_code,
                          allergies, current_medications, personal_history, family_history, habits, occupation, vital_signs,
                          doctor_full_name, present_illness, physical_exam, findings, treatment_plan, instructions, follow_up, systems_review,
                          other_symptoms, secondary_diagnoses, lab_orders, imaging_orders, referrals, prevention,
                          CASE WHEN doctor_id = $3 THEN private_notes END AS private_notes,
                          version, deleted_at, annulled_reason, created_at
                   FROM medical_records WHERE patient_id = $1 AND organization_id = $2
                   ORDER BY date DESC, created_at DESC LIMIT 1000`, [patientId, orgId, doctorId || null]) : Promise.resolve([]),
      clinico ? hc(`SELECT p.id, to_char(p.issued_at, 'YYYY-MM-DD') AS date, p.issued_at, p.diagnosis, p.status, p.verification_code,
                          COALESCE(json_agg(json_build_object('name', i.medication_name, 'dosage', i.dosage, 'frequency', i.frequency)
                                   ORDER BY i.sort_order) FILTER (WHERE i.id IS NOT NULL), '[]') AS items
                   FROM prescriptions p LEFT JOIN prescription_items i ON i.prescription_id = p.id
                   WHERE p.patient_id = $1 AND p.organization_id = $2
                   GROUP BY p.id ORDER BY p.issued_at DESC LIMIT 500`) : Promise.resolve([]),
      clinico ? q(`SELECT id, consent_type, accepted, to_char(accepted_at, 'YYYY-MM-DD') AS date, revoked_at
                   FROM informed_consents WHERE patient_id = $1 AND organization_id = $2 ORDER BY created_at DESC LIMIT 20`) : Promise.resolve([]),
    ]);
    const documents = clinico ? await hc(`SELECT id, kind, title, description, to_char(COALESCE(study_date, created_at::date),'YYYY-MM-DD') AS date, mime_type, file_name,
                          size_bytes, (body_text IS NOT NULL) AS es_texto, shared_with_patient, created_at
                     FROM patient_documents WHERE patient_id = $1 AND organization_id = $2 AND deleted_at IS NULL
                     ORDER BY COALESCE(study_date, created_at::date) DESC, created_at DESC LIMIT 1000`) : [];
    const hoy = hoyAR();
    const proximos = appointments.filter((a: any) => a.date >= hoy && !['cancelled', 'no_show', 'completed'].includes(a.status)).reverse();
    // Último dato clínico cargado (lo más reciente de la historia)
    const ultima = records.find((r: any) => !r.deleted_at) || null;
    // La línea de tiempo mezcla a todos los médicos: una secretaria con médicos asignados ve solo los turnos de los suyos
    const eventos = medicos ? [] : await this.eventosHistorial(orgId, patientId, clinico);
    return {
      patient: { ...patient, photo_url: photo?.data_url || null },
      stats: stats || {},
      eventos,
      proximos,
      appointments,
      cuenta: cuenta ? { email: cuenta.email, desde: cuenta.created_at, ultimoIngreso: cuenta.last_login_at } : null,
      clinico: clinico ? {
        ultimaConsulta: ultima,
        records,
        prescriptions,
        consents,
        documents,
      } : null,
    };
  }

  /** Resumen clínico del paciente: alergias, problemas activos, medicación y antecedentes (lo edita el médico) */
  async setResumenClinico(orgId: string, patientId: string, doctorId: string, b: any) {
    await this.findById(orgId, patientId);
    const arr = (x: any) => (Array.isArray(x) ? x : String(x ?? '').split(/[,;\n]/)).map((y: any) => String(y).trim()).filter(Boolean).slice(0, 50);
    const txt = (x: any) => (x == null ? null : String(x).trim().slice(0, 5000) || null);
    return this.db.queryOne(
      `UPDATE patients SET allergies = $3, chronic_conditions = $4, current_medications = $5,
              personal_history = $6, surgical_history = $7, family_history = $8, habits = $9, blood_type = COALESCE($10::blood_type, blood_type),
              clinical_summary_updated_at = now(), clinical_summary_updated_by = $11
        WHERE id = $1 AND organization_id = $2
        RETURNING allergies, chronic_conditions, current_medications, personal_history, surgical_history, family_history, habits, blood_type, clinical_summary_updated_at`,
      [patientId, orgId, arr(b.allergies), arr(b.chronicConditions), arr(b.currentMedications),
       txt(b.personalHistory), txt(b.surgicalHistory), txt(b.familyHistory), txt(b.habits), b.bloodType || null, doctorId],
    );
  }

  /** Foto del paciente como data URL (jpeg/png/webp, hasta ~400 KB) */
  async setPhoto(orgId: string, patientId: string, dataUrl: string, userId: string) {
    await this.findById(orgId, patientId);
    if (!dataUrl) {
      await this.db.query(`DELETE FROM patient_photos WHERE patient_id = $1`, [patientId]);
      return { photo_url: null };
    }
    if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) throw new BadRequestException('Formato de imagen inválido');
    if (dataUrl.length > 550_000) throw new BadRequestException('La imagen es muy grande');
    await this.db.query(
      `INSERT INTO patient_photos (patient_id, data_url, uploaded_by, updated_at) VALUES ($1, $2, $3, NOW())
       ON CONFLICT (patient_id) DO UPDATE SET data_url = EXCLUDED.data_url, uploaded_by = EXCLUDED.uploaded_by, updated_at = NOW()`,
      [patientId, dataUrl, userId],
    );
    return { photo_url: dataUrl };
  }

  /**
   * Historial completo del paciente: todo lo que pasó, con fecha y hora (además de consultas, recetas y estudios).
   * Turnos (reservado, confirmado, recordatorio, llegada), WhatsApp (resumen, seguimiento, aviso de control),
   * cobros y señas, consentimientos, lista de espera y odontología. La secretaría no ve lo clínico.
   * Cada evento: { t, cat, at, titulo, detalle, autor, anulado }.
   */
  private async eventosHistorial(orgId: string, patientId: string, clinico: boolean) {
    const q = (sql: string) => this.db.queryMany<any>(sql, [patientId, orgId]).catch(() => [] as any[]);
    const [turnos, cobros, pagos, consentimientos, seguimientos, espera, prestaciones, odontogramas, docsAnulados] = await Promise.all([
      q(`SELECT a.id, to_char(a.date,'YYYY-MM-DD') AS date, to_char(a.start_time,'HH24:MI') AS hora, a.created_at, a.created_by_type,
                a.paciente_confirmo_at, a.confirmado_por, a.whatsapp_reminder_sent_at, a.checked_in_at, a.email_recordatorio_at,
                d.first_name || ' ' || d.last_name AS medico
           FROM appointments a JOIN organization_doctors od ON od.id = a.org_doctor_id JOIN doctors d ON d.id = od.doctor_id
          WHERE a.patient_id = $1 AND a.organization_id = $2 ORDER BY a.date DESC LIMIT 200`),
      q(`SELECT id, numero, fecha, created_at, prestacion, importe, medio_pago, obra_social, factura_numero, anulado_at
           FROM cobros_consulta WHERE patient_id = $1 AND organization_id = $2 ORDER BY created_at DESC LIMIT 100`),
      q(`SELECT id, amount, method, payment_type, confirmed_at, created_at FROM payments
          WHERE patient_id = $1 AND organization_id = $2 ORDER BY created_at DESC LIMIT 100`),
      clinico ? q(`SELECT id, consent_type, accepted, accepted_at, created_at, revoked_at, revoked_reason
           FROM informed_consents WHERE patient_id = $1 AND organization_id = $2 ORDER BY created_at DESC LIMIT 50`) : Promise.resolve([]),
      q(`SELECT id, resumen_enviado_at, visto_at, seguimiento_enviado_at, seguimiento_respuesta, seguimiento_respondido_at, control_avisado_at, control_reservado_at
           FROM consulta_seguimientos WHERE patient_id = $1 AND organization_id = $2 ORDER BY created_at DESC LIMIT 100`),
      q(`SELECT id, created_at, notified_at, status, desired_date FROM waitlist WHERE patient_id = $1 AND organization_id = $2 ORDER BY created_at DESC LIMIT 50`),
      clinico ? q(`SELECT id, pieza, caras, prestacion, estado, realizada_at, created_at FROM prestaciones_odonto
           WHERE patient_id = $1 AND organization_id = $2 ORDER BY created_at DESC LIMIT 200`) : Promise.resolve([]),
      clinico ? q(`SELECT id, created_at FROM odontograma_historial WHERE patient_id = $1 AND organization_id = $2 ORDER BY created_at DESC LIMIT 100`) : Promise.resolve([]),
      clinico ? q(`SELECT id, title, kind, created_at, deleted_at, deleted_reason FROM patient_documents
           WHERE patient_id = $1 AND organization_id = $2 AND deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 50`) : Promise.resolve([]),
    ]);
    const ev: any[] = [];
    const add = (t: string, cat: string, at: any, titulo: string, detalle = '', extra: any = {}) => {
      if (at) ev.push({ t, cat, at: new Date(at).toISOString(), titulo, detalle, ...extra });
    };
    const ddmm = (d: string) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '');
    const pesos = (n: any) => '$ ' + Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: 2 });
    for (const a of turnos) {
      const cuando = `el ${ddmm(a.date)}${a.hora ? ' a las ' + a.hora : ''}`;
      add('reserva', 'turno', a.created_at, 'Turno reservado',
        `${['patient', 'online', 'booking'].includes(a.created_by_type) ? 'Reservó online' : 'Lo cargó el consultorio'} para ${cuando}`, { autor: a.medico });
      add('recordatorio', 'whatsapp', a.whatsapp_reminder_sent_at, 'Recordatorio enviado por WhatsApp', `Turno ${cuando}`);
      add('recordatorio', 'whatsapp', a.email_recordatorio_at, 'Recordatorio enviado por email', `Turno ${cuando}`);
      add('confirmo', 'whatsapp', a.paciente_confirmo_at, 'El paciente confirmó el turno',
        `Turno ${cuando}${a.confirmado_por ? ' · por ' + String(a.confirmado_por).replace('whatsapp', 'WhatsApp') : ''}`);
      add('llego', 'turno', a.checked_in_at, 'Llegó a la sala de espera', `Turno ${cuando}`);
    }
    for (const c of cobros) {
      const det = [c.prestacion, c.obra_social, c.medio_pago, c.factura_numero ? 'Factura ' + c.factura_numero : ''].filter(Boolean).join(' · ');
      add('cobro', 'pago', c.created_at, `Cobro ${pesos(c.importe)}${c.numero ? ' · N° ' + c.numero : ''}`, det, { anulado: !!c.anulado_at });
    }
    for (const p of pagos) {
      const sena = /deposit|sena|seña/i.test(String(p.payment_type || ''));
      add('pago', 'pago', p.confirmed_at || p.created_at, `${sena ? 'Seña' : 'Pago'} ${pesos(p.amount)}${p.confirmed_at ? '' : ' (sin confirmar)'}`, p.method || '');
    }
    for (const c of consentimientos) {
      add('consentimiento', 'documento', c.accepted_at || c.created_at, `Consentimiento ${c.accepted ? 'firmado' : 'pendiente'}`, c.consent_type || '');
      add('consentimiento', 'documento', c.revoked_at, 'Consentimiento revocado', [c.consent_type, c.revoked_reason].filter(Boolean).join(' · '));
    }
    for (const s of seguimientos) {
      add('resumen', 'whatsapp', s.resumen_enviado_at, 'Resumen de la consulta enviado por WhatsApp');
      add('resumen', 'whatsapp', s.visto_at, 'El paciente abrió el resumen de la consulta');
      add('seguimiento', 'whatsapp', s.seguimiento_enviado_at, 'Mensaje de seguimiento enviado');
      add('seguimiento', 'whatsapp', s.seguimiento_respondido_at, 'Respondió el seguimiento', s.seguimiento_respuesta || '');
      add('control', 'whatsapp', s.control_avisado_at, 'Aviso de control enviado');
      add('control', 'turno', s.control_reservado_at, 'Reservó el turno de control');
    }
    for (const w of espera) {
      add('espera', 'turno', w.created_at, 'Se anotó en la lista de espera', w.desired_date ? 'Para el ' + ddmm(diaAR(w.desired_date) || '') : '');
      add('espera', 'whatsapp', w.notified_at, 'Avisado: se liberó un turno');
    }
    for (const x of prestaciones) {
      const pz = [x.pieza ? 'Pieza ' + x.pieza : '', x.caras || ''].filter(Boolean).join(' ');
      add('prestacion', 'clinico', x.created_at, 'Prestación planificada', [x.prestacion, pz].filter(Boolean).join(' · '));
      add('prestacion', 'clinico', x.realizada_at, 'Prestación realizada', [x.prestacion, pz].filter(Boolean).join(' · '));
    }
    for (const o of odontogramas) add('odontograma', 'clinico', o.created_at, 'Odontograma actualizado');
    for (const d of docsAnulados) add('documento_anulado', 'documento', d.deleted_at, `Documento anulado: ${d.title || ''}`, d.deleted_reason || '', { anulado: true });
    return ev.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 600);
  }

}
