// Agrega UN turno ficticio a la cuenta de revisión de Apple. No borra ni modifica nada. Si algo no es ficticio, no hace nada.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const FECHA = '2026-12-30';
  await db.query('BEGIN');
  try {
    const c = (await db.query(`SELECT d.id, od.id od, od.organization_id org FROM doctors d JOIN organization_doctors od ON od.doctor_id = d.id AND od.is_owner
      JOIN organizations o ON o.id = od.organization_id WHERE d.email = 'test.apple@tusrecetasmed.com' AND d.last_name = 'Apple' AND o.name = 'Consultorio de prueba (revisión)'`)).rows;
    if (c.length !== 1) throw new Error('la cuenta de prueba no es la esperada');
    const { id, od, org } = c[0];
    const p = (await db.query(`SELECT id, dni, phone, email FROM patients WHERE organization_id = $1 ORDER BY dni`, [org])).rows;
    if (!p.length || p.some((x) => !/^990000/.test(x.dni || '') || x.phone || x.email)) throw new Error('hay pacientes no ficticios o con contacto');
    const cuenta = async () => (await db.query(`SELECT count(*) FILTER (WHERE organization_id = $1)::int demo, count(*) FILTER (WHERE organization_id <> $1)::int otros FROM appointments`, [org])).rows[0];
    const antes = await cuenta();
    const ya = (await db.query(`SELECT 1 FROM appointments WHERE org_doctor_id = $1 AND date >= $2 AND status <> 'cancelled'`, [od, FECHA])).rowCount;
    if (ya) throw new Error('ya tiene un turno proximo');
    const r = await db.query(`INSERT INTO appointments (organization_id, org_doctor_id, patient_id, date, start_time, end_time, status, reason, is_first_visit, is_online, created_by_type, created_by_id)
      VALUES ($1, $2, $3, $4, '10:00', '10:30', 'confirmed', 'Control', false, false, 'doctor', $5)`, [org, od, p[0].id, FECHA, id]);
    const desp = await cuenta();
    if (r.rowCount !== 1 || desp.demo !== antes.demo + 1 || desp.otros !== antes.otros) throw new Error('el control no coincide');
    await db.query('COMMIT');
    console.log(`ALTA turno cargado ${FECHA} 10:00 · demo ${antes.demo}->${desp.demo} · otros consultorios ${antes.otros}->${desp.otros}`);
  } catch (e) { await db.query('ROLLBACK'); console.log('ALTA no se cargo nada:', String(e.message).slice(0, 150)); process.exitCode = 1; }
  await db.end();
})();
