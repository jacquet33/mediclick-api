// Marca como ocupado el martes 22/12 13:30–14:00 de la Dra. Bechelli. No libera ni toca otros turnos.
const { Pool } = require('pg');
const FECHA = '2026-12-22', INI = '13:30', FIN = '14:00';
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const d = (await db.query(`SELECT d.id, od.id od_id, od.organization_id org FROM doctors d JOIN organization_doctors od ON od.doctor_id = d.id AND od.is_owner
                              WHERE d.last_name ILIKE '%bechelli%' AND d.cuenta_eliminada_at IS NULL ORDER BY d.created_at DESC LIMIT 1`)).rows[0];
  if (!d) { console.log('ALTA no hay cuenta'); return db.end(); }
  const ya = (await db.query(`SELECT to_char(start_time,'HH24:MI') h, status::text s FROM appointments WHERE org_doctor_id = $1 AND date = $2
                               AND start_time < $4::time AND end_time > $3::time AND status <> 'cancelled'`, [d.od_id, FECHA, INI, FIN])).rows;
  if (ya.length) { console.log(`ALTA ya hay turno en ese horario: ${ya.map((x) => x.h + ' ' + x.s).join(', ')} (no se tocó)`); }
  else {
    let p = (await db.query(`SELECT id FROM patients WHERE organization_id = $1 AND first_name = 'Turno ya' AND last_name = 'reservado' LIMIT 1`, [d.org])).rows[0];
    if (!p) p = (await db.query(`INSERT INTO patients (organization_id, first_name, last_name) VALUES ($1, 'Turno ya', 'reservado') RETURNING id`, [d.org])).rows[0];
    await db.query(`INSERT INTO appointments (organization_id, org_doctor_id, patient_id, date, start_time, end_time, status, reason, created_by_type)
                    VALUES ($1, $2, $3, $4, $5::time, $6::time, 'confirmed', 'Reservado por WhatsApp', 'doctor')`, [d.org, d.od_id, p.id, FECHA, INI, FIN]);
    console.log(`ALTA ${FECHA} ${INI}–${FIN} marcado como ocupado`);
  }
  const r = await fetch(`http://127.0.0.1:${process.env.PORT || 3000}/api/v1/public/booking/antonella-bechelli/slots?date=${FECHA}`);
  const j = await r.json().catch(() => []); const arr = Array.isArray(j) ? j : [];
  console.log(`ALTA link ${FECHA}: libres ${arr.filter((x) => x.isAvailable).map((x) => x.startTime.slice(0, 5)).join(' ') || '-'} | ocupados ${arr.filter((x) => !x.isAvailable).map((x) => x.startTime.slice(0, 5)).join(' ') || '-'}`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
