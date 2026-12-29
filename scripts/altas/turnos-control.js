// SOLO LECTURA. Sin nombres ni contenido: solo cuántas consultas se guardaron, a qué hora y qué secciones tienen texto.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  await db.query('BEGIN TRANSACTION READ ONLY');
  const f = (c) => `to_char(${c} AT TIME ZONE 'America/Argentina/Buenos_Aires','DD/MM HH24:MI')`;
  const G = `(SELECT od.organization_id FROM organization_doctors od JOIN doctors d ON d.id = od.doctor_id WHERE d.last_name ILIKE '%bechelli%')`;
  const C = ['present_illness','personal_history','habits','systems_review','other_symptoms','physical_exam','findings','treatment_plan','instructions','follow_up','prevention','private_notes'];
  const r = await db.query(`SELECT dense_rank() OVER (ORDER BY patient_id) p, ${f('created_at')} c, ${f('updated_at')} u, version v, deleted_at IS NOT NULL anu, appointment_id IS NOT NULL t,
     concat_ws(',', ${C.map((c) => `CASE WHEN length(trim(${c})) > 0 THEN '${c}' END`).join(',')}, CASE WHEN cardinality(lab_orders) > 0 THEN 'lab_orders' END, CASE WHEN cardinality(imaging_orders) > 0 THEN 'imaging_orders' END, CASE WHEN cardinality(referrals) > 0 THEN 'referrals' END, CASE WHEN jsonb_array_length(COALESCE(secondary_diagnoses,'[]'::jsonb)) > 0 THEN 'secondary' END) s
     FROM medical_records WHERE organization_id IN ${G} ORDER BY created_at DESC LIMIT 25`);
  console.log(`ALTA ahora=${(await db.query(`SELECT ${f('now()')} t`)).rows[0].t} consultas=${r.rowCount}`);
  for (const x of r.rows) console.log(`ALTA P${x.p} guardada=${x.c} modificada=${x.u} v=${x.v} anulada=${x.anu} conTurno=${x.t} secciones=${x.s || '-'}`);
  const d = await db.query(`SELECT count(*)::int n FROM (SELECT 1 FROM patients WHERE organization_id IN ${G} AND is_active GROUP BY lower(trim(first_name)), lower(trim(last_name)) HAVING count(*) > 1) x`);
  const e = await db.query(`SELECT count(*)::int n FROM patients WHERE organization_id IN ${G} AND is_active`);
  const h = await db.query(`SELECT a.status::text s, count(*)::int n, count(m.id)::int hc FROM appointments a LEFT JOIN medical_records m ON m.appointment_id = a.id WHERE a.organization_id IN ${G} AND a.date = (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date GROUP BY 1`);
  console.log(`ALTA pacientes=${e.rows[0].n} nombres_repetidos=${d.rows[0].n}`);
  for (const x of h.rows) console.log(`ALTA turnos_hoy ${x.s}=${x.n} con_historia=${x.hc}`);
  await db.query('ROLLBACK'); await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
