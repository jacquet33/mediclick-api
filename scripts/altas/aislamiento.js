// SOLO LECTURA: busca datos cruzados entre consultorios. Imprime solo nombres de tabla y cantidades.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  await db.query('BEGIN TRANSACTION READ ONLY');
  const n = async (q, p) => (await db.query(q, p)).rows[0].n;
  const cols = (await db.query(`SELECT c.table_name t, array_agg(c.column_name::text) cs FROM information_schema.columns c
    JOIN information_schema.tables b ON b.table_name = c.table_name AND b.table_schema = 'public' AND b.table_type = 'BASE TABLE'
    WHERE c.table_schema = 'public' GROUP BY 1 ORDER BY 1`)).rows;
  let malas = 0, rev = 0;
  const ver = async (nombre, q) => { try { const x = await n(q); rev++; if (x) { malas += x; console.log(`ALTA CRUCE ${nombre}=${x}`); } } catch (e) { console.log(`ALTA no se pudo ${nombre}: ${String(e.message).slice(0, 80)}`); await db.query('ROLLBACK'); await db.query('BEGIN TRANSACTION READ ONLY'); } };
  for (const { t, cs } of cols) {
    const h = (c) => cs.includes(c);
    if (h('patient_id') && h('organization_id')) await ver(`${t}.paciente`, `SELECT count(*)::int n FROM "${t}" x JOIN patients p ON p.id::text = x.patient_id::text WHERE p.organization_id <> x.organization_id`);
    if (h('org_doctor_id') && h('organization_id')) await ver(`${t}.medico`, `SELECT count(*)::int n FROM "${t}" x JOIN organization_doctors od ON od.id = x.org_doctor_id WHERE od.organization_id <> x.organization_id`);
    if (h('patient_id') && h('org_doctor_id') && !h('organization_id')) await ver(`${t}.pac_med`, `SELECT count(*)::int n FROM "${t}" x JOIN patients p ON p.id::text = x.patient_id::text JOIN organization_doctors od ON od.id = x.org_doctor_id WHERE od.organization_id <> p.organization_id`);
    if (h('doctor_id') && h('organization_id') && h('patient_id')) await ver(`${t}.medico_ajeno`, `SELECT count(*)::int n FROM "${t}" x WHERE x.doctor_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM organization_doctors od WHERE od.organization_id = x.organization_id AND od.doctor_id::text = x.doctor_id::text)`);
    if (h('appointment_id') && h('organization_id')) await ver(`${t}.turno`, `SELECT count(*)::int n FROM "${t}" x JOIN appointments a ON a.id = x.appointment_id WHERE a.organization_id <> x.organization_id`);
  }
  await ver('patients.medico_principal', `SELECT count(*)::int n FROM patients p WHERE p.primary_doctor_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM organization_doctors od WHERE od.organization_id = p.organization_id AND od.doctor_id = p.primary_doctor_id)`);
  console.log(`ALTA controles=${rev} filas_cruzadas=${malas}`);
  console.log(`ALTA consultorios_con_varios_medicos=${await n(`SELECT count(*)::int n FROM (SELECT organization_id FROM organization_doctors WHERE is_active GROUP BY 1 HAVING count(*) > 1) z`)}`);
  console.log(`ALTA cuenta_apple: consultorios=${await n(`SELECT count(*)::int n FROM organization_doctors od JOIN doctors d ON d.id = od.doctor_id WHERE d.email = 'test.apple@tusrecetasmed.com' AND od.is_active`)} pacientes=${await n(`SELECT count(*)::int n FROM patients p WHERE p.organization_id IN (SELECT od.organization_id FROM organization_doctors od JOIN doctors d ON d.id = od.doctor_id WHERE d.email = 'test.apple@tusrecetasmed.com')`)}`);
  await db.query('ROLLBACK'); await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
