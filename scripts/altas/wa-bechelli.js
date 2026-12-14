// Solo lectura: cuenta de WhatsApp de la Dra. Bechelli, estado del número y de las plantillas en Meta.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const w = (await db.query(`SELECT w.waba_id, w.phone_number_id, w.verified_name, pgp_sym_decrypt(w.token_enc, $1) AS token,
                                    s.whatsapp_reminder_mode modo
                               FROM doctor_whatsapp_accounts w JOIN doctors d ON d.id = w.doctor_id
                               LEFT JOIN doctor_reminder_settings s ON s.doctor_id = d.id
                              WHERE d.last_name ILIKE '%bechelli%' LIMIT 1`, [process.env.ENCRYPTION_KEY])).rows[0];
  if (!w) { console.log('ALTA WA Bechelli: NO conectada todavía'); return db.end(); }
  const g = (p) => fetch(`https://graph.facebook.com/v21.0/${p}${p.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(w.token)}`).then((r) => r.json());
  const n = await g(`${w.phone_number_id}?fields=verified_name,code_verification_status,quality_rating,status,name_status,platform_type,throughput,is_on_biz_app,messaging_limit_tier`).catch((e) => ({ error: { message: e.message } }));
  console.log(`ALTA WA número: ${n.error ? 'error ' + n.error.message : `nombre="${n.verified_name}" estado=${n.status} nombre_aprobado=${n.name_status} calidad=${n.quality_rating} plataforma=${n.platform_type} app_business=${n.is_on_biz_app} limite=${n.messaging_limit_tier || '-'}`} · modo recordatorios=${w.modo}`);
  const t = await g(`${w.waba_id}/message_templates?fields=name,status,category,language&limit=20`).catch((e) => ({ error: { message: e.message } }));
  console.log(`ALTA WA plantillas: ${t.error ? 'error ' + t.error.message : (t.data || []).map((x) => `${x.name}=${x.status}(${x.category})`).join(' ') || 'ninguna'}`);
  const pm = await g(`${w.waba_id}?fields=account_review_status,primary_funding_id`).catch(() => ({}));
  console.log(`ALTA WA cuenta: revisión=${pm.account_review_status || '-'} medio_de_pago=${pm.primary_funding_id ? 'si' : 'NO'}`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
