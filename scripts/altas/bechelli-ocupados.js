// Marca como ocupados los turnos que la Dra. Bechelli ya dio por WhatsApp (martes 15/12: 9:00 y 11:20).
// Usa un paciente "Turno ya reservado" para no inventar datos; ella lo reemplaza por el real desde el portal.
const { Pool } = require('pg');
const FECHA = '2026-12-15', HORAS = [['09:00', '09:30'], ['12:00', '12:30'], ['12:30', '13:00'], ['13:00', '13:30'], ['13:30', '14:00']];
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const d = (await db.query(`SELECT d.id, od.id od_id, od.organization_id org FROM doctors d JOIN organization_doctors od ON od.doctor_id = d.id AND od.is_owner
                              WHERE d.last_name ILIKE '%bechelli%' AND d.cuenta_eliminada_at IS NULL ORDER BY d.created_at DESC LIMIT 1`)).rows[0];
  if (!d) { console.log('ALTA no hay cuenta'); return db.end(); }
  let p = (await db.query(`SELECT id FROM patients WHERE organization_id = $1 AND first_name = 'Turno ya' AND last_name = 'reservado' LIMIT 1`, [d.org])).rows[0];
  if (!p) p = (await db.query(`INSERT INTO patients (organization_id, first_name, last_name) VALUES ($1, 'Turno ya', 'reservado') RETURNING id`, [d.org])).rows[0];
  // Los "Turno ya reservado" de ese día que ya no están en la lista se liberan
  const lib = await db.query(`UPDATE appointments SET status = 'cancelled', cancelled_at = NOW(), cancelled_reason = 'Liberado: ya no está ocupado'
                               WHERE org_doctor_id = $1 AND date = $2 AND patient_id = $3 AND status <> 'cancelled'
                                 AND to_char(start_time, 'HH24:MI') <> ALL($4) RETURNING to_char(start_time, 'HH24:MI') h`,
                              [d.od_id, FECHA, p.id, HORAS.map((x) => x[0])]);
  for (const r of lib.rows) console.log(`ALTA ${r.h} liberado`);
  for (const [ini, fin] of HORAS) {
    const ya = (await db.query(`SELECT 1 FROM appointments WHERE org_doctor_id = $1 AND date = $2 AND start_time = $3::time AND status <> 'cancelled'`, [d.od_id, FECHA, ini])).rowCount;
    if (ya) {
      await db.query(`UPDATE appointments SET end_time = $4::time WHERE org_doctor_id = $1 AND date = $2 AND start_time = $3::time AND patient_id = $5 AND status <> 'cancelled'`, [d.od_id, FECHA, ini, fin, p.id]);
      console.log(`ALTA ${ini}–${fin} ocupado`); continue;
    }
    await db.query(`INSERT INTO appointments (organization_id, org_doctor_id, patient_id, date, start_time, end_time, status, reason, created_by_type)
                    VALUES ($1, $2, $3, $4, $5::time, $6::time, 'confirmed', 'Reservado por WhatsApp', 'doctor')`, [d.org, d.od_id, p.id, FECHA, ini, fin]);
    console.log(`ALTA ${ini}–${fin} marcado como ocupado`);
  }
  const r = await fetch(`http://127.0.0.1:${process.env.PORT || 3000}/api/v1/public/booking/antonella-bechelli/slots?date=${FECHA}`);
  const j = await r.json().catch(() => []);
  const arr = Array.isArray(j) ? j : [];
  console.log(`ALTA link ${FECHA}: libres ${arr.filter((x) => x.isAvailable).map((x) => x.startTime.slice(0, 5)).join(' ')} | ocupados ${arr.filter((x) => !x.isAvailable).map((x) => x.startTime.slice(0, 5)).join(' ')}`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
