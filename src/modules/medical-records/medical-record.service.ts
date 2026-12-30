import { Injectable, ForbiddenException, NotFoundException, Logger } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';

export interface CreateMedicalRecordDto {
  patientId: string;
  appointmentId?: string;
  recordType?: string;
  chiefComplaint: string;
  presentIllness?: string;
  personalHistory?: string;
  familyHistory?: string;
  currentMedications?: string;
  allergies?: string;
  habits?: string;
  systemsReview?: string;
  otherSymptoms?: string;
  vitalSigns?: {
    bloodPressure?: string;
    heartRate?: number;
    temperature?: number;
    respiratoryRate?: number;
    spO2?: number;
    weight?: number;
    height?: number;
    waistCircumference?: number;
    shoulderWidth?: number;
  };
  physicalExam?: string;
  findings?: string;
  diagnosis: string;
  diagnosisCode?: string;
  secondaryDiagnoses?: { diagnosis: string; code?: string }[];
  treatmentPlan?: string;
  instructions?: string;
  labOrders?: string[];
  imagingOrders?: string[];
  referrals?: string[];
  followUp?: string;
  prevention?: string;
  occupation?: string;
  privateNotes?: string;
  /** Consulta que quedó a medio escribir y ahora se completa */
  borradorId?: string;
}

@Injectable()
export class MedicalRecordService {
  private readonly logger = new Logger(MedicalRecordService.name);

  constructor(private db: DatabaseService) {}

  async findByPatient(orgId: string, patientId: string) {
    return this.db.queryMany(
      `SELECT mr.*, d.first_name || ' ' || d.last_name AS doctor_name
       FROM medical_records mr
       JOIN doctors d ON d.id = mr.doctor_id
       WHERE mr.patient_id = $1 AND mr.organization_id = $2 AND mr.deleted_at IS NULL
       ORDER BY mr.date DESC`,
      [patientId, orgId],
    );
  }

  /**
   * Consulta filtrada de HC con rango de fechas, tipo de registro y búsqueda de texto.
   */
  async findByPatientFiltered(
    orgId: string,
    patientId: string,
    filters: {
      dateFrom?: string;
      dateTo?: string;
      recordType?: string;
      search?: string;
      limit?: number;
      offset?: number;
    },
  ) {
    const conditions = [
      'mr.patient_id = $1',
      'mr.organization_id = $2',
      'mr.deleted_at IS NULL',
    ];
    const params: any[] = [patientId, orgId];
    let idx = 3;

    if (filters.dateFrom) {
      conditions.push(`mr.date >= $${idx}`);
      params.push(filters.dateFrom);
      idx++;
    }
    if (filters.dateTo) {
      conditions.push(`mr.date <= $${idx}::date + interval '1 day'`);
      params.push(filters.dateTo);
      idx++;
    }
    if (filters.recordType) {
      conditions.push(`mr.record_type = $${idx}`);
      params.push(filters.recordType);
      idx++;
    }
    if (filters.search) {
      conditions.push(`(
        mr.chief_complaint ILIKE $${idx} OR
        mr.diagnosis ILIKE $${idx} OR
        mr.present_illness ILIKE $${idx} OR
        mr.treatment_plan ILIKE $${idx} OR
        mr.findings ILIKE $${idx}
      )`);
      params.push(`%${filters.search}%`);
      idx++;
    }

    const limit = Math.min(filters.limit || 50, 200);
    const offset = filters.offset || 0;

    const where = conditions.join(' AND ');

    const [records, countResult] = await Promise.all([
      this.db.queryMany(
        `SELECT mr.*, d.first_name || ' ' || d.last_name AS doctor_name,
                d.medical_license AS doctor_license, d.specialty AS doctor_specialty
         FROM medical_records mr
         JOIN doctors d ON d.id = mr.doctor_id
         WHERE ${where}
         ORDER BY mr.date DESC
         LIMIT ${limit} OFFSET ${offset}`,
        params,
      ),
      this.db.queryOne(
        `SELECT COUNT(*) AS total FROM medical_records mr WHERE ${where}`,
        params,
      ),
    ]);

    return {
      records,
      total: parseInt(countResult?.total || '0', 10),
      limit,
      offset,
    };
  }

  /**
   * Resumen cronológico de la HC: timeline con tipos de consulta y diagnósticos principales.
   */
  async getPatientTimeline(orgId: string, patientId: string) {
    return this.db.queryMany(
      `SELECT mr.id, mr.date, mr.created_at, mr.updated_at,
              mr.record_type, mr.chief_complaint, mr.diagnosis, mr.diagnosis_code,
              mr.doctor_full_name, mr.doctor_license, mr.doctor_specialty
       FROM medical_records mr
       WHERE mr.patient_id = $1 AND mr.organization_id = $2 AND mr.deleted_at IS NULL
       ORDER BY mr.date ASC`,
      [patientId, orgId],
    );
  }

  /**
   * Valores más usados por el médico en campos cortos. No incluye texto libre (enfermedad actual, indicaciones, notas):
   * podría traer datos de un paciente a la historia de otro. El motivo tiene que repetirse en al menos 2 pacientes.
   */
  async sugerencias(doctorId: string) {
    // Sus últimas 1.000 consultas alcanzan para saber qué usa más
    const base = `FROM (SELECT * FROM medical_records WHERE doctor_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1000) mr WHERE true`;
    const lista = (col: string) => this.db.queryMany<{ v: string }>(
      `SELECT min(trim(x)) AS v FROM (SELECT unnest(${col}) AS x ${base}) t WHERE length(trim(x)) BETWEEN 2 AND 60
        GROUP BY lower(trim(x)) ORDER BY count(*) DESC, 1 LIMIT 12`, [doctorId]);
    const [motivos, diagnosticos, lab, img, der] = await Promise.all([
      this.db.queryMany<{ v: string }>(
        `SELECT min(trim(chief_complaint)) AS v ${base} AND length(trim(chief_complaint)) BETWEEN 2 AND 60
          GROUP BY lower(trim(chief_complaint)) HAVING count(DISTINCT patient_id) > 1 ORDER BY count(*) DESC, 1 LIMIT 12`, [doctorId]),
      this.db.queryMany<{ v: string; c: string }>(
        `SELECT min(trim(diagnosis)) AS v, COALESCE(diagnosis_code, '') AS c ${base} AND length(trim(diagnosis)) BETWEEN 2 AND 60
          GROUP BY lower(trim(diagnosis)), 2 HAVING count(DISTINCT patient_id) > 1 OR COALESCE(diagnosis_code, '') <> '' ORDER BY count(*) DESC, 1 LIMIT 12`, [doctorId]),
      lista('lab_orders'), lista('imaging_orders'), lista('referrals'),
    ]);
    const v = (r: { v: string }[]) => r.map((x) => x.v);
    return { chiefComplaint: v(motivos), diagnosis: diagnosticos.map((x) => [x.v, x.c]), labOrders: v(lab), imagingOrders: v(img), referrals: v(der) };
  }

  async findPatientBasic(orgId: string, patientId: string) {
    return this.db.queryOne(
      `SELECT first_name, last_name, dni, insurance_provider, insurance_number, insurance_plan
       FROM patients WHERE id = $1 AND organization_id = $2`,
      [patientId, orgId],
    );
  }

  async findById(orgId: string, id: string) {
    const record = await this.db.queryOne(
      `SELECT mr.*, d.first_name || ' ' || d.last_name AS doctor_name,
              p.first_name || ' ' || p.last_name AS patient_name
       FROM medical_records mr
       JOIN doctors d ON d.id = mr.doctor_id
       JOIN patients p ON p.id = mr.patient_id
       WHERE mr.id = $1 AND mr.organization_id = $2 AND mr.deleted_at IS NULL`,
      [id, orgId],
    );
    if (!record) throw new NotFoundException('Registro no encontrado');
    return record;
  }

  /** ¿Es exactamente la misma consulta? Se comparan todos los campos: si cambió algo, es otra y se guarda */
  private mismaConsulta(r: any, dto: any): boolean {
    const n = (v: any): any => (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length) ? null
      : Array.isArray(v) ? v.map(n)
      : typeof v === 'object' ? (Object.keys(v).length ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, n(v[k])])) : null) : v);
    const campos = ['appointmentId', 'chiefComplaint', 'presentIllness', 'personalHistory', 'familyHistory', 'currentMedications', 'allergies',
      'habits', 'systemsReview', 'otherSymptoms', 'vitalSigns', 'physicalExam', 'findings', 'diagnosis', 'diagnosisCode', 'secondaryDiagnoses',
      'treatmentPlan', 'instructions', 'labOrders', 'imagingOrders', 'referrals', 'followUp', 'prevention', 'occupation', 'privateNotes'];
    return (r.record_type || 'consulta') === (dto.recordType || 'consulta')
      && campos.every((c) => JSON.stringify(n(r[c.replace(/[A-Z]/g, (l) => '_' + l.toLowerCase())])) === JSON.stringify(n(dto[c])));
  }

  async create(orgId: string, doctorId: string, dto: CreateMedicalRecordDto) {
    const pac = await this.db.queryOne(`SELECT id FROM patients WHERE id = $1 AND organization_id = $2`, [dto.patientId, orgId]);
    if (!pac) throw new NotFoundException('Paciente no encontrado');
    if (dto.appointmentId) {
      const turno = await this.db.queryOne(`SELECT id FROM appointments WHERE id = $1 AND organization_id = $2 AND patient_id = $3`, [dto.appointmentId, orgId, dto.patientId]);
      if (!turno) throw new NotFoundException('Ese turno no es de este paciente');
    }
    // Fetch doctor's professional data for firma electrónica (Ley 26.529)
    const doctor = await this.db.queryOne(
      `SELECT first_name, last_name, medical_license, medical_license_province, specialty
       FROM doctors WHERE id = $1`,
      [doctorId],
    );

    const doctorFullName = doctor ? `${doctor.first_name} ${doctor.last_name}` : null;

    // La consulta y el turno atendido se guardan juntos (o ninguno). Un doble toque, o reintentar porque se cortó
    // la conexión, no deja la misma consulta dos veces: se devuelve la que ya se guardó.
    const { record, repetida } = await this.db.transaction(async (tx) => {
    await tx.query(`SELECT pg_advisory_xact_lock(hashtext('consulta'), hashtext($1 || ':' || $2))`, [doctorId, dto.patientId]);
    const recientes = (await tx.query(
      `SELECT * FROM medical_records WHERE patient_id = $1 AND doctor_id = $2 AND organization_id = $3 AND deleted_at IS NULL
          AND created_at > now() - interval '2 minutes' ORDER BY created_at DESC LIMIT 5`, [dto.patientId, doctorId, orgId])).rows;
    const previa = recientes.find((r: any) => this.mismaConsulta(r, dto));
    // Si venía de una consulta a medio escribir: queda con la fecha en que se atendió (cuándo se registró va aparte) y se cierra junto con el guardado
    const b = dto.borradorId ? (await tx.query(
      `SELECT patient_id, created_at, cerrado_at, record_id FROM historia_borradores WHERE id = $1 AND doctor_id = $2 AND organization_id = $3 FOR UPDATE`,
      [dto.borradorId, doctorId, orgId])).rows[0] : null;
    if (b && b.patient_id !== dto.patientId) throw new NotFoundException('Esa consulta a completar es de otro paciente');
    const cerrar = (recordId: string) => b && !b.cerrado_at && tx.query(
      `UPDATE historia_borradores SET cerrado_at = now(), updated_at = now(), datos_cifrados = NULL, record_id = $2 WHERE id = $1`, [dto.borradorId, recordId]);
    if (b?.record_id) {
      const ya = (await tx.query(`SELECT * FROM medical_records WHERE id = $1 AND deleted_at IS NULL`, [b.record_id])).rows[0];
      if (ya && this.mismaConsulta(ya, dto)) return { record: ya, repetida: true };
    }
    if (previa) { await cerrar(previa.id); return { record: previa, repetida: true }; }
    const record = (await tx.query(
      `INSERT INTO medical_records (
        patient_id, doctor_id, organization_id, appointment_id,
        record_type, chief_complaint, present_illness,
        personal_history, family_history, current_medications,
        allergies, habits, systems_review, other_symptoms,
        vital_signs, physical_exam, findings,
        diagnosis, diagnosis_code, secondary_diagnoses,
        treatment_plan, instructions, lab_orders, imaging_orders,
        referrals, follow_up, prevention, occupation, private_notes,
        doctor_license, doctor_license_province, doctor_specialty, doctor_full_name, date
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,COALESCE($34::timestamptz, now()))
      RETURNING *`,
      [
        dto.patientId, doctorId, orgId, dto.appointmentId,
        dto.recordType || 'consulta', dto.chiefComplaint, dto.presentIllness,
        dto.personalHistory, dto.familyHistory, dto.currentMedications,
        dto.allergies, dto.habits, dto.systemsReview, dto.otherSymptoms,
        JSON.stringify(dto.vitalSigns || {}), dto.physicalExam, dto.findings,
        dto.diagnosis, dto.diagnosisCode,
        JSON.stringify(dto.secondaryDiagnoses || []),
        dto.treatmentPlan, dto.instructions, dto.labOrders || [], dto.imagingOrders || [],
        dto.referrals || [], dto.followUp, dto.prevention, dto.occupation, dto.privateNotes,
        doctor?.medical_license || null,
        doctor?.medical_license_province || null,
        doctor?.specialty || null,
        doctorFullName,
        b && !b.cerrado_at ? b.created_at : null,
      ],
    )).rows[0];
    await cerrar(record.id);

    if (dto.appointmentId) {
      await tx.query(
        `UPDATE appointments SET status = 'completed' WHERE id = $1 AND organization_id = $2`,
        [dto.appointmentId, orgId],
      );
    }

    return { record, repetida: false };
    });

    this.logger.log(repetida ? 'Consulta repetida: se devolvió la ya guardada' : `Medical record created for patient ${dto.patientId}`);
    return record;
  }

  async update(orgId: string, id: string, dto: Partial<CreateMedicalRecordDto> & { changeReason?: string }, doctorId?: string) {
    const actual: any = await this.findById(orgId, id);
    // Solo quien la escribió puede modificarla; cada cambio queda versionado (trigger trg_hc_versionar)
    if (doctorId && actual?.doctor_id && actual.doctor_id !== doctorId) {
      throw new ForbiddenException('Solo el profesional que hizo la consulta puede modificarla. Podés agregar una nueva consulta.');
    }

    const fields: string[] = [];
    const values: any[] = [];
    let idx = 1;

    const mapping: Record<string, string> = {
      recordType: 'record_type', chiefComplaint: 'chief_complaint',
      presentIllness: 'present_illness', personalHistory: 'personal_history',
      familyHistory: 'family_history', currentMedications: 'current_medications',
      allergies: 'allergies', habits: 'habits',
      systemsReview: 'systems_review', otherSymptoms: 'other_symptoms',
      physicalExam: 'physical_exam', findings: 'findings',
      diagnosis: 'diagnosis', diagnosisCode: 'diagnosis_code',
      treatmentPlan: 'treatment_plan', instructions: 'instructions',
      labOrders: 'lab_orders', imagingOrders: 'imaging_orders',
      referrals: 'referrals', followUp: 'follow_up',
      prevention: 'prevention', occupation: 'occupation',
      privateNotes: 'private_notes',
    };

    for (const [key, col] of Object.entries(mapping)) {
      if (dto[key] !== undefined) {
        fields.push(`${col} = $${idx}`);
        values.push(dto[key]);
        idx++;
      }
    }

    if (dto.vitalSigns !== undefined) {
      fields.push(`vital_signs = $${idx}`);
      values.push(JSON.stringify(dto.vitalSigns));
      idx++;
    }

    if (dto.secondaryDiagnoses !== undefined) {
      fields.push(`secondary_diagnoses = $${idx}`);
      values.push(JSON.stringify(dto.secondaryDiagnoses));
      idx++;
    }

    if (fields.length === 0) return this.findById(orgId, id);

    fields.push(`updated_by = $${idx}`); values.push(doctorId || null); idx++;
    fields.push(`change_reason = $${idx}`); values.push(dto.changeReason || null); idx++;
    values.push(id, orgId);
    return this.db.queryOne(
      `UPDATE medical_records SET ${fields.join(', ')} WHERE id = $${idx} AND organization_id = $${idx + 1} RETURNING *`,
      values,
    );
  }

  /**
   * Soft-delete: marca el registro como eliminado sin borrarlo físicamente.
   * Ley 26.529 — inalterabilidad: los registros clínicos nunca se borran.
   */
  async softDelete(orgId: string, id: string, doctorId: string, reason?: string) {
    const actual: any = await this.findById(orgId, id);
    if (actual?.doctor_id && actual.doctor_id !== doctorId) throw new ForbiddenException('Solo el profesional que hizo la consulta puede anularla');
    // Anulación con motivo: el registro y sus versiones se conservan (Ley 26.529)
    return this.db.queryOne(
      `UPDATE medical_records SET deleted_at = NOW(), annulled_reason = $3, updated_by = $4, change_reason = 'Anulada: ' || $3
       WHERE id = $1 AND organization_id = $2 RETURNING *`,
      [id, orgId, (reason || 'Sin motivo indicado').slice(0, 500), doctorId],
    );
  }

  /** Versiones anteriores de una consulta (Ley 26.529) */
  async versions(orgId: string, id: string) {
    await this.findById(orgId, id);
    return this.db.queryMany(
      `SELECT v.version, v.changed_at, v.change_reason, d.first_name || ' ' || d.last_name AS changed_by_name, v.data
       FROM medical_record_versions v LEFT JOIN doctors d ON d.id = v.changed_by
       WHERE v.record_id = $1 ORDER BY v.version DESC`,
      [id],
    );
  }
}
