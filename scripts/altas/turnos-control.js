// SOLO LECTURA. Integridad general: cantidades y cruces entre consultorios o pacientes. Sin datos personales.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  await db.query('BEGIN TRANSACTION READ ONLY');
  const n = async (t, q) => { try { await db.query('SAVEPOINT s'); console.log(`ALTA ${t}=${(await db.query(q)).rows[0].n}`); } catch (e) { await db.query('ROLLBACK TO s'); console.log(`ALTA ${t}=no_aplica`); } };
  for (const t of ['doctors', 'organizations', 'patients', 'appointments', 'medical_records', 'patient_documents', 'whatsapp_events', 'audit_logs']) await n('filas_' + t, `SELECT count(*)::int n FROM ${t}`);
  for (const t of ['medical_records', 'appointments', 'prescriptions', 'patient_documents', 'consulta_seguimientos'])
    await n('cruce_consultorio_' + t, `SELECT count(*)::int n FROM ${t} x JOIN patients p ON p.id = x.patient_id WHERE p.organization_id <> x.organization_id`);
  for (const t of ['medical_records', 'consulta_seguimientos']) await n('cruce_paciente_turno_' + t, `SELECT count(*)::int n FROM ${t} x JOIN appointments a ON a.id = x.appointment_id WHERE a.patient_id <> x.patient_id`);
  await n('turno_de_medico_de_otro_consultorio', `SELECT count(*)::int n FROM appointments a JOIN organization_doctors od ON od.id = a.org_doctor_id WHERE od.organization_id <> a.organization_id`);
  await n('receta_con_historia_de_otro', `SELECT count(*)::int n FROM prescriptions x JOIN medical_records m ON m.id = x.medical_record_id WHERE m.patient_id <> x.patient_id`);
  await n('base_MB', `SELECT (pg_database_size(current_database())/1048576)::int n`);
  await n('version_pg', `SELECT current_setting('server_version_num')::int n`);
  const k = await db.query(`SELECT conrelid::regclass::text t, conname, confdeltype d FROM pg_constraint WHERE contype='f' AND confrelid='patients'::regclass AND conrelid::regclass::text IN ('medical_records','patient_auth','consulta_seguimientos','appointments','prescriptions')`);
  for (const x of k.rows) console.log(`ALTA fk ${x.t} ${x.conname} al_borrar=${x.d}`);
  await db.query('ROLLBACK'); await db.end();
})().catch(() => { console.log('ALTA error de consulta'); process.exit(1); });
