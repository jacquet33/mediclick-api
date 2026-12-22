// Solo lectura: el endpoint del widget responde y la tabla existe.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const t = await db.query(`SELECT count(*)::int n FROM widget_tokens`).then((r) => 'tabla ok, tokens=' + r.rows[0].n).catch((e) => 'tabla ERROR ' + e.message);
  const b = `http://127.0.0.1:${process.env.PORT || 3000}`;
  const a = await fetch(b + '/api/v1/widget/resumen'); const c = await fetch(b + '/api/v1/widget/resumen', { headers: { 'x-widget-token': 'x'.repeat(40) } });
  console.log(`ALTA ${t} · sin token=${a.status} · token falso=${c.status}`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
