// SOLO LECTURA: horarios de los pedidos de clave de la cuenta de revisión y servidor de salida. Sin enlaces ni claves.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  await db.query('BEGIN TRANSACTION READ ONLY');
  const r = await db.query(`SELECT to_char(created_at AT TIME ZONE 'America/Argentina/Buenos_Aires','HH24:MI:SS') h, to_char(expira_at AT TIME ZONE 'America/Argentina/Buenos_Aires','HH24:MI') v, usado_at IS NOT NULL usado
    FROM clave_recuperaciones WHERE email = 'test.apple@tusrecetasmed.com' AND created_at > now() - interval '2 hours' ORDER BY created_at`);
  for (const x of r.rows) console.log(`ALTA pedido=${x.h} vence=${x.v} usado=${x.usado}`);
  console.log(`ALTA salida=${process.env.SMTP_HOST || 'sin configurar'}`);
  await db.query('ROLLBACK'); await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
