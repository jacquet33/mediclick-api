// Diagnóstico: sólo el dominio del email de los administradores y de la cuenta demo (sin el usuario).
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const r = await db.query(`SELECT 'admin' k, split_part(email,'@',2) dom FROM doctors WHERE is_platform_admin
    UNION ALL SELECT 'demo', split_part(d.email,'@',2) FROM doctors d JOIN organization_doctors od ON od.doctor_id=d.id JOIN booking_settings bs ON bs.org_doctor_id=od.id WHERE bs.public_slug='alejandro-jacquet-1'`);
  console.log('ALTA dominios ' + r.rows.map((x) => `${x.k}:${x.dom}`).join(' '));
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
