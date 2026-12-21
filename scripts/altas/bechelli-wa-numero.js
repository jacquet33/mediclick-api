// Solo lectura: qué número/ID tiene hoy cada cuenta de WhatsApp vinculada a la Dra. Bechelli vs. el que guardamos.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const c = (await db.query(`SELECT w.waba_id, w.phone_number_id, pgp_sym_decrypt(w.token_enc, $1) AS token FROM doctor_whatsapp_accounts w JOIN doctors d ON d.id = w.doctor_id
                             WHERE d.last_name ILIKE '%bechelli%' LIMIT 1`, [process.env.ENCRYPTION_KEY])).rows[0];
  const G = 'https://graph.facebook.com/v21.0/', H = { headers: { Authorization: `Bearer ${c.token}` } };
  const tail = (x) => String(x || '').slice(-4);
  const m = (await db.query(`SELECT to_char(w.created_at AT TIME ZONE 'America/Argentina/Buenos_Aires','DD/MM HH24:MI') c, to_char(w.updated_at AT TIME ZONE 'America/Argentina/Buenos_Aires','DD/MM HH24:MI') u FROM doctor_whatsapp_accounts w JOIN doctors d ON d.id = w.doctor_id WHERE d.last_name ILIKE '%bechelli%' LIMIT 1`)).rows[0];
  console.log(`ALTA guardado: waba …${tail(c.waba_id)} phone_id …${tail(c.phone_number_id)} conectado_el=${m.c} actualizado=${m.u}`);
  for (const w of [c.waba_id, '1833343457938036']) {
    const j = await (await fetch(`${G}${w}/phone_numbers?fields=id,display_phone_number,status,platform_type,code_verification_status,is_on_biz_app,webhook_configuration`, H)).json();
    console.log(`ALTA waba …${tail(w)}: ` + (j.error ? 'ERR ' + j.error.message : (j.data || []).map((n) => `phone_id …${tail(n.id)} num …${tail(n.display_phone_number)} ${n.status} ${n.platform_type} biz_app=${n.is_on_biz_app} webhook=${n.webhook_configuration?.application || '-'}`).join(' | ')));
  }
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
