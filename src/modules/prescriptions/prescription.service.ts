import { PlataformaService } from '../plataforma/plataforma.service';
import { PlanesService } from '../subscriptions/planes.service';
import { Injectable, NotFoundException, BadRequestException, ForbiddenException, Logger } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { VerificationService } from '../verification/verification.service';
import { PrescriptionSigningService } from './prescription-signing.service';
import { DigitalSignatureService } from './digital-signature.service';
import { cuilDesdeDni, cuilValido } from '../../common/utils/argentina';
import { CentralRepoService } from './central-repo.service';
import { SegundoFactorService } from '../auth/segundo-factor.service';
import { RegistroActividadService } from '../../common/registro-actividad.service';
import { condicionFinal } from './condicion-expendio';
import { RetiroService } from './retiro.service';

export interface ContextoReceta { sesion2fa?: string; ip?: string }

export interface PrescriptionItemDto {
  medicationName: string;
  genericName?: string;
  dosage: string;
  frequency: string;
  duration?: string;
  quantity?: number;
  instructions?: string;
  pharmaceuticalForm?: string;
  presentation?: string;
  // snake_case aliases from iOS
  medication_name?: string;
  generic_name?: string;
  pharmaceutical_form?: string;
}

export interface CreatePrescriptionDto {
  patientId: string;
  medicalRecordId?: string;
  diagnosis: string;
  diagnosisCode?: string;
  expiresInDays?: number;
  notes?: string;
  items: PrescriptionItemDto[];
}

@Injectable()
export class PrescriptionService {
  private readonly logger = new Logger(PrescriptionService.name);

  constructor(
    private db: DatabaseService,
    private verification: VerificationService,
    private signing: PrescriptionSigningService,
    private digital: DigitalSignatureService,
    private centralRepo: CentralRepoService,
    private planes: PlanesService,
    private plataforma: PlataformaService,
    private segundoFactor: SegundoFactorService,
    private registro: RegistroActividadService,
    private retiro: RetiroService,
  ) {}

  /** PDF firmado digitalmente (si existe) */
  async signedPdf(id: string): Promise<Buffer | null> {
    const r = await this.db.queryOne(`SELECT signed_pdf FROM prescriptions WHERE id = $1`, [id]);
    return r?.signed_pdf || null;
  }

  async findAll(orgId: string, doctorId: string, query?: { patientId?: string; status?: string; updatedSince?: string }) {
    let where = 'WHERE rx.organization_id = $1';
    const params: any[] = [orgId];
    let idx = 2;

    if (query?.patientId) {
      where += ` AND rx.patient_id = $${idx}`;
      params.push(query.patientId);
      idx++;
    }
    if (query?.status) {
      where += ` AND rx.status = $${idx}`;
      params.push(query.status);
      idx++;
    }
    if (query?.updatedSince) {
      where += ` AND rx.updated_at > $${idx}::timestamptz`;
      params.push(query.updatedSince);
      idx++;
    }

    return this.db.queryMany(
      `SELECT rx.id, rx.patient_id, rx.doctor_id, rx.organization_id, rx.medical_record_id, rx.status, rx.diagnosis, rx.diagnosis_code,
              rx.issued_at, rx.starts_at, rx.tipo, rx.condicion_expendio, rx.expires_at, rx.verification_code, rx.notes, rx.cuir, rx.content_hash, rx.signed_at, rx.created_at, rx.updated_at,
              rx.digital_signed_at,
              p.first_name || ' ' || p.last_name AS patient_name, p.phone AS patient_phone, p.email AS patient_email,
              d.first_name || ' ' || d.last_name AS doctor_name,
              COALESCE((SELECT json_agg(json_build_object('medication_name', i.medication_name, 'generic_name', i.generic_name,
                         'dosage', i.dosage, 'frequency', i.frequency, 'duration', i.duration, 'quantity', i.quantity,
                         'presentation', i.presentation, 'pharmaceutical_form', i.pharmaceutical_form, 'codigo', i.codigo) ORDER BY i.sort_order, i.created_at)
                 FROM prescription_items i WHERE i.prescription_id = rx.id), '[]'::json) AS items
       FROM prescriptions rx
       JOIN patients p ON p.id = rx.patient_id
       JOIN doctors d ON d.id = rx.doctor_id
       ${where}
       ORDER BY rx.issued_at DESC
       LIMIT 500`,
      params,
    );
  }

  async findById(orgId: string, id: string) {
    const rx = await this.db.queryOne(
      `SELECT rx.*, p.first_name || ' ' || p.last_name AS patient_name,
              p.dni AS patient_dni, p.email AS patient_email, p.phone AS patient_phone,
              d.first_name || ' ' || d.last_name AS doctor_name,
              d.medical_license AS doctor_license
       FROM prescriptions rx
       JOIN patients p ON p.id = rx.patient_id
       JOIN doctors d ON d.id = rx.doctor_id
       WHERE rx.id = $1 AND rx.organization_id = $2`,
      [id, orgId],
    );
    if (!rx) throw new NotFoundException('Receta no encontrada');

    const items = await this.db.queryMany(
      `SELECT * FROM prescription_items WHERE prescription_id = $1 ORDER BY sort_order`,
      [id],
    );

    return { ...rx, items };
  }

  async create(orgId: string, doctorId: string, dto: any, ctx: ContextoReceta = {}) {
    // Solo médicos con matrícula verificada (REFEPS o revisión manual)
    await this.verification.exigirVerificado(doctorId);
    // Interruptor de la plataforma: se prende cuando ReNaPDiS aprueba TusRecetasMed
    if (!(await this.plataforma.activo('recetas'))) {
      throw new ForbiddenException('La receta electrónica de TusRecetasMed se habilita en los próximos días, cuando el Ministerio de Salud complete la inscripción de la plataforma. Te avisamos apenas esté disponible.');
    }
    // Prueba gratis de 7 días; después hace falta un plan para emitir recetas nuevas
    const plan = await this.planes.estado(doctorId);
    if (!plan.puedeRecetar) {
      throw new ForbiddenException('Tu prueba gratis de 7 días terminó. Elegí un plan en Mi plan (desde $13.000 por mes) para seguir emitiendo recetas.');
    }
    // Contraseña con la política vigente y doble factor (Disp. 1/2025 DNSISA, Anexo I)
    const doc = await this.db.queryOne(`SELECT clave_segura, password_hash IS NOT NULL AS tiene_clave FROM doctors WHERE id = $1`, [doctorId]);
    if (doc?.tiene_clave && doc.clave_segura === false) {
      throw new ForbiddenException('Para recetar actualizá tu contraseña: tiene que tener al menos 10 caracteres, con mayúscula, número y símbolo. Cambiala en Mi cuenta.');
    }
    const metodo2fa = process.env.SEGUNDO_FACTOR_RECETA === 'off' ? null : await this.segundoFactor.exigir(doctorId, ctx.sesion2fa);

    const tipo = dto.tipo === 'practica' ? 'practica' : 'medicamento';
    const cie = String(dto.diagnosisCode || dto.diagnosis_code || '').trim().toUpperCase();
    if (cie && !/^[A-Z][0-9]{2}(\.[0-9A-Z]{1,2})?$/.test(cie)) throw new BadRequestException('Código CIE-10 inválido. Ej: J02.9');
    if (cie) { dto.diagnosisCode = cie; dto.diagnosis_code = cie; }

    const patientId = dto.patientId || dto.patient_id;
    const items = (dto.items || []).map((i: any) => tipo === 'practica'
      ? { ...i, medicationName: i.practiceName || i.practice_name || i.medicationName || i.medication_name, genericName: i.practiceName || i.practice_name || i.medicationName || i.medication_name, codigo: i.codigo || i.practiceCode || i.practice_code }
      : i).filter((i: any) => (i.medicationName || i.medication_name || i.genericName || i.generic_name || '').trim());
    if (!items.length) throw new BadRequestException(tipo === 'practica' ? 'Agregá al menos un estudio o práctica' : 'Agregá al menos un medicamento');
    if (tipo === 'medicamento') {
      const incompleto = items.findIndex((i: any) => !String(i.dosage || '').trim() || !String(i.frequency || '').trim());
      if (incompleto >= 0) throw new BadRequestException(`Completá la dosis y la frecuencia del medicamento ${incompleto + 1}`);
    }
    if (!dto.diagnosis?.trim()) throw new BadRequestException('Indicá el diagnóstico');
    const paciente = await this.db.queryOne(
      `SELECT dni, cuil, gender, date_of_birth, address, insurance_provider, insurance_plan, insurance_number, coberturas_extra FROM patients WHERE id = $1 AND organization_id = $2`,
      [patientId, orgId]);
    if (!paciente) throw new NotFoundException('Paciente no encontrado');
    if (!String(paciente.dni || '').replace(/\D/g, '')) {
      throw new BadRequestException('Para la receta electrónica el paciente tiene que tener DNI cargado');
    }
    // Datos obligatorios del paciente (Res. 2214/2025, Anexo II)
    if (!paciente.date_of_birth) throw new BadRequestException('Cargá la fecha de nacimiento del paciente: es obligatoria en la receta electrónica');
    if (!['male', 'female', 'other'].includes(paciente.gender)) throw new BadRequestException('Cargá el sexo del paciente (como figura en el DNI): es obligatorio en la receta electrónica');

    // Condición de expendio (solo medicamentos): la elegida, nunca más laxa que la que corresponde al principio activo
    const cond = tipo === 'medicamento' ? condicionFinal(dto.condicionExpendio || dto.condicion_expendio, items.map((i: any) => i.genericName || i.generic_name || i.medicationName || i.medication_name)) : null;
    if (cond?.restringido && !String(paciente.address || '').trim()) {
      throw new BadRequestException(`${cond.motivo}. Cargá el domicilio del paciente para poder recetarlo.`);
    }

    // Fecha de inicio de vigencia: hoy o una fecha futura (hasta 1 año)
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    let desde = new Date();
    const pedida = dto.startsAt || dto.starts_at;
    if (pedida) {
      const d = new Date(String(pedida).length === 10 ? `${pedida}T12:00:00-03:00` : pedida);
      if (isNaN(+d)) throw new BadRequestException('Fecha de inicio de vigencia inválida');
      if (d < hoy) throw new BadRequestException('La vigencia no puede empezar antes de hoy');
      if (+d - +hoy > 366 * 86400000) throw new BadRequestException('La vigencia puede empezar como máximo dentro de un año');
      if (d > desde) desde = d;
    }

    // Cobertura usada en esta receta: la principal, otra cargada o ninguna (particular)
    const extra = Array.isArray(paciente.coberturas_extra) ? paciente.coberturas_extra : [];
    const opciones = [
      ...(String(paciente.insurance_provider || '').trim() && !/^(particular|sin cobertura|ninguna)$/i.test(paciente.insurance_provider.trim())
        ? [{ nombre: paciente.insurance_provider, plan: paciente.insurance_plan, afiliado: paciente.insurance_number }] : []),
      ...extra.filter((c: any) => c?.nombre),
    ];
    let cobertura: any = opciones[0] || null;
    const cobPedida = dto.cobertura;
    if (cobPedida === null || cobPedida === 'particular' || cobPedida?.particular) cobertura = null;
    else if (cobPedida && typeof cobPedida === 'object' && cobPedida.nombre) {
      cobertura = opciones.find((c: any) => String(c.nombre).toLowerCase() === String(cobPedida.nombre).toLowerCase() && (!cobPedida.afiliado || String(c.afiliado || '') === String(cobPedida.afiliado))) || null;
      if (!cobertura) throw new BadRequestException('La cobertura elegida no está cargada en la ficha del paciente');
    }
    // CUIL del paciente (Res. 2214/2025): el indicado, el cargado o calculado con DNI + sexo
    const cuil = String(dto.patientCuil || dto.patient_cuil || paciente.cuil || cuilDesdeDni(paciente.dni, paciente.gender) || '').replace(/\D/g, '');
    if (!cuilValido(cuil)) {
      throw new BadRequestException('Indicá el CUIL del paciente (o cargá su sexo para calcularlo desde el DNI)');
    }
    if (!cuil.includes(String(paciente.dni).replace(/\D/g, '').padStart(8, '0'))) {
      throw new BadRequestException('El CUIL no corresponde al DNI del paciente');
    }

    const creada = await this.db.transaction(async (client) => {
      const diagnosis = dto.diagnosis;
      const diagnosisCode = dto.diagnosisCode || dto.diagnosis_code;
      const notes = dto.notes;

      const pedidos = Math.round(Number(dto.expiresInDays || dto.expires_in_days));
      const dias = Number.isFinite(pedidos) && pedidos >= 1 && pedidos <= 365 ? pedidos : 30;
      const expiresAt = new Date(desde);
      expiresAt.setDate(expiresAt.getDate() + dias);

      const rx = await client.query(
        `INSERT INTO prescriptions (
          doctor_id, patient_id, organization_id,
          diagnosis, diagnosis_code, expires_at, notes,
          starts_at, tipo, condicion_expendio, cobertura_nombre, cobertura_plan, cobertura_afiliado, segundo_factor, firma_v3
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,true)
        RETURNING *`,
        [doctorId, patientId, orgId, diagnosis, diagnosisCode || null,
         expiresAt.toISOString(), notes || null,
         desde.toISOString(), tipo, cond?.condicion || null, cobertura?.nombre || null, cobertura?.plan || null, cobertura?.afiliado || null, metodo2fa],
      );

      const rxId = rx.rows[0].id;
      // Enlace de retiro con token digital para el paciente (Res. 638/2026); las órdenes de prácticas no lo usan
      if (tipo === 'medicamento') await this.retiro.crear(rxId, client);
      // Auditoría en la misma transacción: si la receta queda guardada, el evento también (y viceversa)
      await this.registro.registrar({
        actorTipo: 'doctor', actorId: doctorId, accion: 'receta_emitida', recurso: 'receta', recursoId: rxId, ip: ctx.ip,
        detalle: { tipo, items: items.length, segundoFactor: metodo2fa, organizacion: orgId },
      }, client);

      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        await client.query(
          `INSERT INTO prescription_items (
            prescription_id, medication_name, generic_name, dosage, frequency,
            duration, quantity, instructions, pharmaceutical_form, presentation, sort_order, codigo
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [rxId,
           item.medicationName || item.medication_name || item.genericName || item.generic_name,
           // Nombre genérico obligatorio (Ley 25.649): si no viene, se usa el indicado
           item.genericName || item.generic_name || item.medicationName || item.medication_name,
           item.dosage || (tipo === 'practica' ? '' : null),
           item.frequency || (tipo === 'practica' ? '' : null),
           item.duration || null,
           item.quantity || null,
           item.instructions || null,
           item.pharmaceuticalForm || item.pharmaceutical_form || null,
           item.presentation || null,
           i,
           item.codigo ? String(item.codigo).slice(0, 40) : null],
        );
      }

      this.logger.log(`Prescription created: ${rxId} for patient ${patientId}`);
      return { ...rx.rows[0], items };
    });

    const segs = Number(dto.composeSeconds);
    const alertas = Array.isArray(dto.alertsAcknowledged) ? dto.alertsAcknowledged.slice(0, 30).map((a: any) => ({ nivel: String(a?.nivel || '').slice(0, 20), tipo: String(a?.tipo || '').slice(0, 20), texto: String(a?.texto || '').slice(0, 400) })) : null;
    await this.db.query(
      `UPDATE prescriptions SET patient_cuil = $2, compose_seconds = $3, alerts_acknowledged = $4 WHERE id = $1`,
      [creada.id, cuil, Number.isFinite(segs) && segs > 0 && segs < 6 * 3600 ? Math.round(segs) : null, alertas && alertas.length ? JSON.stringify(alertas) : null],
    );
    await this.db.query(`UPDATE patients SET cuil = $2 WHERE id = $1 AND COALESCE(cuil, '') = ''`, [patientId, cuil]).catch(() => undefined);

    // Firma electrónica y CUIR (después de confirmar la receta)
    const firma = await this.signing.firmar(creada.id).catch((e) => {
      this.logger.error(`No se pudo firmar la receta ${creada.id}: ${e.message}`);
      return null;
    });
    if (firma) await this.centralRepo.encolar(creada.id);
    this.registro.registrar({
      actorTipo: 'sistema', accion: 'receta_firmada', recurso: 'receta', recursoId: creada.id,
      detalle: { cuir: firma?.cuir, hash: firma?.hash, firmada: !!firma },
    });
    return { ...creada, cuir: firma?.cuir, content_hash: firma?.hash, firmada: !!firma };
  }

  /** Medicamentos que más receta el médico (con la dosis, frecuencia y duración que más usa) */
  async frecuentes(doctorId: string, limite = 12) {
    return this.db.queryMany(
      `WITH it AS (
         SELECT COALESCE(NULLIF(i.generic_name,''), i.medication_name) AS generico, i.medication_name, i.pharmaceutical_form,
                i.presentation, i.dosage, i.frequency, i.duration, i.quantity, i.instructions, rx.issued_at
           FROM prescription_items i JOIN prescriptions rx ON rx.id = i.prescription_id
          WHERE rx.doctor_id = $1 AND rx.issued_at > now() - interval '18 months'
       ), top AS (
         SELECT lower(generico) AS k, count(*) AS usos, max(issued_at) AS ultima FROM it GROUP BY 1 ORDER BY usos DESC, ultima DESC LIMIT $2
       )
       SELECT t.usos, x.* FROM top t
       JOIN LATERAL (
         SELECT generico, medication_name, pharmaceutical_form, presentation, dosage, frequency, duration, quantity, instructions,
                count(*) OVER (PARTITION BY dosage, frequency, duration) AS n
           FROM it WHERE lower(it.generico) = t.k ORDER BY n DESC, issued_at DESC LIMIT 1
       ) x ON true
       ORDER BY t.usos DESC, t.ultima DESC`,
      [doctorId, limite],
    );
  }

  /** Últimas recetas del paciente con sus medicamentos (para repetirlas) */
  async ultimasDelPaciente(orgId: string, patientId: string, limite = 6) {
    const rxs = await this.db.queryMany(
      `SELECT rx.id, rx.diagnosis, rx.diagnosis_code, rx.issued_at, rx.status, rx.expires_at,
              d.first_name || ' ' || d.last_name AS doctor_name
         FROM prescriptions rx JOIN doctors d ON d.id = rx.doctor_id
        WHERE rx.organization_id = $1 AND rx.patient_id = $2
        ORDER BY rx.issued_at DESC LIMIT $3`,
      [orgId, patientId, limite],
    );
    if (!rxs.length) return [];
    const items = await this.db.queryMany(
      `SELECT prescription_id, medication_name, generic_name, pharmaceutical_form, presentation, dosage, frequency, duration, quantity, instructions
         FROM prescription_items WHERE prescription_id = ANY($1::uuid[]) ORDER BY sort_order`,
      [rxs.map((r: any) => r.id)],
    );
    return rxs.map((r: any) => ({ ...r, items: items.filter((i: any) => i.prescription_id === r.id) }));
  }

  /** Tiempo promedio que le lleva al médico emitir una receta (últimos 90 días) */
  async metricas(doctorId: string) {
    return this.db.queryOne(
      `SELECT count(*)::int AS recetas,
              count(compose_seconds)::int AS medidas,
              round(avg(compose_seconds))::int AS segundos_promedio,
              percentile_cont(0.5) WITHIN GROUP (ORDER BY compose_seconds)::int AS segundos_mediana
         FROM prescriptions WHERE doctor_id = $1 AND issued_at > now() - interval '90 days'`,
      [doctorId],
    );
  }

  async cancel(orgId: string, id: string, quien?: { doctorId?: string; ip?: string; motivo?: string }) {
    const rx = await this.findById(orgId, id);
    if (['dispensed', 'partially_dispensed'].includes(rx.status)) throw new BadRequestException('La receta ya fue dispensada en una farmacia y no se puede anular');
    const r = await this.db.queryOne(
      `UPDATE prescriptions SET status = 'cancelled' WHERE id = $1 AND organization_id = $2 RETURNING *`,
      [id, orgId],
    );
    this.registro.registrar({ actorTipo: 'doctor', actorId: quien?.doctorId, accion: 'receta_anulada', recurso: 'receta', recursoId: id, ip: quien?.ip, detalle: { motivo: quien?.motivo || null, cuir: rx.cuir } });
    return r;
  }

  /** Para el registro de actividad: quién consultó o descargó la receta */
  consultada(id: string, actor: { tipo: 'doctor' | 'staff' | 'patient' | 'farmacia' | 'publico'; id?: string; ip?: string }, accion = 'receta_consultada', detalle?: any) {
    this.registro.registrar({ actorTipo: actor.tipo, actorId: actor.id, accion, recurso: 'receta', recursoId: id, ip: actor.ip, detalle });
  }

  /** Verificación pública por CUIR (de la receta o de un ítem): servicio 24/7 para farmacias y repositorios */
  async verificarPorCuir(cuir: string, ip?: string) {
    const c = String(cuir || '').replace(/\D/g, '');
    if (c.length < 16 || c.length > 45) throw new BadRequestException('CUIR inválido');
    const r = await this.db.queryOne(
      `SELECT rx.verification_code FROM prescriptions rx WHERE rx.cuir = $1
       UNION ALL SELECT rx.verification_code FROM prescription_items i JOIN prescriptions rx ON rx.id = i.prescription_id WHERE i.cuir = $1 LIMIT 1`, [c]);
    if (!r) throw new NotFoundException('No hay una receta con ese CUIR');
    const v = await this.verify(r.verification_code, false, undefined, { ip, via: 'cuir' });
    return { cuir: c, ...v };
  }

  /**
   * Verificación pública (QR / farmacia). Sin DNI muestra validez, médico y medicamentos; el diagnóstico,
   * las notas y el nombre completo solo si se informa el DNI del paciente.
   */
  async verify(code: string, interno = false, dni?: string, origen?: { ip?: string; via?: string }) {
    const rx = await this.db.queryOne(
      `SELECT rx.id, rx.organization_id, rx.cuir, rx.verification_code, rx.diagnosis, rx.diagnosis_code,
              d.license_type, d.medical_license_province, COALESCE(d.license_status, 'unverified') AS doctor_license_status,
              rx.issued_at, rx.starts_at, rx.tipo, rx.condicion_expendio, rx.cobertura_nombre, rx.cobertura_plan, rx.expires_at, rx.status, rx.notes,
              p.first_name || ' ' || p.last_name AS patient_name, p.dni AS patient_dni,
              d.first_name || ' ' || d.last_name AS doctor_name,
              d.medical_license, d.specialty,
              o.name AS org_name
       FROM prescriptions rx
       JOIN patients p ON p.id = rx.patient_id
       JOIN doctors d ON d.id = rx.doctor_id
       JOIN organizations o ON o.id = rx.organization_id
       WHERE rx.verification_code = $1`,
      [code],
    );
    if (!rx) throw new NotFoundException('Código de verificación inválido');

    const items = await this.db.queryMany(
      `SELECT medication_name, generic_name, dosage, frequency, duration, quantity,
              pharmaceutical_form, presentation, codigo, cuir
       FROM prescription_items WHERE prescription_id = (
         SELECT id FROM prescriptions WHERE verification_code = $1
       ) ORDER BY sort_order`,
      [code],
    );

    const firma = await this.signing.verificar(rx.id).catch(() => ({ firmada: false, valida: false, motivo: 'No se pudo verificar' }));
    const vencida = rx.expires_at && new Date(rx.expires_at) < new Date();
    const firmaDigital = await this.digital.verificarReceta(rx.id).catch(() => ({ firmada: false }));
    const dispensas = await this.db.queryMany(
      `SELECT d.created_at, ph.name AS farmacia, d.items FROM prescription_dispensations d JOIN pharmacies ph ON ph.id = d.pharmacy_id
       WHERE d.prescription_id = $1 ORDER BY d.created_at`, [rx.id]).catch(() => []);
    const noEmpezo = rx.starts_at && new Date(rx.starts_at) > new Date();
    const out: any = { ...rx, items, firma, firmaDigital, dispensas, vigente: ['active', 'partially_dispensed'].includes(rx.status) && !vencida && !noEmpezo, vigente_desde: rx.starts_at || rx.issued_at, todavia_no_vigente: !!noEmpezo, buscador_medicamentos: 'https://www.argentina.gob.ar/buscador-de-precios-de-medicamentos' };
    if (!interno) this.registro.registrar({ actorTipo: 'publico', accion: 'receta_verificada', recurso: 'receta', recursoId: rx.id, ip: origen?.ip, detalle: { via: origen?.via || 'codigo', conDni: !!dni } });
    const limpio = (x: any) => String(x || '').replace(/\D/g, '');
    out.dni_ok = !!dni && !!limpio(rx.patient_dni) && limpio(dni) === limpio(rx.patient_dni);
    if (!interno) {
      delete out.id; delete out.organization_id;
      if (!out.dni_ok) {
        delete out.diagnosis; delete out.diagnosis_code; delete out.notes;
        const partes = String(rx.patient_name || '').trim().split(/\s+/);
        out.patient_name = partes.map((w: string) => (w ? w[0] + '.' : '')).join(' ');
      }
    }
    delete out.patient_dni;
    return out;
  }
}
