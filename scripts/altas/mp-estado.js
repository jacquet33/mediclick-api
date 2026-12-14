// Solo lectura: estado de Mercado Pago para cobrar los planes (sin datos personales ni montos de clientes).
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const tok = process.env.MP_ACCESS_TOKEN || '';
  console.log(`ALTA MP token=${tok ? (tok.startsWith('APP_USR-') ? 'producción' : tok.startsWith('TEST-') ? 'PRUEBA' : 'otro') : 'NO'} public_key=${process.env.MP_PUBLIC_KEY ? 'si' : 'no'} webhook_secret=${process.env.MP_WEBHOOK_SECRET ? 'si' : 'no'} notification_url=${process.env.MP_NOTIFICATION_URL ? 'si' : 'por defecto'} base_url=${process.env.BASE_URL || process.env.API_BASE_URL || '-'}`);
  if (tok) {
    try {
      const r = await fetch('https://api.mercadopago.com/users/me', { headers: { Authorization: `Bearer ${tok}` } });
      const j = await r.json();
      console.log(`ALTA MP cuenta HTTP ${r.status} site=${j.site_id || '-'} tipo=${j.user_type || '-'} test=${/test/i.test(String(j.nickname || '')) ? 'si' : 'no'} estado=${j.status?.site_status || '-'} vende=${j.status?.sell?.allow ?? '-'}`);
    } catch (e) { console.log('ALTA MP cuenta error', e.message); }
  }
  const p = await db.query(`SELECT internal_plan, amount::int, currency, is_active, mp_plan_id IS NOT NULL AS con_id FROM mp_plans ORDER BY amount`);
  console.log(`ALTA MP planes: ${p.rows.map((x) => `${x.internal_plan} $${x.amount} ${x.currency} ${x.is_active ? 'activo' : 'inactivo'}`).join(' | ') || 'ninguno'}`);
  const s = await db.query(`SELECT coalesce(store::text,'-') st, status::text, count(*)::int n FROM subscriptions GROUP BY 1,2 ORDER BY 3 DESC`);
  console.log(`ALTA suscripciones: ${s.rows.map((x) => `${x.st}/${x.status}=${x.n}`).join(' ')}`);
  const e = await db.query(`SELECT count(*)::int n, max(created_at) ult FROM subscription_events`).catch(() => ({ rows: [{}] }));
  const pay = await db.query(`SELECT count(*)::int n, max(created_at) ult FROM mp_payments`).catch(() => ({ rows: [{}] }));
  console.log(`ALTA eventos de suscripción=${e.rows[0].n ?? '-'} último=${e.rows[0].ult ? new Date(e.rows[0].ult).toISOString().slice(0, 16) : '-'} · pagos MP=${pay.rows[0].n ?? '-'} último=${pay.rows[0].ult ? new Date(pay.rows[0].ult).toISOString().slice(0, 16) : '-'}`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
