// Corre DENTRO del contenedor de fiscalización (usa su JWT_SECRET y su base). Firma tokens de 2 horas para
// los 25 médicos de carga, les abre una sesión de doble factor y devuelve por stdout los ids que usa k6.
if (process.env.ENTORNO !== 'fiscalizacion') { console.error('Solo en el entorno de fiscalización'); process.exit(1); }
const { Pool } = require('pg');
const jwt = require('jsonwebtoken');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  const docs = (await db.query(
    `SELECT d.id, d.email, od.organization_id AS org FROM doctors d JOIN organization_doctors od ON od.doctor_id = d.id
      WHERE d.email LIKE 'medico-%@carga.invalid' ORDER BY d.email`)).rows;
  const out = [];
  for (const d of docs) {
    const token = jwt.sign({ sub: d.id, email: d.email, role: 'doctor', userType: 'doctor' }, process.env.JWT_SECRET, { expiresIn: '2h' });
    const sf = (await db.query(
      `INSERT INTO segundo_factor_sesiones (doctor_id, metodo, expira_at) VALUES ($1, 'email', now() + interval '2 hours') RETURNING id`, [d.id])).rows[0].id;
    const pacientes = (await db.query(`SELECT id FROM patients WHERE organization_id = $1 ORDER BY dni`, [d.org])).rows.map((r) => r.id);
    const turnosHoy = (await db.query(`SELECT id FROM appointments WHERE organization_id = $1 AND date = (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date ORDER BY start_time`, [d.org])).rows.map((r) => r.id);
    out.push({ org: d.org, token, sf, pacientes, turnosHoy });
  }
  process.stdout.write(JSON.stringify(out));
  await db.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
