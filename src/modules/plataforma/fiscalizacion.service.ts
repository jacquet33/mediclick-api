import { correTareas } from '../../common/rol';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { randomBytes } from 'crypto';
import * as bcrypt from 'bcrypt';
import { DatabaseService } from '../../database/database.service';
import { PrescriptionService } from '../prescriptions/prescription.service';
import { cuilDesdeDni } from '../../common/utils/argentina';

export const esFiscalizacion = () => process.env.ENTORNO === 'fiscalizacion';

/**
 * Entorno de fiscalización (Disp. 1/2025 DNSISA, Anexo I): misma versión que producción, base propia y
 * datos ficticios. Al arrancar con ENTORNO=fiscalizacion y FISCALIZACION_SEED=true carga (una sola vez):
 * un consultorio, dos médicos (M.P. y M.N.), pacientes para cada escenario y recetas de ejemplo.
 * Las cuentas se crean sin contraseña conocida: se entra con "¿Olvidaste tu contraseña?" desde el mail.
 */
@Injectable()
export class FiscalizacionService implements OnApplicationBootstrap {
  private readonly logger = new Logger('Fiscalizacion');
  constructor(private db: DatabaseService, private rx: PrescriptionService) {}

  async onApplicationBootstrap() {
    if (!esFiscalizacion() || process.env.FISCALIZACION_SEED !== 'true' || !correTareas()) return;
    setTimeout(() => this.cargar().catch((e) => this.logger.error(`Carga de datos de prueba: ${e.message}`)), 15_000);
  }

  private email(etiqueta: string) {
    const base = String(process.env.FISCALIZACION_EMAIL || process.env.PLATFORM_ADMIN_EMAILS || '').split(',')[0].trim();
    if (!base.includes('@')) return `${etiqueta}@fiscalizacion.tusrecetasmed.com`;
    const [u, d] = base.split('@');
    return `${u}+fisc-${etiqueta}@${d}`;
  }

  async cargar() {
    const ya = await this.db.queryOne(`SELECT value FROM platform_settings WHERE key = 'fiscalizacion_seed'`).catch(() => null);
    if (ya) { await this.actualizarEmails(); return this.ejemplos(); }
    this.logger.log('Cargando datos ficticios del entorno de fiscalización');
    // Receta electrónica prendida en este entorno
    await this.db.query(
      `INSERT INTO platform_settings (key, value, updated_at) VALUES ('servicio_recetas', 'true', now()) ON CONFLICT (key) DO UPDATE SET value = 'true', updated_at = now()`);

    const hash = await bcrypt.hash(randomBytes(24).toString('hex') + 'Aa1!', 12);  // nadie la conoce
    const org = await this.db.queryOne(
      `INSERT INTO organizations (name, type, address, city, province, phone) VALUES ('Consultorio de Prueba (Fiscalización)', 'centro_medico', 'Calle Ficticia 123', 'Colón', 'Entre Ríos', '3447000000') RETURNING id`);

    const medicos = [
      { tag: 'medico-mp', fn: 'Ana', ln: 'Prueba', dni: '90000001', sexo: 'female', mat: 'FISC-99001', tipo: 'MP', prov: 'Entre Ríos', refeps: '90000001', esp: 'Clínica médica', owner: true },
      { tag: 'medico-mn', fn: 'Bruno', ln: 'Ensayo', dni: '90000002', sexo: 'male', mat: 'FISC-99002', tipo: 'MN', prov: null, refeps: '90000002', esp: 'Cardiología', owner: false },
    ];
    const ids: Record<string, string> = {};
    for (const m of medicos) {
      const d = await this.db.queryOne(
        `INSERT INTO doctors (email, password_hash, first_name, last_name, dni, medical_license, license_type, medical_license_province, refeps_code, specialty,
                              license_status, license_verified_at, en_directorio, clave_segura)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'verified', now(), false, true) RETURNING id`,
        [this.email(m.tag), hash, m.fn, m.ln, m.dni, m.mat, m.tipo, m.prov, m.refeps, m.esp]);
      ids[m.tag] = d.id;
      await this.db.query(`INSERT INTO organization_doctors (organization_id, doctor_id, role, is_owner) VALUES ($1,$2,$3,$4)`,
        [org.id, d.id, m.owner ? 'owner' : 'doctor', m.owner]);
      await this.db.query(
        `INSERT INTO subscriptions (doctor_id, plan, status, store, store_product_id, current_period_start, current_period_end)
         VALUES ($1, 'pro', 'active', 'manual', 'centro', now(), now() + interval '5 years')`, [d.id]);
    }

    const pacientes = [
      { k: 'p1', fn: 'Paciente Uno', ln: 'Prueba', dni: '90000101', sexo: 'female', nac: '1985-04-12', os: 'OSDE', plan: '210', af: '00000000101', extra: [], dom: null },
      { k: 'p2', fn: 'Paciente Dos', ln: 'Prueba', dni: '90000102', sexo: 'male', nac: '1952-09-30', os: 'IOSPER', plan: 'General', af: '00000000102',
        extra: [{ nombre: 'Swiss Medical', plan: 'SMG20', afiliado: '00000000202' }], dom: null },
      { k: 'p3', fn: 'Paciente Tres', ln: 'Prueba', dni: '90000103', sexo: 'other', nac: '2001-01-20', os: null, plan: null, af: null, extra: [], dom: null },
      { k: 'p4', fn: 'Paciente Cuatro', ln: 'Prueba', dni: '90000104', sexo: 'female', nac: '1970-06-05', os: 'PAMI', plan: null, af: '00000000104', extra: [], dom: 'Calle Ficticia 456, Colón, Entre Ríos' },
    ];
    const pid: Record<string, string> = {};
    for (const p of pacientes) {
      const r = await this.db.queryOne(
        `INSERT INTO patients (organization_id, first_name, last_name, dni, cuil, gender, date_of_birth, insurance_provider, insurance_plan, insurance_number, coberturas_extra, address, phone)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,'3447000000') RETURNING id`,
        [org.id, p.fn, p.ln, p.dni, cuilDesdeDni(p.dni, p.sexo === 'other' ? 'female' : p.sexo), p.sexo, p.nac, p.os, p.plan, p.af, JSON.stringify(p.extra), p.dom]);
      pid[p.k] = r.id;
    }

    await this.db.query(`INSERT INTO platform_settings (key, value, updated_at) VALUES ('fiscalizacion_seed', $1, now()) ON CONFLICT (key) DO NOTHING`, [new Date().toISOString()]);
    this.logger.log(`Datos ficticios listos. Médicos: ${medicos.map((m) => this.email(m.tag)).join(', ')}`);
    await this.ejemplos();
  }

  /** Si se configuró un email real después de la carga, las cuentas de prueba pasan a usarlo (con +fisc-…) */
  private async actualizarEmails() {
    for (const [tag, dni] of [['medico-mp', '90000001'], ['medico-mn', '90000002']]) {
      const email = this.email(tag);
      if (email.endsWith('@fiscalizacion.tusrecetasmed.com')) continue;
      await this.db.query(`UPDATE doctors SET email = $2 WHERE dni = $1 AND email LIKE '%@fiscalizacion.tusrecetasmed.com'`, [dni, email]).catch(() => undefined);
    }
  }

  /** Recetas de ejemplo, una por escenario. Se reintentan en cada arranque hasta que salgan todas. */
  async ejemplos() {
    const hecho = await this.db.queryOne(`SELECT value FROM platform_settings WHERE key = 'fiscalizacion_ejemplos'`).catch(() => null);
    if (hecho) return;
    const org = await this.db.queryOne(`SELECT id FROM organizations WHERE name = 'Consultorio de Prueba (Fiscalización)' LIMIT 1`);
    if (!org) return;
    const ids: Record<string, string> = {};
    for (const [tag, dni] of [['medico-mp', '90000001'], ['medico-mn', '90000002']]) ids[tag] = (await this.db.queryOne(`SELECT id FROM doctors WHERE dni = $1`, [dni]))?.id;
    const pid: Record<string, string> = {};
    for (const [k, dni] of [['p1', '90000101'], ['p2', '90000102'], ['p3', '90000103'], ['p4', '90000104']]) pid[k] = (await this.db.queryOne(`SELECT id FROM patients WHERE dni = $1 AND organization_id = $2`, [dni, org.id]))?.id;
    let fallas = 0;
    const yaEmitidas = new Set((await this.db.queryMany(`SELECT notes FROM prescriptions WHERE organization_id = $1`, [org.id])).map((r) => r.notes));
    // Sesión de doble factor abierta solo para la carga
    const sesion = async (doctorId: string) => (await this.db.queryOne(
      `INSERT INTO segundo_factor_sesiones (doctor_id, metodo, expira_at) VALUES ($1, 'email', now() + interval '10 minutes') RETURNING id`, [doctorId])).id;
    const emitir = async (doctor: string, dto: any) => {
      if (yaEmitidas.has(dto.notes)) return;
      try { await this.rx.create(org.id, ids[doctor], dto, { sesion2fa: await sesion(ids[doctor]), ip: 'carga-fiscalizacion' }); }
      catch (e) { fallas++; this.logger.warn(`Ejemplo "${dto.notes}": ${e.message}`); }
    };
    await emitir('medico-mp', { patientId: pid.p1, diagnosis: 'Faringitis aguda', diagnosisCode: 'J02.9', notes: 'Caso 1: medicamento venta bajo receta',
      items: [{ genericName: 'Ibuprofeno', medicationName: 'Ibupirac', presentation: '400 mg comp. x 20', pharmaceuticalForm: 'Comprimidos', dosage: '1 comprimido', frequency: 'Cada 8 horas', duration: '5 días', quantity: 1 }] });
    await emitir('medico-mp', { patientId: pid.p1, diagnosis: 'Otitis media aguda', diagnosisCode: 'H66.9', notes: 'Caso 2: antimicrobiano, venta bajo receta archivada',
      items: [{ genericName: 'Amoxicilina', presentation: '500 mg comp. x 21', pharmaceuticalForm: 'Comprimidos', dosage: '1 comprimido', frequency: 'Cada 8 horas', duration: '7 días', quantity: 1 }] });
    await emitir('medico-mn', { patientId: pid.p2, diagnosis: 'Hipertensión esencial', diagnosisCode: 'I10', notes: 'Caso 3: paciente con dos coberturas (se usa la segunda)',
      cobertura: { nombre: 'Swiss Medical', afiliado: '00000000202' }, expiresInDays: 90,
      items: [{ genericName: 'Enalapril', presentation: '10 mg comp. x 30', pharmaceuticalForm: 'Comprimidos', dosage: '1 comprimido', frequency: 'Cada 12 horas', duration: '30 días', quantity: 2 }] });
    await emitir('medico-mp', { patientId: pid.p3, diagnosis: 'Control de salud', diagnosisCode: 'Z00.0', notes: 'Caso 4: estudios, paciente sin cobertura', tipo: 'practica', cobertura: 'particular',
      items: [{ practiceName: 'Hemograma completo', codigo: '66.0475', quantity: 1 }, { practiceName: 'Glucemia', codigo: '66.0412', quantity: 1, instructions: 'En ayunas de 8 horas' }] });
    const manana = new Date(Date.now() + 86400000 - 3 * 3600e3).toISOString().slice(0, 10);
    await emitir('medico-mn', { patientId: pid.p4, diagnosis: 'Diabetes mellitus tipo 2', diagnosisCode: 'E11.9', notes: 'Caso 5: vigencia que empieza mañana', startsAt: manana,
      items: [{ genericName: 'Metformina', presentation: '850 mg comp. x 60', pharmaceuticalForm: 'Comprimidos', dosage: '1 comprimido', frequency: 'Con almuerzo y cena', duration: '30 días', quantity: 1 }] });

    if (!fallas) {
      await this.db.query(`INSERT INTO platform_settings (key, value, updated_at) VALUES ('fiscalizacion_ejemplos', $1, now()) ON CONFLICT (key) DO NOTHING`, [new Date().toISOString()]);
      this.logger.log('Recetas de ejemplo listas');
    }
  }
}
