// Solo lectura: embudo de captación de médicos (solo cantidades, sin datos personales).
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const q = async (label, sql) => {
    try { const r = await db.query(sql); console.log(`ALTA ${label}: ${r.rows.map((x) => Object.values(x).join('=')).join(' | ') || '0'}`); }
    catch (e) { console.log(`ALTA ${label}: error ${String(e.message).slice(0, 90)}`); }
  };
  await q('medicos total/30d/7d', `SELECT count(*)::int, count(*) FILTER (WHERE created_at > now()-interval '30 days')::int, count(*) FILTER (WHERE created_at > now()-interval '7 days')::int FROM doctors`);
  await q('altas por semana (8 sem)', `SELECT to_char(date_trunc('week', created_at),'DD/MM'), count(*)::int FROM doctors WHERE created_at > now()-interval '56 days' GROUP BY 1, date_trunc('week', created_at) ORDER BY date_trunc('week', created_at)`);
  await q('matricula (altas 60d)', `SELECT coalesce(license_status,'-'), count(*)::int FROM doctors WHERE created_at > now()-interval '60 days' GROUP BY 1`);
  await q('altas 60d con turnos configurados', `SELECT count(DISTINCT d.id)::int FROM doctors d JOIN appointments a ON a.doctor_id=d.id WHERE d.created_at > now()-interval '60 days'`);
  await q('auth_events 30d por tipo', `SELECT kind, count(*)::int FROM auth_events WHERE created_at > now()-interval '30 days' AND kind LIKE 'register%' GROUP BY 1`);
  await q('suscripciones plan/estado', `SELECT plan::text||'/'||status::text, count(*)::int FROM subscriptions GROUP BY 1 ORDER BY 2 DESC`);
  await q('suscripciones creadas 30d', `SELECT plan::text, count(*)::int FROM subscriptions WHERE created_at > now()-interval '30 days' GROUP BY 1`);
  await q('eventos suscripcion 30d', `SELECT event_type, count(*)::int FROM subscription_events WHERE created_at > now()-interval '30 days' GROUP BY 1`);
  await q('pagos MP 60d por estado', `SELECT coalesce(status,'-'), count(*)::int FROM mp_payments WHERE created_at > now()-interval '60 days' GROUP BY 1`);
  await q('en prueba 7 dias activa', `SELECT count(*)::int FROM doctors WHERE prueba_hasta > now()`);
  await q('bajas 60d', `SELECT count(*)::int FROM cancelaciones WHERE created_at > now()-interval '60 days'`);
  await q('turnos reservados 30d / medicos distintos', `SELECT count(*)::int, count(DISTINCT doctor_id)::int FROM appointments WHERE created_at > now()-interval '30 days'`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
