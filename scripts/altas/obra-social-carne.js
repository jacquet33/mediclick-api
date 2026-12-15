// Agrega OSFGPICyD (Obra Social de la Federación Gremial del Personal de la Industria de la Carne y sus Derivados) al padrón de obras sociales.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const ya = (await db.query(`SELECT id, is_active FROM insurers WHERE short_name ILIKE 'OSFGPICyD' OR name ILIKE '%industria de la carne%' LIMIT 1`)).rows[0];
  if (ya) { await db.query(`UPDATE insurers SET is_active = true, short_name = 'OSFGPICyD' WHERE id = $1`, [ya.id]); console.log('ALTA OSFGPICyD ya estaba, quedó activa'); }
  else {
    await db.query(`INSERT INTO insurers (name, short_name, kind, is_national, is_active)
                    VALUES ('Obra Social de la Federación Gremial del Personal de la Industria de la Carne y sus Derivados', 'OSFGPICyD', 'obra_social', true, true)`);
    console.log('ALTA OSFGPICyD agregada al padrón');
  }
  const n = (await db.query(`SELECT count(*)::int n FROM insurers WHERE is_active`)).rows[0].n;
  const api = await (await fetch(`http://127.0.0.1:${process.env.PORT || 3000}/api/v1/public/directory/insurers`)).json().catch(() => []);
  console.log(`ALTA obras sociales activas: ${n} · la página de reservas la ofrece: ${Array.isArray(api) && api.some((x) => /OSFGPICyD/i.test(x.label || ''))}`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
