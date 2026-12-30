import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { cifrar, descifrar } from '../../common/cifrado';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (v: any, que: string) => { if (!UUID.test(String(v || ''))) throw new BadRequestException(`Falta ${que}`); return String(v); };

/** Consultas a medio escribir. Siempre se filtra por quien la escribe Y su consultorio: nadie más las ve. */
@Injectable()
export class BorradorService {
  constructor(private db: DatabaseService) {}

  async listar(orgId: string, doctorId: string, patientId?: string) {
    if (patientId) id(patientId, 'el paciente');
    const filas = await this.db.queryMany<any>(
      `SELECT b.id, b.patient_id, b.appointment_id, b.created_at, b.updated_at, b.datos_cifrados,
              p.first_name || ' ' || p.last_name AS paciente
         FROM historia_borradores b JOIN patients p ON p.id = b.patient_id AND p.organization_id = b.organization_id
        WHERE b.doctor_id = $1 AND b.organization_id = $2 AND b.cerrado_at IS NULL AND ($3::uuid IS NULL OR b.patient_id = $3)
        ORDER BY b.created_at DESC LIMIT 200`, [doctorId, orgId, patientId || null]);
    return filas.map(({ datos_cifrados, ...f }) => {
      let d: any = {};
      try { d = JSON.parse(descifrar(datos_cifrados)); } catch { /* se lista igual, sin el motivo */ }
      return { ...f, motivo: String(d.chiefComplaint || '').slice(0, 140), falta: [!String(d.chiefComplaint || '').trim() && 'motivo', !String(d.diagnosis || '').trim() && 'diagnóstico'].filter(Boolean) };
    });
  }

  async leer(orgId: string, doctorId: string, bid: string) {
    const f = await this.db.queryOne<any>(
      `SELECT id, patient_id, appointment_id, rev, created_at, updated_at, datos_cifrados FROM historia_borradores
        WHERE id = $1 AND doctor_id = $2 AND organization_id = $3 AND cerrado_at IS NULL`, [id(bid, 'el borrador'), doctorId, orgId]);
    if (!f) throw new NotFoundException('Esa consulta ya se completó o se descartó');
    const { datos_cifrados, ...r } = f;
    return { ...r, datos: JSON.parse(descifrar(datos_cifrados)) };
  }

  /**
   * Guarda lo escrito hasta ahora. Si la misma consulta se está escribiendo en otra pantalla, o ya se cerró, no pisa nada:
   * responde { conflicto: true } y la pantalla sigue en un borrador aparte.
   */
  async guardar(orgId: string, doctorId: string, bid: string, b: any) {
    id(bid, 'el borrador'); id(b?.patientId, 'el paciente');
    const sesion = String(b.sesion || '').slice(0, 64);
    if (!sesion || !b.datos || typeof b.datos !== 'object' || Array.isArray(b.datos)) throw new BadRequestException('Faltan datos del borrador');
    const texto = JSON.stringify(b.datos);
    if (texto.length > 300_000) throw new BadRequestException('La consulta es demasiado larga para guardarla como borrador');
    const pac = await this.db.queryOne(`SELECT id FROM patients WHERE id = $1 AND organization_id = $2`, [b.patientId, orgId]);
    if (!pac) throw new NotFoundException('Paciente no encontrado');
    if (b.appointmentId) {
      const t = await this.db.queryOne(`SELECT id FROM appointments WHERE id = $1 AND organization_id = $2 AND patient_id = $3`, [id(b.appointmentId, 'el turno'), orgId, b.patientId]);
      if (!t) throw new NotFoundException('Ese turno no es de este paciente');
    }
    const r = await this.db.queryOne<any>(
      `INSERT INTO historia_borradores AS h (id, organization_id, doctor_id, patient_id, appointment_id, datos_cifrados, sesion, n)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$9)
       ON CONFLICT (id) DO UPDATE SET datos_cifrados = EXCLUDED.datos_cifrados, sesion = EXCLUDED.sesion, n = EXCLUDED.n, rev = h.rev + 1, updated_at = now()
         WHERE h.doctor_id = $3 AND h.organization_id = $2 AND h.patient_id = $4 AND h.cerrado_at IS NULL AND ((h.sesion = $7 AND h.n < $9) OR (h.sesion <> $7 AND h.rev = $8))
       RETURNING rev, created_at, updated_at`,
      [bid, orgId, doctorId, b.patientId, b.appointmentId || null, cifrar(texto), sesion, Number(b.rev) || 0, Number(b.n) || 0]);
    if (r) return r;
    // Un guardado de esta misma pantalla que llegó tarde, después de otro más nuevo: vale el más nuevo
    return (await this.db.queryOne<any>(
      `SELECT rev, created_at, updated_at FROM historia_borradores WHERE id = $1 AND doctor_id = $2 AND organization_id = $3 AND patient_id = $4 AND sesion = $5 AND cerrado_at IS NULL`,
      [bid, doctorId, orgId, b.patientId, sesion])) || { conflicto: true };
  }

  async descartar(orgId: string, doctorId: string, bid: string) {
    await this.db.query(
      `UPDATE historia_borradores SET cerrado_at = now(), datos_cifrados = NULL, updated_at = now()
        WHERE id = $1 AND doctor_id = $2 AND organization_id = $3 AND cerrado_at IS NULL`, [id(bid, 'el borrador'), doctorId, orgId]);
    return { ok: true };
  }
}
