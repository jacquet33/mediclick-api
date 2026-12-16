// Bechelli: cancela (no borra) el turno del martes 29/12/2026 a las 13:30 recién agregado. No envía mensajes al paciente.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const r = (await db.query(`
    SELECT a.id, a.status, a.created_by_type cb, a.created_at FROM appointments a
      JOIN organization_doctors od ON od.id = a.org_doctor_id JOIN doctors d ON d.id = od.doctor_id
     WHERE d.last_name ILIKE '%bechelli%' AND a.date = '2026-12-29' AND a.start_time = '13:30' AND a.status NOT IN ('cancelled')`)).rows;
  if (r.length !== 1) { console.log(`ALTA encontré ${r.length} turnos activos el 29/12 a las 13:30; no toco nada`); return db.end(); }
  await db.query(`UPDATE appointments SET status = 'cancelled', cancelled_at = now(), cancellation_reason = 'Cancelado por el administrador a pedido del consultorio' WHERE id = $1`, [r[0].id])
    .catch(async () => db.query(`UPDATE appointments SET status = 'cancelled' WHERE id = $1`, [r[0].id]));
  console.log(`ALTA turno 29/12 13:30 cancelado (estaba ${r[0].status}, cargado por ${r[0].cb} ${new Date(r[0].created_at).toISOString().slice(0, 16)}Z). No se avisó al paciente.`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
