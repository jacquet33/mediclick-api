// Solo lectura: últimos envíos de WhatsApp de la Dra. Bechelli y qué respondió Meta (entregado / leído / error). Sin teléfonos ni nombres.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const d = (await db.query(`SELECT id FROM doctors WHERE last_name ILIKE '%bechelli%' AND cuenta_eliminada_at IS NULL ORDER BY created_at DESC LIMIT 1`)).rows[0];
  const r = await db.query(`
    SELECT e.tipo, e.cobrable, to_char(e.created_at AT TIME ZONE 'America/Argentina/Buenos_Aires','DD/MM HH24:MI') f, e.wamid IS NOT NULL con_wamid,
           (SELECT string_agg(x.status || coalesce(':' || (x.payload->'errors'->0->>'code') || ' ' || left(coalesce(x.payload->'errors'->0->>'title', x.payload->'errors'->0->'error_data'->>'details',''),90), ''), ' > ' ORDER BY x.created_at)
              FROM whatsapp_events x WHERE x.wamid = e.wamid AND x.kind = 'status') estados
      FROM whatsapp_envios e WHERE e.doctor_id = $1 ORDER BY e.created_at DESC LIMIT 15`, [d.id]);
  for (const x of r.rows) console.log(`ALTA ${x.f} ${x.tipo} cobrable=${x.cobrable} wamid=${x.con_wamid ? 'si' : 'no'} meta=${x.estados || 'sin respuesta de Meta'}`);
  const ev = await db.query(`SELECT count(*)::int n, max(created_at) u FROM whatsapp_events WHERE kind='status' AND created_at > now() - interval '2 days'`);
  console.log(`ALTA eventos de estado 48h=${ev.rows[0].n} último=${ev.rows[0].u ? new Date(ev.rows[0].u).toISOString().slice(0, 16) : '-'}`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
;(async () => {
  const { Pool } = require('pg'); const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const r = await db.query(`SELECT kind, count(*)::int n, to_char(max(created_at) AT TIME ZONE 'America/Argentina/Buenos_Aires','DD/MM HH24:MI') u FROM whatsapp_events WHERE created_at > now() - interval '10 days' GROUP BY kind`);
  console.log('ALTA eventos 10d por tipo: ' + r.rows.map((x) => `${x.kind}=${x.n} (último ${x.u})`).join(' | '));
  await db.end();
})();
;(async () => {
  const { Pool } = require('pg'); const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const r = await db.query(`SELECT coalesce(payload->'entry'->0->'changes'->0->>'field', payload->>'object', '?') f,
      (payload->'entry'->0->'changes'->0->'value' ? 'statuses') st, (payload->'entry'->0->'changes'->0->'value' ? 'messages') ms, count(*)::int n,
      to_char(max(created_at) AT TIME ZONE 'America/Argentina/Buenos_Aires','DD/MM HH24:MI') u,
      left(string_agg(DISTINCT coalesce(payload->'entry'->0->'changes'->0->'value'->'statuses'->0->>'status',''), ','), 60) estados,
      left(string_agg(DISTINCT coalesce(payload->'entry'->0->'changes'->0->'value'->'statuses'->0->'errors'->0->>'code',''), ','), 60) errores
    FROM whatsapp_events WHERE kind='other' AND created_at > '2026-12-17 16:00' GROUP BY 1,2,3 ORDER BY n DESC LIMIT 10`);
  for (const x of r.rows) console.log(`ALTA other field=${x.f} statuses=${x.st} messages=${x.ms} n=${x.n} último=${x.u} estados=${x.estados} errores=${x.errores}`);
  await db.end();
})();
