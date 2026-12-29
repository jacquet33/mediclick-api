// SOLO LECTURA. Control después de publicar: cantidades y estado de la plantilla en Meta. Sin datos personales.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  await db.query('BEGIN TRANSACTION READ ONLY');
  for (const t of ['patients', 'appointments', 'medical_records']) console.log(`ALTA filas_${t}=${(await db.query(`SELECT count(*)::int n FROM ${t}`)).rows[0].n}`);
  for (const c of (await db.query(`SELECT waba_id, pgp_sym_decrypt(token_enc, $1) t FROM doctor_whatsapp_accounts`, [process.env.ENCRYPTION_KEY])).rows) {
    const j = await (await fetch(`https://graph.facebook.com/v21.0/${c.waba_id}/message_templates?name=turno_finalizado_indicaciones&fields=name,status,category,rejected_reason`, { headers: { Authorization: `Bearer ${c.t}` } })).json();
    console.log(`ALTA plantilla ${(j.data || []).map((x) => `${x.name} estado=${x.status} categoria=${x.category} motivo=${x.rejected_reason || '-'}`).join(' ') || 'todavia_no'}`);
  }
  await db.query('ROLLBACK'); await db.end();
})().catch(() => { console.log('ALTA error de consulta'); process.exit(1); });
