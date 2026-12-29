import { fechaAR, fechaHoraAR, hoyAR } from '../../common/fecha';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const PDFDocument = require('pdfkit');

// ═══════════════════════════════════════════════════════════
// Historia Clínica — PDF completo de un paciente
// Ley 26.529: inalterabilidad, trazabilidad, confidencialidad
// Trazabilidad completa: fecha, hora, profesional, matrícula
// ═══════════════════════════════════════════════════════════

// Brand palette
const TINTA = '#16233A';
const LAVANDA = '#1E3A5F';
const CREMA = '#F5F7FB';
const ARENA = '#E3E8F1';
const TEXT_SOFT = '#4E5A6E';
const TEXT_MUTED = '#7A8599';

interface VitalSigns {
  bloodPressure?: string;
  heartRate?: number;
  temperature?: number;
  respiratoryRate?: number;
  spO2?: number;
  weight?: number;
  height?: number;
  waistCircumference?: number;
  shoulderWidth?: number;
}

const ESTADO_TURNO: Record<string, string> = {
  pending: 'Pendiente', pending_approval: 'A confirmar', pending_payment: 'Falta el pago', confirmed: 'Confirmado',
  checked_in: 'En espera', in_progress: 'En consulta', completed: 'Atendido', cancelled: 'Cancelado', no_show: 'Ausente',
};

@Injectable()
export class MedicalRecordPdfService {
  private readonly logger = new Logger(MedicalRecordPdfService.name);

  constructor(private db: DatabaseService) {}

  /**
   * Genera un PDF con la Historia Clínica completa del paciente:
   * datos demográficos, antecedentes, y todos los registros médicos
   * con trazabilidad completa (fecha, hora, profesional, matrícula).
   */
  async generatePatientHistoryPdf(
    orgId: string,
    doctorId: string,
    patientId: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    // 1) Cargar datos del paciente
    const patient = await this.db.queryOne(
      `SELECT p.*, o.name AS org_name, o.address AS org_address,
              o.city AS org_city, o.province AS org_province,
              o.phone AS org_phone, o.cuit AS org_cuit
       FROM patients p
       JOIN organizations o ON o.id = p.organization_id
       WHERE p.id = $1 AND p.organization_id = $2`,
      [patientId, orgId],
    );
    if (!patient) throw new NotFoundException('Paciente no encontrado');

    // 2) Cargar datos del médico (quien genera el PDF)
    const doctor = await this.db.queryOne(
      `SELECT first_name, last_name, medical_license, medical_license_province,
              specialty, signature_image, email
       FROM doctors WHERE id = $1`,
      [doctorId],
    );

    // 3) Cargar todos los registros médicos (orden cronológico para trazabilidad)
    const records = await this.db.queryMany(
      `SELECT mr.*, d.first_name || ' ' || d.last_name AS doctor_name,
              d.medical_license AS doctor_license, d.specialty AS doctor_specialty,
              mr.doctor_full_name AS record_doctor_name,
              mr.doctor_license AS record_doctor_license,
              mr.doctor_license_province AS record_license_province,
              mr.doctor_specialty AS record_specialty
       FROM medical_records mr
       JOIN doctors d ON d.id = mr.doctor_id
       WHERE mr.patient_id = $1 AND mr.organization_id = $2 AND mr.deleted_at IS NULL
       ORDER BY mr.date ASC`,
      [patientId, orgId],
    );

    // 4) Cargar recetas
    const prescriptions = await this.db.queryMany(
      `SELECT rx.*, d.first_name || ' ' || d.last_name AS doctor_name,
              d.medical_license AS doctor_license
       FROM prescriptions rx
       JOIN doctors d ON d.id = rx.doctor_id
       WHERE rx.patient_id = $1 AND rx.organization_id = $2
       ORDER BY rx.issued_at ASC`,
      [patientId, orgId],
    );

    // 5) Cargar turnos
    const appointments = await this.db.queryMany(
      `SELECT a.*, d.first_name || ' ' || d.last_name AS doctor_name
       FROM appointments a
       JOIN organization_doctors od ON od.id = a.org_doctor_id
       JOIN doctors d ON d.id = od.doctor_id
       WHERE a.patient_id = $1 AND a.organization_id = $2
       ORDER BY a.date ASC, a.start_time ASC`,
      [patientId, orgId],
    );

    // 6) Cargar historial de auditoría de accesos a esta HC
    const auditAccess = await this.db.queryMany(
      `SELECT al.action, al.created_at, al.user_type,
              COALESCE(d.first_name || ' ' || d.last_name, 'Sistema') AS user_name
       FROM access_logs al
       LEFT JOIN doctors d ON d.id = al.user_id
       WHERE al.resource_id = $1
         AND al.resource_type = 'medical_records'
         AND al.action IN ('VIEW_PATIENT_RECORDS', 'EXPORT_PATIENT_HC_PDF', 'EMAIL_PATIENT_HC_PDF', 'VIEW_RECORD')
       ORDER BY al.created_at DESC
       LIMIT 30`,
      [patientId],
    );

    const patientName = `${patient.first_name} ${patient.last_name}`;
    const filename = `HC_${patientName.replace(/\s+/g, '_')}_${hoyAR()}.pdf`;

    const buffer = await this.buildPdf(patient, doctor, records, prescriptions, appointments, auditAccess);

    return { buffer, filename };
  }

  // ─── PDF Builder ─────────────────────────────────────────

  private buildPdf(
    patient: any,
    doctor: any,
    records: any[],
    prescriptions: any[],
    appointments: any[],
    auditAccess: any[],
  ): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({
        size: 'A4',
        margins: { top: 50, bottom: 60, left: 50, right: 50 },
        bufferPages: true,
        info: {
          Title: `Historia Clínica - ${patient.first_name} ${patient.last_name}`,
          Author: doctor ? `Dr. ${doctor.first_name} ${doctor.last_name}` : 'TusRecetasMed',
          Subject: 'Historia Clínica Digital — Trazabilidad completa',
          Creator: 'TusRecetasMed',
          Keywords: 'historia clínica, Ley 26.529, trazabilidad',
        },
      });

      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const W = doc.page.width - doc.page.margins.left - doc.page.margins.right;
      const LEFT = doc.page.margins.left;

      const patientName = `${patient.first_name} ${patient.last_name}`;

      // ═══ PAGE 1: Cover + Patient Data ═══════════════════════

      this.renderHeader(doc, LEFT, W, patient);
      this.renderPatientData(doc, LEFT, W, patient);
      this.renderPatientBackground(doc, LEFT, W, records);

      // ═══ RESUMEN CRONOLÓGICO (TIMELINE) ═════════════════════

      if (records.length > 0) {
        this.checkPage(doc, 100);
        this.sectionTitle(doc, LEFT, W, 'RESUMEN CRONOLÓGICO', `${records.length} consulta(s)`);
        this.renderTimeline(doc, LEFT, W, records);
      }

      // ═══ REGISTROS MÉDICOS COMPLETOS ════════════════════════

      if (records.length > 0) {
        this.checkPage(doc, 100);
        const dateRange = this.getDateRange(records);
        this.sectionTitle(doc, LEFT, W, 'REGISTROS MÉDICOS — DETALLE COMPLETO', dateRange);

        for (let i = 0; i < records.length; i++) {
          this.checkPage(doc, 120);
          this.renderRecord(doc, LEFT, W, records[i], i + 1, records.length);
        }
      }

      // ═══ RECETAS ════════════════════════════════════════════

      if (prescriptions.length > 0) {
        this.checkPage(doc, 80);
        this.sectionTitle(doc, LEFT, W, 'RECETAS EMITIDAS', `${prescriptions.length} receta(s)`);

        for (const rx of prescriptions) {
          this.checkPage(doc, 60);
          this.renderPrescription(doc, LEFT, W, rx);
        }
      }

      // ═══ TURNOS ═════════════════════════════════════════════

      if (appointments.length > 0) {
        this.checkPage(doc, 80);
        this.sectionTitle(doc, LEFT, W, 'HISTORIAL DE TURNOS', `${appointments.length} turno(s)`);

        this.renderAppointmentsTable(doc, LEFT, W, appointments);
      }

      // ═══ REGISTRO DE ACCESOS (TRAZABILIDAD) ════════════════

      if (auditAccess.length > 0) {
        this.checkPage(doc, 80);
        this.sectionTitle(doc, LEFT, W, 'REGISTRO DE ACCESOS', 'Trazabilidad Ley 26.529');
        this.renderAuditLog(doc, LEFT, W, auditAccess);
      }

      // ═══ FIRMA Y CIERRE ════════════════════════════════════

      this.checkPage(doc, 150);
      this.renderSignature(doc, LEFT, W, doctor);

      // ═══ FOOTER en todas las páginas ═══════════════════════

      const totalPages = doc.bufferedPageRange().count;
      for (let i = 0; i < totalPages; i++) {
        doc.switchToPage(i);
        this.renderFooter(doc, LEFT, W, patientName, i + 1, totalPages);
      }

      doc.end();
    });
  }

  // ─── Header ──────────────────────────────────────────────

  private renderHeader(doc: any, LEFT: number, W: number, patient: any) {
    let y = doc.page.margins.top;

    // Top accent bar
    doc.rect(LEFT, y, W, 5).fill(TINTA);
    y += 5;
    doc.rect(LEFT, y, W * 0.4, 2).fill(LAVANDA);
    y += 14;

    // Marca TusRecetasMed
    doc.fontSize(22).font('Helvetica-Bold').fillColor(TINTA)
      .text('TusRecetasMed', LEFT, y);
    doc.fontSize(9).font('Helvetica').fillColor(LAVANDA)
      .text('HISTORIA CLÍNICA DIGITAL', LEFT, y + 25);

    // Organization info (right): cada línea va debajo de la anterior, aunque una ocupe dos renglones
    let yOrg = y;
    if (patient.org_name) {
      const derecha = { width: W / 2, align: 'right' };
      doc.fontSize(10).font('Helvetica-Bold').fillColor(TINTA).text(patient.org_name, LEFT + W / 2, y, derecha);
      const lineas = [
        [patient.org_address, patient.org_city, patient.org_province].filter(Boolean).join(', '),
        patient.org_phone ? `Tel: ${patient.org_phone}` : '',
        patient.org_cuit ? `CUIT: ${patient.org_cuit}` : '',
      ].filter(Boolean);
      doc.fontSize(7.5).font('Helvetica').fillColor(TEXT_SOFT);
      for (const l of lineas) doc.text(l, LEFT + W / 2, doc.y + 1.5, derecha);
      yOrg = doc.y;
    }

    y = Math.max(y + 46, yOrg + 8);

    // Separator
    doc.moveTo(LEFT, y).lineTo(LEFT + W, y).lineWidth(1).strokeColor(ARENA).stroke();
    y += 8;

    // Date
    doc.fontSize(8).font('Helvetica').fillColor(TEXT_MUTED)
      .text(`Generada el ${this.fmtDateTime(new Date())}`, LEFT, y, { width: W, align: 'right' });
    y += 18;

    doc.y = y;
  }

  // ─── Patient Data ────────────────────────────────────────

  private renderPatientData(doc: any, LEFT: number, W: number, patient: any) {
    let y = doc.y;

    // Title
    doc.fontSize(13).font('Helvetica-Bold').fillColor(TINTA)
      .text('DATOS DEL PACIENTE', LEFT, y);
    y += 20;

    // Card background
    const cardH = 112;
    doc.roundedRect(LEFT, y, W, cardH, 6).fill(CREMA);
    y += 10;

    const col1 = LEFT + 12;
    const col2 = LEFT + W / 2 + 10;
    const colW = W / 2 - 22;

    // Row 1
    this.labelValue(doc, col1, y, colW, 'Nombre completo', `${patient.first_name} ${patient.last_name}`);
    this.labelValue(doc, col2, y, colW, 'DNI', patient.dni || '—');
    y += 27;

    // Row 2
    const gender = patient.gender === 'female' ? 'Femenino' : patient.gender === 'male' ? 'Masculino' : patient.gender === 'other' ? 'Otro' : '—';
    this.labelValue(doc, col1, y, colW, 'Sexo', gender);
    this.labelValue(doc, col2, y, colW, 'Fecha de nacimiento', patient.date_of_birth ? this.fmtDate(patient.date_of_birth) : '—');
    y += 27;

    // Row 3
    this.labelValue(doc, col1, y, colW, 'Teléfono', patient.phone || '—');
    this.labelValue(doc, col2, y, colW, 'Email', patient.email || '—');
    y += 27;

    // Row 4 — Insurance
    if (patient.insurance_provider) {
      doc.roundedRect(LEFT, y, W, 34, 6).fill('#E3EDFA');
      y += 7;
      this.labelValue(doc, col1, y, colW * 0.6, 'Obra Social', patient.insurance_provider);
      this.labelValue(doc, col1 + colW * 0.6 + 10, y, colW * 0.4, 'Plan', patient.insurance_plan || '—');
      this.labelValue(doc, col2, y, colW, 'N.º de afiliado', patient.insurance_number || '—');
      y += 30;
    } else {
      y += 21;
    }

    doc.y = y + 10;
  }

  // ─── Patient Background (antecedentes) ───────────────────

  private renderPatientBackground(doc: any, LEFT: number, W: number, records: any[]) {
    // Extract latest background data from most recent record
    const latest = [...records].reverse().find((r) => r.personal_history || r.family_history || r.allergies || r.habits);
    if (!latest) return;

    this.checkPage(doc, 100);
    let y = doc.y;

    doc.fontSize(13).font('Helvetica-Bold').fillColor(TINTA)
      .text('ANTECEDENTES', LEFT, y);
    y += 20;

    const sections = [
      { label: 'Antecedentes personales', value: latest.personal_history },
      { label: 'Antecedentes familiares', value: latest.family_history },
      { label: 'Alergias', value: latest.allergies },
      { label: 'Hábitos', value: latest.habits },
      { label: 'Medicación habitual', value: latest.current_medications },
      { label: 'Ocupación', value: latest.occupation },
    ];

    for (const sec of sections) {
      if (!sec.value) continue;
      this.checkPage(doc, 30);
      y = doc.y;
      doc.fontSize(9).font('Helvetica-Bold').fillColor(TEXT_SOFT)
        .text(sec.label + ':', LEFT + 5, y);
      y += 13;
      doc.fontSize(9).font('Helvetica').fillColor(TINTA)
        .text(sec.value, LEFT + 15, y, { width: W - 30 });
      y = doc.y + 8;
      doc.y = y;
    }

    doc.y += 5;
  }

  // ─── Timeline (Resumen Cronologico) ──────────────────────

  private renderTimeline(doc: any, LEFT: number, W: number, records: any[]) {
    let y = doc.y;

    // Info box
    doc.roundedRect(LEFT, y, W, 22, 4).fill('#E3EDFA');
    doc.fontSize(7.5).font('Helvetica').fillColor(LAVANDA)
      .text(`Período: ${this.fmtDate(records[0].date)} - ${this.fmtDate(records[records.length - 1].date)}   |   Total: ${records.length} registro(s)`,
        LEFT + 10, y + 6, { width: W - 20 });
    doc.y = y + 30;

    // Timeline entries
    for (let i = 0; i < records.length; i++) {
      this.checkPage(doc, 24);
      y = doc.y;
      const r = records[i];

      // Timeline dot
      doc.circle(LEFT + 10, y + 6, 3).fill(LAVANDA);
      if (i < records.length - 1) {
        doc.moveTo(LEFT + 10, y + 9).lineTo(LEFT + 10, y + 22)
          .lineWidth(0.5).strokeColor(ARENA).stroke();
      }

      // Nro + date+time
      const numLabel = `#${String(i + 1).padStart(3, '0')}`;
      doc.fontSize(7).font('Helvetica-Bold').fillColor(LAVANDA)
        .text(numLabel, LEFT + 20, y + 1);
      doc.fontSize(8).font('Helvetica').fillColor(TINTA)
        .text(this.fmtDateTime(r.date), LEFT + 48, y + 1);

      // Type badge
      const typeLabel = this.recordTypeLabel(r.record_type);
      doc.fontSize(7).font('Helvetica-Bold').fillColor(TEXT_SOFT)
        .text(typeLabel, LEFT + 170, y + 1);

      // Diagnosis (truncated)
      const diagText = r.diagnosis ? (r.diagnosis.length > 60 ? r.diagnosis.slice(0, 57) + '...' : r.diagnosis) : '—';
      doc.fontSize(8).font('Helvetica').fillColor(TINTA)
        .text(diagText, LEFT + 240, y + 1, { width: W - 260 });

      // Doctor
      const drName = r.record_doctor_name || r.doctor_name || '—';
      const drLicense = r.record_doctor_license || r.doctor_license || '';
      doc.fontSize(7).font('Helvetica').fillColor(TEXT_MUTED)
        .text(`Dr/a. ${drName} - MP ${drLicense}`, LEFT + 48, y + 12, { width: W - 60 });

      doc.y = y + 24;
    }

    doc.y += 10;
  }

  // ─── Section Title ───────────────────────────────────────

  private sectionTitle(doc: any, LEFT: number, W: number, title: string, subtitle?: string) {
    let y = doc.y;
    doc.moveTo(LEFT, y).lineTo(LEFT + W, y).lineWidth(0.5).strokeColor(ARENA).stroke();
    y += 12;

    doc.fontSize(13).font('Helvetica-Bold').fillColor(TINTA)
      .text(title, LEFT, y);

    if (subtitle) {
      doc.fontSize(8).font('Helvetica').fillColor(TEXT_MUTED)
        .text(subtitle, LEFT + W - 200, y + 3, { width: 200, align: 'right' });
    }

    y += 22;
    doc.y = y;
  }

  // ─── Individual Record (con trazabilidad) ────────────────

  private renderRecord(doc: any, LEFT: number, W: number, record: any, num: number, total: number) {
    let y = doc.y;

    // Card top border with number
    doc.roundedRect(LEFT, y, W, 2, 1).fill(LAVANDA);
    y += 6;

    // Record number + date+time (TRAZABILIDAD: fecha y hora exacta)
    const numLabel = `Registro #${String(num).padStart(3, '0')} de ${total}`;
    doc.fontSize(8).font('Helvetica-Bold').fillColor(LAVANDA)
      .text(numLabel, LEFT + 5, y);
    y += 14;

    // Full traceability line: fecha de consulta, creacion, modificacion
    doc.fontSize(8).font('Helvetica').fillColor(TEXT_MUTED)
      .text(`Consulta: ${this.fmtDateTime(record.date)}`, LEFT + 5, y);
    const createdAt = record.created_at ? `Registrado: ${this.fmtDateTime(record.created_at)}` : '';
    if (createdAt) {
      doc.fontSize(7).font('Helvetica').fillColor(TEXT_MUTED)
        .text(createdAt, LEFT + W / 2, y, { width: W / 2 - 5, align: 'right' });
    }
    y += 12;

    // Updated timestamp (if different from created)
    if (record.updated_at && record.created_at &&
        new Date(record.updated_at).getTime() - new Date(record.created_at).getTime() > 60000) {
      doc.fontSize(7).font('Helvetica-Oblique').fillColor(TEXT_MUTED)
        .text(`Última modificación: ${this.fmtDateTime(record.updated_at)}`, LEFT + 5, y);
      y += 10;
    }

    // Doctor info with license (firma electronica - Ley 26.529)
    const drName = record.record_doctor_name || record.doctor_name || '—';
    const drLicense = record.record_doctor_license || record.doctor_license || 'S/N';
    const drProvince = record.record_license_province || '';
    const drSpecialty = record.record_specialty || record.doctor_specialty || '';
    doc.fontSize(8.5).font('Helvetica-Bold').fillColor(TINTA)
      .text(`Dr/a. ${drName}`, LEFT + 5, y, { continued: true })
      .font('Helvetica').fillColor(TEXT_SOFT)
      .text(` - MP ${drProvince ? drProvince + ' ' : ''}${drLicense}${drSpecialty ? ' | ' + drSpecialty : ''}`);
    y = doc.y + 8;

    // Record type badge
    const typeLabel = this.recordTypeLabel(record.record_type);
    doc.roundedRect(LEFT + 5, y, 85, 15, 3).fill('#E3EDFA');
    doc.fontSize(7.5).font('Helvetica-Bold').fillColor(LAVANDA)
      .text(typeLabel, LEFT + 8, y + 3, { width: 80, align: 'center' });
    y += 20;

    // Chief complaint
    if (record.chief_complaint) {
      doc.fontSize(9).font('Helvetica-Bold').fillColor(TINTA)
        .text('Motivo de consulta:', LEFT + 5, y);
      y += 13;
      doc.fontSize(9).font('Helvetica').fillColor(TINTA)
        .text(record.chief_complaint, LEFT + 15, y, { width: W - 30 });
      doc.y += 6;
      y = doc.y;
    }

    // Present illness
    if (record.present_illness) {
      this.checkPage(doc, 30);
      y = doc.y;
      doc.fontSize(9).font('Helvetica-Bold').fillColor(TEXT_SOFT)
        .text('Enfermedad actual:', LEFT + 5, y);
      y += 13;
      doc.fontSize(9).font('Helvetica').fillColor(TINTA)
        .text(record.present_illness, LEFT + 15, y, { width: W - 30 });
      doc.y += 6;
      y = doc.y;
    }

    // Vital signs
    if (record.vital_signs) {
      const vs: VitalSigns = typeof record.vital_signs === 'string'
        ? JSON.parse(record.vital_signs)
        : record.vital_signs;

      if (Object.values(vs).some(Boolean)) {
        this.checkPage(doc, 30);
        y = doc.y;
        doc.fontSize(9).font('Helvetica-Bold').fillColor(TEXT_SOFT)
          .text('Signos vitales:', LEFT + 5, y);
        y += 13;

        const vitals: string[] = [];
        if (vs.bloodPressure) vitals.push(`TA: ${vs.bloodPressure} mmHg`);
        if (vs.heartRate) vitals.push(`FC: ${vs.heartRate} lpm`);
        if (vs.temperature) vitals.push(`T: ${vs.temperature} °C`);
        if (vs.respiratoryRate) vitals.push(`FR: ${vs.respiratoryRate} rpm`);
        if (vs.spO2) vitals.push(`SpO2: ${vs.spO2}%`);
        if (vs.weight) vitals.push(`Peso: ${vs.weight} kg`);
        if (vs.height) vitals.push(`Talla: ${vs.height} cm`);

        doc.fontSize(8.5).font('Helvetica').fillColor(TINTA)
          .text(vitals.join('   |   '), LEFT + 15, y, { width: W - 30 });
        doc.y += 6;
      y = doc.y;
      }
    }

    // Physical exam
    if (record.physical_exam) {
      this.checkPage(doc, 30);
      y = doc.y;
      doc.fontSize(9).font('Helvetica-Bold').fillColor(TEXT_SOFT)
        .text('Examen físico:', LEFT + 5, y);
      y += 13;
      doc.fontSize(9).font('Helvetica').fillColor(TINTA)
        .text(record.physical_exam, LEFT + 15, y, { width: W - 30 });
      doc.y += 6;
      y = doc.y;
    }

    // Findings
    if (record.findings) {
      this.checkPage(doc, 30);
      y = doc.y;
      doc.fontSize(9).font('Helvetica-Bold').fillColor(TEXT_SOFT)
        .text('Hallazgos:', LEFT + 5, y);
      y += 13;
      doc.fontSize(9).font('Helvetica').fillColor(TINTA)
        .text(record.findings, LEFT + 15, y, { width: W - 30 });
      doc.y += 6;
      y = doc.y;
    }

    // Diagnosis
    if (record.diagnosis) {
      this.checkPage(doc, 30);
      y = doc.y;
      doc.roundedRect(LEFT + 5, y, W - 10, 2, 1).fill(ARENA);
      y += 6;
      doc.fontSize(9).font('Helvetica-Bold').fillColor(TINTA)
        .text('Diagnóstico:', LEFT + 5, y, { continued: true })
        .font('Helvetica')
        .text(` ${record.diagnosis_code ? `${record.diagnosis_code} - ` : ''}${record.diagnosis}`);
      doc.y += 6;
      y = doc.y;
    }

    // Secondary diagnoses
    if (record.secondary_diagnoses) {
      const secondary = typeof record.secondary_diagnoses === 'string'
        ? JSON.parse(record.secondary_diagnoses)
        : record.secondary_diagnoses;

      if (Array.isArray(secondary) && secondary.length > 0) {
        y = doc.y;
        doc.fontSize(8).font('Helvetica').fillColor(TEXT_SOFT)
          .text('Diagnósticos secundarios: ' + secondary.map((d: any) =>
            d.code ? `${d.code} - ${d.diagnosis}` : d.diagnosis).join('; '),
            LEFT + 15, y, { width: W - 30 });
        doc.y += 6;
      y = doc.y;
      }
    }

    // Treatment plan
    if (record.treatment_plan) {
      this.checkPage(doc, 30);
      y = doc.y;
      doc.fontSize(9).font('Helvetica-Bold').fillColor(TEXT_SOFT)
        .text('Plan de tratamiento:', LEFT + 5, y);
      y += 13;
      doc.fontSize(9).font('Helvetica').fillColor(TINTA)
        .text(record.treatment_plan, LEFT + 15, y, { width: W - 30 });
      doc.y += 6;
      y = doc.y;
    }

    // Instructions
    if (record.instructions) {
      this.checkPage(doc, 20);
      y = doc.y;
      doc.fontSize(9).font('Helvetica-Bold').fillColor(TEXT_SOFT)
        .text('Indicaciones:', LEFT + 5, y);
      y += 13;
      doc.fontSize(9).font('Helvetica').fillColor(TINTA)
        .text(record.instructions, LEFT + 15, y, { width: W - 30 });
      doc.y += 6;
      y = doc.y;
    }

    // Lab / imaging / referrals
    const orders = [
      { label: 'Laboratorio', value: record.lab_orders },
      { label: 'Imágenes', value: record.imaging_orders },
      { label: 'Derivaciones', value: record.referrals },
    ];
    for (const order of orders) {
      const items = Array.isArray(order.value) ? order.value : [];
      if (items.length > 0) {
        this.checkPage(doc, 20);
        y = doc.y;
        doc.fontSize(8).font('Helvetica-Bold').fillColor(TEXT_SOFT)
          .text(`${order.label}: `, LEFT + 5, y, { continued: true })
          .font('Helvetica').fillColor(TINTA)
          .text(items.join(', '));
        y = doc.y + 4;
      }
    }

    // Follow up
    if (record.follow_up) {
      y = doc.y;
      doc.fontSize(8).font('Helvetica').fillColor(TEXT_MUTED)
        .text(`Seguimiento: ${record.follow_up}`, LEFT + 5, y);
    }

    doc.y = doc.y + 18;
  }

  // ─── Prescription Summary ───────────────────────────────

  private renderPrescription(doc: any, LEFT: number, W: number, rx: any) {
    let y = doc.y;

    // Date+time + status
    const statusLabel = rx.status === 'active' ? 'Vigente' : rx.status === 'cancelled' ? 'Cancelada' : rx.status === 'expired' ? 'Vencida' : rx.status;
    doc.fontSize(8).font('Helvetica').fillColor(TEXT_MUTED)
      .text(`${this.fmtDateTime(rx.issued_at)} - Dr/a. ${rx.doctor_name}${rx.doctor_license ? ` (MP ${rx.doctor_license})` : ''}`, LEFT + 5, y);

    doc.fontSize(8).font('Helvetica-Bold')
      .fillColor(rx.status === 'active' ? '#2D6CB5' : TEXT_MUTED)
      .text(statusLabel, LEFT + W - 80, y, { width: 75, align: 'right' });
    y += 14;

    // Diagnosis
    doc.fontSize(9).font('Helvetica-Bold').fillColor(TINTA)
      .text(`Dx: ${rx.diagnosis || '—'}`, LEFT + 5, y, { width: W - 10 });
    y = doc.y + 4;

    // Notes
    if (rx.notes) {
      doc.fontSize(8).font('Helvetica').fillColor(TEXT_SOFT)
        .text(rx.notes, LEFT + 15, y, { width: W - 30 });
      y = doc.y + 4;
    }

    // Separator
    doc.moveTo(LEFT + 10, y + 4).lineTo(LEFT + W - 10, y + 4).lineWidth(0.3).strokeColor(ARENA).stroke();
    doc.y = y + 12;
  }

  // ─── Appointments Table ─────────────────────────────────

  private renderAppointmentsTable(doc: any, LEFT: number, W: number, appointments: any[]) {
    let y = doc.y;

    // Table header
    doc.roundedRect(LEFT, y, W, 16, 3).fill(TINTA);
    doc.fontSize(8).font('Helvetica-Bold').fillColor('#FFFFFF')
      .text('Fecha', LEFT + 8, y + 4, { width: 80 })
      .text('Hora', LEFT + 88, y + 4, { width: 50 })
      .text('Doctor/a', LEFT + 138, y + 4, { width: 150 })
      .text('Motivo', LEFT + 288, y + 4, { width: 120 })
      .text('Estado', LEFT + W - 70, y + 4, { width: 65, align: 'right' });
    doc.y = y + 18;

    for (const apt of appointments) {
      this.checkPage(doc, 16);
      y = doc.y;

      const bg = appointments.indexOf(apt) % 2 === 0 ? CREMA : '#FFFFFF';
      doc.rect(LEFT, y, W, 15).fill(bg);

      const statusLbl = ESTADO_TURNO[apt.status] || '—';

      doc.fontSize(7.5).font('Helvetica').fillColor(TINTA)
        .text(this.fmtDate(apt.date), LEFT + 8, y + 4, { width: 80 })
        .text(apt.start_time ? String(apt.start_time).slice(0, 5) : '—', LEFT + 88, y + 4, { width: 50 })
        .text(apt.doctor_name || '—', LEFT + 138, y + 4, { width: 142, height: 8, ellipsis: true })
        .text(String(apt.reason || '—').replace(/\s+/g, ' '), LEFT + 288, y + 4, { width: 130, height: 8, ellipsis: true });

      doc.fontSize(7).font('Helvetica-Bold')
        .fillColor(apt.status === 'completed' ? '#2D6CB5' : apt.status === 'cancelled' ? '#EF4444' : TEXT_MUTED)
        .text(statusLbl, LEFT + W - 70, y + 4, { width: 65, align: 'right' });

      doc.y = y + 16;
    }

    doc.y += 10;
  }

  // ─── Audit Log (Registro de accesos) ────────────────────

  private renderAuditLog(doc: any, LEFT: number, W: number, auditAccess: any[]) {
    let y = doc.y;

    doc.fontSize(7.5).font('Helvetica-Oblique').fillColor(TEXT_MUTED)
      .text('Registro de accesos a esta historia clínica (Ley 26.529 - trazabilidad)', LEFT + 5, y);
    y += 14;

    // Table header
    doc.roundedRect(LEFT, y, W, 14, 2).fill(ARENA);
    doc.fontSize(7).font('Helvetica-Bold').fillColor(TINTA)
      .text('Fecha y hora', LEFT + 8, y + 3, { width: 130 })
      .text('Acción', LEFT + 140, y + 3, { width: 160 })
      .text('Usuario', LEFT + 300, y + 3, { width: W - 310 });
    doc.y = y + 18;

    const actionLabels: Record<string, string> = {
      'VIEW_PATIENT_RECORDS': 'Consulta de registros',
      'VIEW_RECORD': 'Visualización de registro',
      'EXPORT_PATIENT_HC_PDF': 'Exportación PDF',
      'EMAIL_PATIENT_HC_PDF': 'Envio por email',
    };

    for (const entry of auditAccess) {
      this.checkPage(doc, 12);
      y = doc.y;

      doc.fontSize(7).font('Helvetica').fillColor(TINTA)
        .text(this.fmtDateTime(entry.created_at), LEFT + 8, y, { width: 130 })
        .text(actionLabels[entry.action] || entry.action, LEFT + 140, y, { width: 160 })
        .text(entry.user_name || '—', LEFT + 300, y, { width: W - 310 });

      doc.y = y + 12;
    }

    doc.y += 10;
  }

  // ─── Signature Block ────────────────────────────────────

  private renderSignature(doc: any, LEFT: number, W: number, doctor: any) {
    let y = doc.y + 30;

    doc.moveTo(LEFT, y).lineTo(LEFT + W, y).lineWidth(0.5).strokeColor(ARENA).stroke();
    y += 15;

    doc.fontSize(8).font('Helvetica').fillColor(TEXT_MUTED)
      .text('CONSTANCIA DE GENERACIÓN', LEFT, y, { width: W, align: 'center' });
    y += 16;

    // Signature image
    const sigCenterX = LEFT + W / 2;
    if (doctor?.signature_image) {
      try {
        const match = doctor.signature_image.match(/^data:image\/\w+;base64,(.+)$/);
        if (match) {
          const imgBuffer = Buffer.from(match[1], 'base64');
          doc.image(imgBuffer, sigCenterX - 80, y, { width: 160, height: 70, fit: [160, 70], align: 'center', valign: 'bottom' });
          y += 72;
        }
      } catch (err) {
        this.logger.warn(`Could not render signature: ${err.message}`);
      }
    }

    // Dotted line
    for (let sx = sigCenterX - 90; sx < sigCenterX + 90; sx += 5) {
      doc.moveTo(sx, y).lineTo(sx + 2, y).lineWidth(0.8).strokeColor(TEXT_MUTED).stroke();
    }
    y += 6;

    if (doctor) {
      doc.fontSize(10).font('Helvetica-Bold').fillColor(TINTA)
        .text(`Dr/a. ${doctor.first_name} ${doctor.last_name}`, LEFT, y, { width: W, align: 'center' });
      y += 14;
      doc.fontSize(9).font('Helvetica').fillColor(TEXT_SOFT)
        .text(doctor.specialty || 'Médico/a', LEFT, y, { width: W, align: 'center' });
      y += 13;
      doc.fontSize(9)
        .text(['MP', doctor.medical_license_province, doctor.medical_license || 'S/N'].filter(Boolean).join(' '), LEFT, y, { width: W, align: 'center' });
      y += 16;
      doc.fontSize(7.5).font('Helvetica').fillColor(TEXT_MUTED)
        .text('FIRMA Y SELLO', LEFT, y, { width: W, align: 'center' });
    }

    y += 20;

    // Legal notice
    doc.fontSize(7).font('Helvetica-Oblique').fillColor(TEXT_MUTED)
      .text(
        'Historia Clínica generada digitalmente por TusRecetasMed. ' +
        'Conforme Ley 26.529 de Derechos del Paciente en su Relación con los Profesionales e Instituciones de la Salud. ' +
        'Ley 25.326 de Protección de los Datos Personales. ' +
        'Este documento incluye trazabilidad completa de cada registro: fecha, hora, profesional interviniente y matrícula.',
        LEFT, y, { width: W, align: 'center' },
      );

    doc.y = y + 20;
  }

  // ─── Footer (all pages) ─────────────────────────────────

  private renderFooter(doc: any, LEFT: number, W: number, patientName: string, page: number, total: number) {
    const footerY = doc.page.height - 45;
    doc.page.margins.bottom = 0; // el pie va dentro del margen: sin esto se agregan hojas vacías

    doc.rect(LEFT, footerY, W, 0.5).fill(ARENA);

    doc.fontSize(7).font('Helvetica').fillColor(TEXT_MUTED)
      .text(`HC - ${patientName}`, LEFT, footerY + 6)
      .text(`Página ${page} de ${total}`, LEFT + W - 80, footerY + 6, { width: 80, align: 'right' });

    doc.fontSize(6).fillColor(TEXT_MUTED)
      .text('TusRecetasMed - Historia Clínica Digital - Documento confidencial', LEFT, footerY + 18, { width: W, align: 'center' });
  }

  // ─── Helpers ─────────────────────────────────────────────

  private labelValue(doc: any, x: number, y: number, w: number, label: string, value: string) {
    doc.fontSize(7.5).font('Helvetica').fillColor(TEXT_MUTED)
      .text(label, x, y, { width: w });
    // Un dato largo (correo, plan) se achica para que entre completo
    const texto = String(value || '—').replace(/\s+/g, ' ');
    let t = 9;
    doc.font('Helvetica-Bold').fillColor(TINTA).fontSize(t);
    while (t > 5 && doc.widthOfString(texto) > w - 2) doc.fontSize((t -= 0.5));
    doc.text(texto, x, y + 10, { width: w, height: 10, ellipsis: true });
  }

  private checkPage(doc: any, needed: number) {
    if (doc.y + needed > doc.page.height - doc.page.margins.bottom - 20) {
      doc.addPage();
      doc.y = doc.page.margins.top;
    }
  }

  private fmtDate(d: Date | string): string { return fechaAR(d); }

  private fmtDateTime(d: Date | string): string { return fechaHoraAR(d); }

  private getDateRange(records: any[]): string {
    if (records.length === 0) return '';
    const first = this.fmtDate(records[0].date);
    const last = this.fmtDate(records[records.length - 1].date);
    return first === last ? first : `${first} - ${last}`;
  }

  private recordTypeLabel(type: string): string {
    switch (type) {
      case 'consulta': return 'CONSULTA';
      case 'control': return 'CONTROL';
      case 'urgencia': return 'URGENCIA';
      case 'interconsulta': return 'INTERCONSULTA';
      case 'cirugia': return 'CIRUGÍA';
      case 'primera_consulta': return 'PRIMERA CONSULTA';
      case 'seguimiento': return 'SEGUIMIENTO';
      case 'odontologia': return 'CONSULTA ODONTOLÓGICA';
      default: return (type || 'CONSULTA').toUpperCase();
    }
  }
}
