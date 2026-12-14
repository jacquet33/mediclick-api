// Diagnóstico de solo lectura: consultas esperando bloqueos y transacciones abiertas (sin datos personales).
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const r = await db.query(`SELECT pid, state, wait_event_type, now() - xact_start AS dur, left(regexp_replace(query, '\\s+', ' ', 'g'), 90) q,
                                   pg_blocking_pids(pid) AS bloqueado_por
                              FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()
                               AND (state <> 'idle' OR xact_start IS NOT NULL) ORDER BY xact_start NULLS LAST LIMIT 12`);
  for (const x of r.rows) console.log(`ALTA pid=${x.pid} ${x.state} wait=${x.wait_event_type || '-'} dur=${x.dur ? String(x.dur.minutes||0)+'m'+String(Math.round(x.dur.seconds||0))+'s' : '-'} bloq=${JSON.stringify(x.bloqueado_por)} q=${x.q}`);
  const t = await db.query(`SELECT to_regclass('admin_respaldos') IS NOT NULL t, (SELECT count(*) FROM doctors WHERE en_directorio)::int dir, (SELECT count(*) FROM booking_settings WHERE is_enabled)::int pag`);
  console.log(`ALTA estado respaldo=${t.rows[0].t} en_directorio=${t.rows[0].dir} paginas_activas=${t.rows[0].pag}`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
