// Crea en Meta las plantillas de resumen que falten y muestra el detalle del error de Meta (sin datos de médicos).
const { Pool } = require('pg');
(async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const db = { query: (q, p) => pool.query(q, p), queryMany: async (q, p) => (await pool.query(q, p)).rows, queryOne: async (q, p) => (await pool.query(q, p)).rows[0] || null };
  const mod = require('/app/dist/modules/reminders/whatsapp-account.service');
  const svc = new mod.WhatsappAccountService(db, { get: (k) => process.env[k] });
  const c = (await pool.query(`SELECT waba_id, pgp_sym_decrypt(token_enc, $1) AS token FROM doctor_whatsapp_accounts LIMIT 1`, [process.env.ENCRYPTION_KEY])).rows[0];
  const lista = (mod.PLANTILLAS || []).filter((p) => p.name === 'resumen_consulta_v3');
  if (!lista.length) { console.log('ALTA no encuentro la plantilla v3 en el código desplegado'); }
  for (const p of lista) {
    const comp = svc.componentes(p);
    const r = await fetch(`https://graph.facebook.com/v21.0/${c.waba_id}/message_templates`, { method: 'POST', headers: { Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: p.name, language: 'es_AR', category: 'UTILITY', components: comp }) });
    const j = await r.json();
    console.log(`ALTA ${p.name}: HTTP ${r.status} ${j.id ? 'creada estado=' + j.status + ' categoria=' + j.category : JSON.stringify(j.error && { m: j.error.message, t: j.error.error_user_title, u: j.error.error_user_msg, s: j.error.error_subcode })}`);
    console.log('ALTA componentes: ' + JSON.stringify(comp).replace(/https?:\/\/[^"]+/g, (u) => u.replace(/\/[a-z0-9]{6,}$/i, '/…')).slice(0, 500));
    if (j.id) await pool.query(`UPDATE doctor_whatsapp_accounts SET templates = COALESCE(templates,'{}'::jsonb) || jsonb_build_object($1::text, $2::text)`, [p.name, j.status || 'PENDING']);
  }
  await pool.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
