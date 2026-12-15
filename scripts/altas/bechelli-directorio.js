// Publica a la Dra. Bechelli en el buscador: matrícula verificada por el administrador (registrada en REFEPS,
// constatada en una receta electrónica oficial), en el directorio y con ciudad cargada. Informa si tiene foto.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const d = (await db.query(`SELECT d.id, d.avatar_url, d.license_status, od.organization_id org FROM doctors d JOIN organization_doctors od ON od.doctor_id = d.id
                               WHERE d.last_name ILIKE '%bechelli%' AND d.cuenta_eliminada_at IS NULL ORDER BY d.created_at DESC LIMIT 1`)).rows[0];
  if (!d) { console.log('ALTA no hay cuenta'); return db.end(); }
  await db.query(`UPDATE doctors SET license_status = 'verified', en_directorio = true WHERE id = $1`, [d.id]);
  await db.query(`UPDATE organizations SET city = COALESCE(NULLIF(city, ''), 'Concepción del Uruguay'), province = COALESCE(NULLIF(province, ''), 'Entre Ríos') WHERE id = $1`, [d.org]);
  await db.query(`INSERT INTO audit_logs (doctor_id, action, entity_type, details) VALUES ($1, 'matricula_verificada_admin', 'doctor', $2)`,
    [d.id, JSON.stringify({ antes: d.license_status, fuente: 'REFEPS (receta electrónica oficial)' })]).catch(() => {});
  const api = await (await fetch(`http://127.0.0.1:${process.env.PORT || 3000}/api/v1/public/directory/doctors?q=clinica`)).json().catch(() => ({}));
  const sale = (api.doctors || []).some((x) => /bechelli/i.test(x.name || ''));
  console.log(`ALTA matrícula: ${d.license_status} → verified · en el buscador · "clinica" la encuentra: ${sale} · foto de perfil: ${d.avatar_url ? 'sí' : 'no'}`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
