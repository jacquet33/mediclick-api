// Solo lectura: si el botón "Conectar mi WhatsApp Business" está habilitado y si la Dra. Bechelli ya conectó.
const { Pool } = require('pg');
(async () => {
  const e = (k) => (process.env[k] ? 'si' : 'NO');
  console.log(`ALTA WA env META_APP_ID=${e('META_APP_ID')} META_APP_SECRET=${e('META_APP_SECRET')} META_ES_CONFIG_ID=${e('META_ES_CONFIG_ID')} ENCRYPTION_KEY=${e('ENCRYPTION_KEY')}`);
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const r = await db.query(`SELECT (SELECT count(*) FROM doctor_whatsapp_accounts w JOIN doctors d ON d.id = w.doctor_id WHERE d.last_name ILIKE '%bechelli%')::int b,
                                   (SELECT whatsapp_reminder_mode FROM doctor_reminder_settings s JOIN doctors d ON d.id = s.doctor_id WHERE d.last_name ILIKE '%bechelli%' LIMIT 1) modo,
                                   (SELECT count(*) FROM doctor_whatsapp_accounts)::int total`);
  console.log(`ALTA WA Bechelli conectada=${r.rows[0].b ? 'si' : 'no'} modo=${r.rows[0].modo || 'manual (sin configurar)'} · cuentas conectadas en total=${r.rows[0].total}`);
  if (process.env.META_APP_ID && process.env.META_APP_SECRET) {
    const t = `${process.env.META_APP_ID}|${process.env.META_APP_SECRET}`;
    const a = await fetch(`https://graph.facebook.com/v21.0/${process.env.META_APP_ID}?fields=name,app_domains&access_token=${encodeURIComponent(t)}`).then((x) => x.json()).catch((x) => ({ error: { message: x.message } }));
    console.log(`ALTA WA app ${a.error ? 'error ' + String(a.error.message).slice(0, 80) : `${a.name} dominios=${(a.app_domains || []).join(',') || 'ninguno'}`}`);
  }
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
