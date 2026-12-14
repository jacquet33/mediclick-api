// Pasa la cuenta de revisión de Apple al email test.apple@tusrecetasmed.com y pide el enlace para elegir contraseña.
const { Pool } = require('pg');
const NUEVO = 'test.apple@tusrecetasmed.com';
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const d = (await db.query(`SELECT id FROM doctors WHERE last_name = 'Apple' AND first_name = 'Revisión' ORDER BY created_at DESC LIMIT 1`)).rows[0];
  if (!d) { console.log('ALTA falta la cuenta de revisión'); return db.end(); }
  const otro = (await db.query(`SELECT 1 FROM doctors WHERE lower(email) = $1 AND id <> $2`, [NUEVO, d.id])).rowCount;
  if (otro) { console.log('ALTA ese email ya lo usa otra cuenta, no toco nada'); return db.end(); }
  await db.query(`UPDATE doctors SET email = $2 WHERE id = $1`, [d.id, NUEVO]);
  const r = await fetch(`http://127.0.0.1:${process.env.PORT || 3000}/api/v1/auth/forgot-password`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: NUEVO }) });
  console.log(`ALTA cuenta de revisión ahora con ${NUEVO} · enlace para elegir contraseña enviado (HTTP ${r.status})`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
