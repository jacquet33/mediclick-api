// La casilla del soporte no recibe los correos que manda la propia plataforma. Pasa la cuenta de revisión de Apple
// a un alias "+apple" del email del administrador de la plataforma (llega a su misma casilla) y le pide de nuevo
// el enlace para elegir contraseña. No imprime el email.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const d = (await db.query(`SELECT id FROM doctors WHERE last_name = 'Apple' AND first_name = 'Revisión' ORDER BY created_at DESC LIMIT 1`)).rows[0];
  // Gmail del dueño: la cuenta de la página demo alejandro-jacquet-1 (o un administrador con Gmail)
  const a = (await db.query(`SELECT d.email FROM doctors d JOIN organization_doctors od ON od.doctor_id = d.id JOIN booking_settings bs ON bs.org_doctor_id = od.id
                               WHERE bs.public_slug = 'alejandro-jacquet-1' AND d.email ILIKE '%@gmail.com'
                             UNION ALL SELECT email FROM doctors WHERE is_platform_admin AND email ILIKE '%@gmail.com' LIMIT 1`)).rows[0];
  if (!d || !a) { console.log(`ALTA falta ${!d ? 'la cuenta de revisión' : 'un administrador con Gmail'}`); return db.end(); }
  const [u, dom] = a.email.toLowerCase().split('@');
  const alias = `${u.split('+')[0]}+apple@${dom}`;
  await db.query(`UPDATE doctors SET email = $2 WHERE id = $1`, [d.id, alias]);
  const r = await fetch(`http://127.0.0.1:${process.env.PORT || 3000}/api/v1/auth/forgot-password`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: alias }) });
  console.log(`ALTA cuenta de revisión pasada al alias +apple del administrador · enlace para elegir contraseña enviado (HTTP ${r.status})`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
