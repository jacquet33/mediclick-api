// Diagnóstico (solo lectura): en qué portfolio de Meta quedó la cuenta de WhatsApp de la Dra. Bechelli y si tiene medio de pago.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const c = (await db.query(`SELECT w.waba_id, pgp_sym_decrypt(w.token_enc, $1) AS token FROM doctor_whatsapp_accounts w JOIN doctors d ON d.id = w.doctor_id
                              WHERE d.last_name ILIKE '%bechelli%' LIMIT 1`, [process.env.ENCRYPTION_KEY])).rows[0];
  if (!c) { console.log('ALTA no hay cuenta conectada'); return db.end(); }
  const G = 'https://graph.facebook.com/v21.0';
  const j = await (await fetch(`${G}/${c.waba_id}?fields=name,owner_business_info,currency,account_review_status,business_verification_status`, { headers: { Authorization: `Bearer ${c.token}` } })).json();
  if (j.error) { console.log('ALTA Meta respondió error:', String(j.error.message).slice(0, 160)); return db.end(); }
  const ob = j.owner_business_info || {};
  console.log(`ALTA cuenta WhatsApp: "${j.name}" · id ${c.waba_id} · moneda ${j.currency || 'sin definir (no hay medio de pago)'} · revisión ${j.account_review_status || '-'}`);
  console.log(`ALTA portfolio dueño: "${ob.name || '?'}" · id ${ob.id || '?'}`);
  console.log(`ALTA link directo: https://business.facebook.com/wa/manage/home/?waba_id=${c.waba_id}${ob.id ? '&business_id=' + ob.id : ''}`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
