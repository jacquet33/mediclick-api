// Repaso (solo lectura, solo totales): estado de plantillas en Meta, envíos de WhatsApp de 30 días, turnos y cuentas por plan.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const q = async (s, p) => (await db.query(s, p)).rows;
  const cuentas = await q(`SELECT a.waba_id, pgp_sym_decrypt(a.token_enc, $1) AS token, a.doctor_id FROM doctor_whatsapp_accounts a`, [process.env.ENCRYPTION_KEY]);
  let n = 0;
  for (const c of cuentas) {
    n++;
    try {
      const r = await fetch(`https://graph.facebook.com/v21.0/${c.waba_id}/message_templates?fields=name,status,category&limit=100`, { headers: { Authorization: `Bearer ${c.token}` } });
      const j = await r.json();
      if (j.error) { console.log(`ALTA cuenta${n} plantillas: error ${j.error.code}`); continue; }
      for (const t of j.data || []) console.log(`ALTA cuenta${n} plantilla ${t.name} ${t.status} ${t.category}`);
    } catch (e) { console.log(`ALTA cuenta${n} error`); }
  }
  for (const r of await q(`SELECT tipo, cobrable, count(*)::int n FROM whatsapp_envios WHERE created_at > now() - interval '30 days' GROUP BY 1,2 ORDER BY 3 DESC`))
    console.log(`ALTA envios30d tipo=${r.tipo} cobrable=${r.cobrable} n=${r.n}`);
  for (const r of await q(`SELECT count(*)::int total, count(*) FILTER (WHERE created_at > now() - interval '30 days')::int mes FROM appointments`))
    console.log(`ALTA turnos total=${r.total} ultimos30d=${r.mes}`);
  for (const r of await q(`SELECT od.doctor_id, count(*)::int n FROM appointments a JOIN organization_doctors od ON od.id = a.org_doctor_id WHERE a.date > current_date - 30 AND a.date <= current_date GROUP BY 1 ORDER BY 2 DESC LIMIT 5`))
    console.log(`ALTA turnos_por_medico_30d n=${r.n}`);
  for (const r of await q(`SELECT count(*)::int n, count(*) FILTER (WHERE is_platform_admin)::int admins FROM doctors WHERE cuenta_eliminada_at IS NULL`))
    console.log(`ALTA medicos=${r.n} admins=${r.admins}`);
  for (const r of await q(`SELECT store, store_product_id, status, count(*)::int n FROM subscriptions GROUP BY 1,2,3`))
    console.log(`ALTA suscripcion ${r.store} ${r.store_product_id} ${r.status} n=${r.n}`);
  for (const r of await q(`SELECT internal_plan, amount FROM mp_plans ORDER BY 1`)) console.log(`ALTA mp_plan ${r.internal_plan} $${r.amount}`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
