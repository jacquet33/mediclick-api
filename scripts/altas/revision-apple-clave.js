// Pide el enlace de contraseña nueva para la cuenta de revisión de Apple (mismo flujo que "Olvidé mi contraseña").
// No define ni muestra contraseñas ni enlaces.
const { Pool } = require('pg');
const EMAIL = 'test.apple@tusrecetasmed.com';
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const cuenta = async () => (await db.query(`SELECT count(*)::int n FROM clave_recuperaciones WHERE email = $1 AND created_at > now() - interval '1 hour'`, [EMAIL])).rows[0].n;
  const antes = await cuenta();
  const r = await fetch(`http://127.0.0.1:${process.env.PORT || 3000}/api/v1/auth/forgot-password`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: EMAIL }) });
  await new Promise((s) => setTimeout(s, 3000));
  console.log(`ALTA pedido de clave HTTP ${r.status} · enlaces ultima hora antes=${antes} ahora=${await cuenta()}`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
