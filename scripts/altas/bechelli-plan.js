// Activa el plan Profesional de la Dra. Bechelli por 1 mes (pago en efectivo registrado a mano).
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const d = (await db.query(`SELECT id FROM doctors WHERE last_name ILIKE '%bechelli%' AND cuenta_eliminada_at IS NULL ORDER BY created_at DESC LIMIT 1`)).rows[0];
  if (!d) { console.log('ALTA no hay cuenta'); return db.end(); }
  const act = (await db.query(`SELECT current_period_end FROM subscriptions WHERE doctor_id = $1 AND status = 'active' AND current_period_end > now() ORDER BY current_period_end DESC LIMIT 1`, [d.id])).rows[0];
  if (act) { console.log(`ALTA ya tenía plan activo hasta ${new Date(act.current_period_end).toISOString().slice(0, 10)}`); return db.end(); }
  const r = (await db.query(`INSERT INTO subscriptions (doctor_id, plan, status, store, store_product_id, current_period_start, current_period_end)
                             VALUES ($1, 'pro', 'active', 'manual', 'pro', now(), now() + interval '1 month') RETURNING current_period_end`, [d.id])).rows[0];
  await db.query(`INSERT INTO audit_logs (doctor_id, action, entity_type, details) VALUES ($1, 'plan_manual', 'doctor', $2)`,
    [d.id, JSON.stringify({ plan: 'profesional', meses: 1, pago: 'efectivo' })]).catch(() => {});
  console.log(`ALTA plan Profesional activo hasta ${new Date(r.current_period_end).toISOString().slice(0, 10)} (pago en efectivo)`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
