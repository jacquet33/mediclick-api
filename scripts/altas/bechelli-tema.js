// Colores de la Dra. Bechelli (celeste de su Instagram) en su página de turnos. Solo si todavía no eligió otros.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const r = await db.query(`UPDATE booking_settings bs SET tema = '{"primario":"#7B93E6","fondo":"#FBF6F3"}'::jsonb
                              FROM organization_doctors od JOIN doctors d ON d.id = od.doctor_id
                             WHERE od.id = bs.org_doctor_id AND d.last_name ILIKE '%bechelli%' AND d.cuenta_eliminada_at IS NULL AND bs.tema IS NULL
                             RETURNING bs.public_slug`);
  console.log(`ALTA tema aplicado a ${r.rowCount} pagina(s) de turnos`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
