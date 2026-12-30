import { ForbiddenException } from '@nestjs/common';

type Db = { queryOne: <T = any>(q: string, p?: any[]) => Promise<T | null> };
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const ES_UUID = new RegExp(`^${UUID}$`, 'i');

/** Médicos que maneja una secretaria en ese consultorio. null = todos. */
export async function medicosDeSecretaria(db: Db, orgId: string, staffId: string): Promise<string[] | null> {
  const r = await db.queryOne<{ m: string[] | null }>(
    `SELECT medicos_asignados AS m FROM organization_members WHERE organization_id = $1 AND staff_id = $2 AND is_active = true`, [orgId, staffId]);
  return r ? r.m : [];
}

/** Rutas con el id de algo que es de un médico: cómo llegar a ese médico */
const DUENOS: [RegExp, string][] = [
  [new RegExp(`/(?:appointments|booking/appointments|reminders/whatsapp|seguimiento/turno)/(${UUID})(?:/|$)`, 'i'), 'appointments'],
  [new RegExp(`/waitlist/(${UUID})(?:/|$)`, 'i'), 'waitlist'],
  [new RegExp(`/booking/requests/(${UUID})(?:/|$)`, 'i'), 'booking_requests'],
  [new RegExp(`/schedules/exceptions/(${UUID})(?:/|$)`, 'i'), 'schedule_exceptions'],
];

/**
 * Una secretaria asignada a ciertos médicos no puede ver ni tocar la agenda de los demás, aunque arme el pedido a mano.
 * Se controla en un solo lugar (el guard): por médico indicado en el pedido y por dueño del turno, reserva o entrada.
 */
export async function exigirMedicoAsignado(db: Db, medicos: string[], path: string, query: any, body: any) {
  const no = () => { throw new ForbiddenException('Ese médico no está entre los que tenés asignados'); };
  for (const v of [query?.doctor_id, query?.doctorId, body?.doctorId, body?.doctor_id]) if (v && !medicos.includes(String(v))) no();
  const buscar: [string, string][] = [];
  for (const [re, tabla] of DUENOS) { const m = path.match(re); if (m) buscar.push([tabla, m[1]]); }
  for (const v of [query?.appointmentId, query?.appointment_id, body?.appointmentId, body?.appointment_id]) if (v && ES_UUID.test(String(v))) buscar.push(['appointments', String(v)]);
  for (const [tabla, id] of buscar) {
    const r = await db.queryOne<{ d: string }>(
      `SELECT od.doctor_id AS d FROM ${tabla} t JOIN organization_doctors od ON od.id = t.org_doctor_id WHERE t.id = $1`, [id]);
    if (r && !medicos.includes(r.d)) no();
  }
}
