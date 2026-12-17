// Solo lectura: embudo de captación de médicos (solo cantidades, sin datos personales).
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const q = async (label, sql) => {
    try { const r = await db.query(sql); console.log(`ALTA ${label}: ${r.rows.map((x) => Object.values(x).join(' ')).join(' | ') || '0'}`); }
    catch (e) { console.log(`ALTA ${label}: error ${String(e.message).slice(0, 90)}`); }
  };
  await q('medicos total / 30d / 7d', `SELECT count(*)::int AS t, count(*) FILTER (WHERE created_at > now()-interval '30 days')::int AS m, count(*) FILTER (WHERE created_at > now()-interval '7 days')::int AS s FROM doctors`);
  await q('altas 60d: fecha, cuenta interna?, matricula, plan, prueba activa', `SELECT to_char(d.created_at AT TIME ZONE 'America/Argentina/Buenos_Aires','DD/MM HH24:MI') f, CASE WHEN u.email ILIKE '%tusrecetasmed%' OR u.email ILIKE '%jacquet%' THEN 'interna' ELSE 'externa' END c, coalesce(d.license_status,'-') l, coalesce((SELECT plan::text FROM subscriptions s WHERE s.doctor_id=d.id ORDER BY s.created_at DESC LIMIT 1),'sin-plan') p, (d.prueba_hasta > now()) pr FROM doctors d LEFT JOIN users u ON u.id=d.user_id WHERE d.created_at > now()-interval '60 days' ORDER BY d.created_at`);
  await q('register_doctor 60d por dia', `SELECT to_char(created_at AT TIME ZONE 'America/Argentina/Buenos_Aires','DD/MM') d, count(*)::int FROM auth_events WHERE kind='register_doctor' AND created_at > now()-interval '60 days' GROUP BY 1 ORDER BY 1`);
  await q('pagos MP 60d', `SELECT count(*)::int FROM mp_payments WHERE created_at > now()-interval '60 days'`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
