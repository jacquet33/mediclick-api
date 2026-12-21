// Revisa que la app de TusRecetasMed esté suscripta a la cuenta de WhatsApp de la Dra. Bechelli (para recibir
// "entregado/leído/falló" y los mensajes). Si no lo está, la vuelve a suscribir. Sin datos personales.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const c = (await db.query(`SELECT w.waba_id, pgp_sym_decrypt(w.token_enc, $1) AS token FROM doctor_whatsapp_accounts w JOIN doctors d ON d.id = w.doctor_id
                             WHERE d.last_name ILIKE '%bechelli%' LIMIT 1`, [process.env.ENCRYPTION_KEY])).rows[0];
  const G = 'https://graph.facebook.com/v21.0/';
  const ver = async () => { const r = await fetch(`${G}${c.waba_id}/subscribed_apps`, { headers: { Authorization: `Bearer ${c.token}` } }); const j = await r.json(); return j.error ? 'ERR ' + j.error.message : (j.data || []).map((a) => (a.whatsapp_business_api_data || {}).name || 'app').join(',') || 'ninguna'; };
  const antes = await ver();
  console.log(`ALTA suscriptas antes: ${antes}`);
  if (!/TusRecetasMed/i.test(antes)) {
    const r = await fetch(`${G}${c.waba_id}/subscribed_apps`, { method: 'POST', headers: { Authorization: `Bearer ${c.token}` } });
    const j = await r.json();
    console.log(`ALTA suscribir: HTTP ${r.status} ${j.success ? 'ok' : JSON.stringify(j.error && { m: j.error.message, u: j.error.error_user_msg })}`);
    console.log(`ALTA suscriptas después: ${await ver()}`);
  }
  const sa = await (await fetch(`${G}${c.waba_id}/subscribed_apps?fields=whatsapp_business_api_data,override_callback_uri`, { headers: { Authorization: `Bearer ${c.token}` } })).json();
  console.log('ALTA suscripcion detalle: ' + JSON.stringify(sa).replace(/[0-9]{9,}/g, '#').slice(0, 400));
  const pn = (await db.query(`SELECT phone_number_id FROM doctor_whatsapp_accounts w JOIN doctors d ON d.id = w.doctor_id WHERE d.last_name ILIKE '%bechelli%' LIMIT 1`)).rows[0];
  const wc = await (await fetch(`${G}${pn.phone_number_id}?fields=webhook_configuration,platform_type,status`, { headers: { Authorization: `Bearer ${c.token}` } })).json();
  console.log('ALTA numero webhook: ' + JSON.stringify(wc).replace(/[0-9]{9,}/g, '#').slice(0, 400));
  const t = await fetch(`https://graph.facebook.com/v21.0/debug_token?input_token=${encodeURIComponent(c.token)}&access_token=${encodeURIComponent(process.env.META_APP_ID + '|' + process.env.META_APP_SECRET)}`);
  const tj = (await t.json()).data || {};
  console.log(`ALTA token valido=${tj.is_valid} permisos=${(tj.scopes || []).join(',')}`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
