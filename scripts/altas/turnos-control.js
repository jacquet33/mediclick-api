// SOLO LECTURA. Control después de publicar: cantidades, cruces, candados y plantilla de Meta. Sin datos personales.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  await db.query('BEGIN TRANSACTION READ ONLY');
  for (const t of ['doctors', 'patients', 'appointments', 'medical_records', 'patient_documents', 'prescriptions']) console.log(`ALTA filas_${t}=${(await db.query(`SELECT count(*)::int n FROM ${t}`)).rows[0].n}`);
  for (const t of ['medical_records', 'appointments', 'patient_documents']) console.log(`ALTA cruce_${t}=${(await db.query(`SELECT count(*)::int n FROM ${t} x JOIN patients p ON p.id = x.patient_id WHERE p.organization_id <> x.organization_id`)).rows[0].n}`);
  for (const x of (await db.query(`SELECT conname, convalidated v FROM pg_constraint WHERE conname ~ '(paciente_consultorio|turno_paciente|consulta_paciente)_fk$'`)).rows) console.log(`ALTA candado ${x.conname} validado=${x.v}`);
  for (const x of (await db.query(`SELECT filename FROM schema_migrations WHERE filename ~ '^07[2-9]'`)).rows) console.log(`ALTA migracion ${x.filename}`);
  const f = (await db.query(`SELECT count(*)::int n FROM appointments WHERE date >= (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date AND status IN ('confirmed','pending')`)).rows[0]; console.log(`ALTA turnos_por_venir=${f.n}`);
  for (const c of (await db.query(`SELECT waba_id, pgp_sym_decrypt(token_enc, $1) t FROM doctor_whatsapp_accounts`, [process.env.ENCRYPTION_KEY])).rows) {
    const j = await (await fetch(`https://graph.facebook.com/v21.0/${c.waba_id}/message_templates?name=indicaciones_turno&fields=name,status,category,rejected_reason`, { headers: { Authorization: `Bearer ${c.t}` } })).json();
    console.log(`ALTA plantilla ${(j.data || []).map((x) => `${x.name} estado=${x.status} categoria=${x.category} motivo=${x.rejected_reason || '-'}`).join(' ') || 'todavia_no'}`);
  }
  await db.query('ROLLBACK'); await db.end();
})().catch(() => { console.log('ALTA error de consulta'); process.exit(1); });
