import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../../database/database.service';
import { PrescriptionData } from './receta-pdf-render';
import { HilosPdf } from './hilos-pdf';


@Injectable()
export class PrescriptionPdfService {
  private readonly logger = new Logger(PrescriptionPdfService.name);

  constructor(private db: DatabaseService, private config: ConfigService, private hilos: HilosPdf) {}

  async generatePdf(orgId: string, prescriptionId: string, opts: { firmaDigital?: { titular?: string; cuil?: string; emisor?: string } } = {}): Promise<Buffer> {
    // 1) Cargar datos completos (sin filtrar por org, el ID es único)
    const rx = await this.db.queryOne(
      `SELECT
        rx.*,
        d.first_name AS doctor_first_name, d.last_name AS doctor_last_name,
        d.email AS doctor_email, d.phone AS doctor_phone,
        d.medical_license AS doctor_medical_license, d.specialty AS doctor_specialty,
        d.license_type AS doctor_license_type, d.medical_license_province AS doctor_license_province, d.dni AS doctor_dni,
        d.signature_image AS doctor_signature_image, d.refeps_code AS doctor_refeps, d.title_prefix AS doctor_title,
        p.address AS patient_address, p.city AS patient_city,
        p.first_name AS patient_first_name, p.last_name AS patient_last_name,
        p.dni AS patient_dni, p.date_of_birth AS patient_date_of_birth,
        p.gender AS patient_gender, p.blood_type AS patient_blood_type,
        p.insurance_provider AS patient_insurance_provider,
        p.insurance_plan AS patient_insurance_plan,
        p.insurance_number AS patient_insurance_number,
        o.name AS org_name, o.type AS org_type, o.phone AS org_phone,
        o.address AS org_address, o.city AS org_city, o.province AS org_province,
        o.cuit AS org_cuit
       FROM prescriptions rx
       JOIN doctors d ON d.id = rx.doctor_id
       JOIN patients p ON p.id = rx.patient_id
       JOIN organizations o ON o.id = rx.organization_id
       WHERE rx.id = $1::uuid`,
      [prescriptionId.toLowerCase()],
    );

    if (!rx) throw new NotFoundException('Receta no encontrada');

    const items = await this.db.queryMany(
      `SELECT * FROM prescription_items WHERE prescription_id = $1 ORDER BY sort_order`,
      [prescriptionId],
    );

    rx.items = items;

    const baseUrl = this.config.get('BASE_URL') || 'https://tusrecetasmed.com';
    const verifyUrl = `${baseUrl}/verificar-receta?code=${rx.verification_code}`;
    // 2) QR y PDF se generan en un hilo aparte (trabajo de CPU)
    return this.hilos.generar(rx as PrescriptionData, verifyUrl, opts);
  }
}
