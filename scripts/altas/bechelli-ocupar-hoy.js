// Marca como ocupados todos los horarios libres de HOY de la Dra. Bechelli. No toca los turnos existentes.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const FECHA = (await db.query(`SELECT to_char(now() AT TIME ZONE 'America/Argentina/Buenos_Aires','YYYY-MM-DD') f`)).rows[0].f;
  const d = (await db.query(`SELECT d.id, od.id od_id, od.organization_id org FROM doctors d JOIN organization_doctors od ON od.doctor_id = d.id AND od.is_owner
                              WHERE d.last_name ILIKE '%bechelli%' AND d.cuenta_eliminada_at IS NULL ORDER BY d.created_at DESC LIMIT 1`)).rows[0];
  const url = `http://127.0.0.1:${process.env.PORT || 3000}/api/v1/public/booking/antonella-bechelli/slots?date=${FECHA}`;
  const slots = await (await fetch(url)).json().catch(() => []);
  const libres = (Array.isArray(slots) ? slots : []).filter((x) => x.isAvailable);
  let p = (await db.query(`SELECT id FROM patients WHERE organization_id = $1 AND first_name = 'Turno ya' AND last_name = 'reservado' LIMIT 1`, [d.org])).rows[0];
  if (!p && libres.length) p = (await db.query(`INSERT INTO patients (organization_id, first_name, last_name) VALUES ($1, 'Turno ya', 'reservado') RETURNING id`, [d.org])).rows[0];
  for (const s of libres) {
    await db.query(`INSERT INTO appointments (organization_id, org_doctor_id, patient_id, date, start_time, end_time, status, reason, created_by_type)
                    VALUES ($1, $2, $3, $4, $5::time, $6::time, 'confirmed', 'Reservado por WhatsApp', 'doctor')`,
      [d.org, d.od_id, p.id, FECHA, s.startTime.slice(0, 5), s.endTime.slice(0, 5)]);
  }
  console.log(`ALTA ${FECHA}: ocupados ${libres.length} horarios libres: ${libres.map((s) => s.startTime.slice(0, 5)).join(' ') || '-'}`);
  const r2 = await (await fetch(url)).json().catch(() => []);
  console.log(`ALTA link ahora: libres ${(Array.isArray(r2) ? r2 : []).filter((x) => x.isAvailable).map((x) => x.startTime.slice(0, 5)).join(' ') || 'ninguno'}`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
