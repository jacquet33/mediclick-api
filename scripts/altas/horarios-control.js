// SOLO LECTURA: horarios de atención y agenda online de la Dra. Sin datos de pacientes.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  await db.query('BEGIN TRANSACTION READ ONLY');
  const od = (await db.query(`SELECT od.id FROM doctors d JOIN organization_doctors od ON od.doctor_id = d.id WHERE d.last_name ILIKE '%bechelli%' LIMIT 1`)).rows[0].id;
  const h = (await db.query('SELECT * FROM doctor_schedules WHERE org_doctor_id = $1', [od])).rows;
  for (const x of h) console.log('ALTA horario ' + Object.entries(x).filter(([k]) => /day|time|slot|active|duration|minutes|updated/.test(k)).map(([k, v]) => k + '=' + (v instanceof Date ? v.toISOString() : v)).join(' '));
  const e = (await db.query('SELECT count(*)::int n FROM schedule_exceptions WHERE org_doctor_id = $1', [od])).rows[0].n;
  const b = (await db.query('SELECT is_enabled, booking_mode, updated_at FROM booking_settings WHERE org_doctor_id = $1', [od])).rows[0];
  console.log('ALTA horarios=' + h.length + ' excepciones=' + e + ' reservas_online=' + b?.is_enabled + ' modo=' + b?.booking_mode + ' ultima_modificacion=' + b?.updated_at?.toISOString());
  await db.query('ROLLBACK'); await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
