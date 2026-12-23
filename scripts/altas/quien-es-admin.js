// Muestra (enmascarados, el repo es público) los emails de las cuentas administradoras de la plataforma
const { Pool } = require('pg');
const mask = (e) => { const [u, d] = String(e || '').split('@'); const [n, ...t] = String(d || '').split('.'); return `${u.slice(0, 3)}***@${n.slice(0, 2)}***.${t.join('.')}`; };
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const r = await db.query(`SELECT email, last_login_at FROM doctors WHERE is_platform_admin AND cuenta_eliminada_at IS NULL ORDER BY last_login_at DESC NULLS LAST`);
  for (const x of r.rows) console.log(`ALTA admin ${mask(x.email)} ultimo_ingreso=${x.last_login_at ? new Date(x.last_login_at).toISOString().slice(0, 10) : 'nunca'}`);
  if (!r.rowCount) console.log('ALTA admin ninguno');
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
