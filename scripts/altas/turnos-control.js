// SOLO LECTURA. Estado en Meta de las plantillas de seguimiento (sin números, cuentas ni datos personales).
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  await db.query('BEGIN TRANSACTION READ ONLY');
  const r = await db.query(`SELECT waba_id, pgp_sym_decrypt(token_enc, $1) AS token FROM doctor_whatsapp_accounts`, [process.env.ENCRYPTION_KEY]);
  let n = 0;
  for (const c of r.rows) {
    n++;
    const g = async (p) => (await fetch(`https://graph.facebook.com/v21.0/${p}`, { headers: { Authorization: `Bearer ${c.token}` } })).json();
    const t = await g(`${c.waba_id}/message_templates?fields=name,status,category,rejected_reason&limit=100`);
    if (t.error) console.log(`ALTA C${n} error codigo=${t.error.code}`);
    for (const x of t.data || []) console.log(`ALTA C${n} ${x.name} estado=${x.status} categoria=${x.category} motivo=${x.rejected_reason || '-'}`);
    const w = await g(`${c.waba_id}?fields=account_review_status,primary_funding_id`);
    console.log(`ALTA C${n} cuenta=${w.account_review_status || '-'} medioDePago=${w.error ? 'no_se_puede_ver' : w.primary_funding_id && w.primary_funding_id !== '0' ? 'si' : 'no'}`);
  }
  await db.query('ROLLBACK'); await db.end();
})().catch((e) => { console.log('ALTA error de consulta'); process.exit(1); });
