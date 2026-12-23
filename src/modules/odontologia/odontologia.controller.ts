import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, NotFoundException, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { CurrentUser, OrgId } from '../../common/decorators/current-user.decorator';
import { AuthUser } from '../../common/guards/auth.guard';
import { DatabaseService } from '../../database/database.service';

const PIEZA = /^(1[1-8]|2[1-8]|3[1-8]|4[1-8]|5[1-5]|6[1-5]|7[1-5]|8[1-5])$/;
const ESTADOS = ['sano', 'ausente', 'extraccion', 'endodoncia', 'corona', 'implante', 'protesis', 'fractura'];
const MARCAS_CARA = ['caries', 'obt', 'obt_p', 'sel', 'sel_p'];
const CARAS = /^[OMDVLIP]{0,5}$/;

/** Odontología: odontograma y prestaciones (plan de tratamiento, presupuesto y realizadas). Solo profesionales y staff. */
@Injectable()
export class OdontologiaService {
  constructor(private db: DatabaseService) {}

  private async paciente(orgId: string, u: AuthUser, patientId: string) {
    if (u.userType === 'patient') throw new ForbiddenException();
    if (!orgId) throw new BadRequestException('Falta el consultorio');
    const p = await this.db.queryOne(`SELECT id FROM patients WHERE id = $1 AND organization_id = $2`, [patientId, orgId]);
    if (!p) throw new NotFoundException('Paciente no encontrado');
  }

  /** {"16": {"estado":"endodoncia","plan":true,"caras":{"O":"caries","M":"obt"}}} — plan = a realizar (rojo), si no existente (azul) */
  private limpiarPiezas(piezas: any) {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(piezas || {})) {
      if (!PIEZA.test(k) || !v || typeof v !== 'object') continue;
      const estado = ESTADOS.includes(String((v as any).estado)) ? String((v as any).estado) : 'sano';
      const caras: Record<string, string> = {};
      const c = (v as any).caras;
      if (c && typeof c === 'object' && !Array.isArray(c)) for (const [f, m] of Object.entries(c)) if (/^[OMDVL]$/.test(f) && MARCAS_CARA.includes(String(m))) caras[f] = String(m);
      const nota = String((v as any).nota || '').slice(0, 200);
      if (estado === 'sano' && !Object.keys(caras).length && !nota) continue;
      out[k] = { estado, caras, ...(estado !== 'sano' && (v as any).plan ? { plan: true } : {}), ...(nota ? { nota } : {}) };
    }
    return out;
  }

  async ver(orgId: string, u: AuthUser, patientId: string) {
    await this.paciente(orgId, u, patientId);
    const o = await this.db.queryOne<any>(`SELECT piezas, denticion, notas, updated_at FROM odontogramas WHERE patient_id = $1 AND organization_id = $2`, [patientId, orgId]);
    const prest = await this.db.queryMany<any>(
      `SELECT p.id, p.pieza, p.caras, p.prestacion, p.codigo, p.precio, p.estado, p.realizada_at, p.created_at, p.medical_record_id,
              d.first_name || ' ' || d.last_name AS profesional
         FROM prestaciones_odonto p LEFT JOIN doctors d ON d.id = p.doctor_id
        WHERE p.patient_id = $1 AND p.organization_id = $2 AND p.estado <> 'cancelada'
        ORDER BY (p.estado = 'pendiente') DESC, COALESCE(p.realizada_at, p.created_at) DESC LIMIT 300`, [patientId, orgId]);
    return { piezas: o?.piezas || {}, denticion: o?.denticion || 'adulto', notas: o?.notas || '', actualizado: o?.updated_at || null, prestaciones: prest };
  }

  async guardar(orgId: string, u: AuthUser, patientId: string, b: any) {
    await this.paciente(orgId, u, patientId);
    const piezas = this.limpiarPiezas(b?.piezas);
    const den = ['adulto', 'temporal', 'mixta'].includes(b?.denticion) ? b.denticion : 'adulto';
    await this.db.query(
      `INSERT INTO odontogramas (patient_id, organization_id, piezas, denticion, notas, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, now())
       ON CONFLICT (patient_id, organization_id) DO UPDATE SET piezas = EXCLUDED.piezas, denticion = EXCLUDED.denticion,
         notas = EXCLUDED.notas, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [patientId, orgId, JSON.stringify(piezas), den, String(b?.notas || '').slice(0, 2000) || null, u.doctorId]);
    const mr = b?.medicalRecordId && /^[0-9a-f-]{36}$/i.test(b.medicalRecordId) ? b.medicalRecordId : null;
    await this.db.query(`INSERT INTO odontograma_historial (patient_id, organization_id, piezas, medical_record_id, created_by) VALUES ($1, $2, $3, $4, $5)`,
      [patientId, orgId, JSON.stringify(piezas), mr, u.doctorId]);
    return { ok: true, piezas };
  }

  async agregar(orgId: string, u: AuthUser, patientId: string, b: any) {
    await this.paciente(orgId, u, patientId);
    const items = (Array.isArray(b?.items) ? b.items : [b]).slice(0, 50);
    const out = [];
    for (const it of items) {
      const prestacion = String(it?.prestacion || '').trim().slice(0, 200);
      if (!prestacion) continue;
      const pieza = it?.pieza && PIEZA.test(String(it.pieza)) ? String(it.pieza) : null;
      const caras = CARAS.test(String(it?.caras || '')) ? String(it?.caras || '') || null : null;
      const precio = it?.precio != null && it.precio !== '' && isFinite(+it.precio) ? Math.max(0, +it.precio) : null;
      const estado = it?.estado === 'realizada' ? 'realizada' : 'pendiente';
      const mr = it?.medicalRecordId && /^[0-9a-f-]{36}$/i.test(it.medicalRecordId) ? it.medicalRecordId : null;
      const r = await this.db.queryOne(
        `INSERT INTO prestaciones_odonto (organization_id, patient_id, doctor_id, medical_record_id, pieza, caras, prestacion, codigo, precio, estado, realizada_at, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, CASE WHEN $10 = 'realizada' THEN now() END, $11) RETURNING id`,
        [orgId, patientId, u.userType === 'doctor' ? u.doctorId : null, mr, pieza, caras, prestacion, String(it?.codigo || '').slice(0, 20) || null, precio, estado, u.doctorId]);
      out.push(r);
    }
    return { ok: true, creadas: out.length };
  }

  async cambiar(orgId: string, u: AuthUser, id: string, b: any) {
    if (u.userType === 'patient') throw new ForbiddenException();
    const sets: string[] = [], vals: any[] = [id, orgId];
    if (b?.estado && ['pendiente', 'realizada', 'cancelada'].includes(b.estado)) {
      vals.push(b.estado); sets.push(`estado = $${vals.length}`, `realizada_at = CASE WHEN $${vals.length} = 'realizada' THEN COALESCE(realizada_at, now()) ELSE NULL END`);
      if (b.estado === 'realizada' && u.userType === 'doctor') { vals.push(u.doctorId); sets.push(`doctor_id = COALESCE(doctor_id, $${vals.length})`); }
    }
    if (b?.precio !== undefined) { vals.push(b.precio === '' || b.precio == null ? null : Math.max(0, +b.precio || 0)); sets.push(`precio = $${vals.length}`); }
    if (b?.prestacion) { vals.push(String(b.prestacion).slice(0, 200)); sets.push(`prestacion = $${vals.length}`); }
    if (!sets.length) throw new BadRequestException('Nada para cambiar');
    const r = await this.db.queryOne(`UPDATE prestaciones_odonto SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 AND organization_id = $2 RETURNING id`, vals);
    if (!r) throw new NotFoundException('Prestación no encontrada');
    return { ok: true };
  }

  /** Presupuestos / tratamientos pendientes del consultorio */
  async pendientes(orgId: string, u: AuthUser) {
    if (u.userType === 'patient') throw new ForbiddenException();
    return this.db.queryMany(
      `SELECT pa.id AS patient_id, pa.first_name || ' ' || pa.last_name AS paciente, pa.phone,
              count(*)::int AS pendientes, COALESCE(sum(p.precio), 0)::numeric AS total, max(p.created_at) AS ultimo
         FROM prestaciones_odonto p JOIN patients pa ON pa.id = p.patient_id
        WHERE p.organization_id = $1 AND p.estado = 'pendiente'
        GROUP BY pa.id ORDER BY max(p.created_at) DESC LIMIT 200`, [orgId]);
  }
}

@Controller('api/v1/odontologia')
export class OdontologiaController {
  constructor(private s: OdontologiaService) {}

  @Get('pacientes/:id')
  ver(@OrgId() org: string, @CurrentUser() u: AuthUser, @Param('id') id: string) { return this.s.ver(org, u, id); }

  @Put('pacientes/:id/odontograma')
  guardar(@OrgId() org: string, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: any) { return this.s.guardar(org, u, id, b); }

  @Post('pacientes/:id/prestaciones')
  agregar(@OrgId() org: string, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: any) { return this.s.agregar(org, u, id, b); }

  @Patch('prestaciones/:id')
  cambiar(@OrgId() org: string, @CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: any) { return this.s.cambiar(org, u, id, b); }

  @Get('pendientes')
  pendientes(@OrgId() org: string, @CurrentUser() u: AuthUser) { return this.s.pendientes(org, u); }
}
