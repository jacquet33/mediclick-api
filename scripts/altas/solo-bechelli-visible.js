// Deja visible al público sólo a la Dra. Bechelli: los demás médicos salen del directorio y su página de
// reservas se apaga. No borra nada; guarda el estado anterior en admin_respaldos para poder volver atrás.
// Excepción: la página demo alejandro-jacquet-1 (la usan los revisores de Meta) queda accesible sólo por link directo.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    await c.query(`CREATE TABLE IF NOT EXISTS admin_respaldos (clave TEXT PRIMARY KEY, valor JSONB NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW())`);
    const docs = (await c.query(`SELECT d.id, d.en_directorio, d.last_name ILIKE '%bechelli%' AS es_b FROM doctors d WHERE d.cuenta_eliminada_at IS NULL`)).rows;
    const pags = (await c.query(`SELECT bs.id, bs.is_enabled, bs.public_slug, d.last_name ILIKE '%bechelli%' AS es_b
                                   FROM booking_settings bs JOIN organization_doctors od ON od.id = bs.org_doctor_id JOIN doctors d ON d.id = od.doctor_id`)).rows;
    await c.query(`INSERT INTO admin_respaldos (clave, valor) VALUES ('visibilidad_antes_solo_bechelli', $1) ON CONFLICT (clave) DO NOTHING`,
      [JSON.stringify({ doctors: docs.map(({ id, en_directorio }) => ({ id, en_directorio })), paginas: pags.map(({ id, is_enabled }) => ({ id, is_enabled })) })]);
    const r1 = await c.query(`UPDATE doctors SET en_directorio = false WHERE cuenta_eliminada_at IS NULL AND last_name NOT ILIKE '%bechelli%' AND en_directorio`);
    const r2 = await c.query(`UPDATE booking_settings bs SET is_enabled = false FROM organization_doctors od JOIN doctors d ON d.id = od.doctor_id
                               WHERE od.id = bs.org_doctor_id AND d.last_name NOT ILIKE '%bechelli%' AND bs.is_enabled
                                 AND bs.public_slug IS DISTINCT FROM 'alejandro-jacquet-1'`);
    await c.query(`UPDATE doctors SET en_directorio = true WHERE last_name ILIKE '%bechelli%' AND cuenta_eliminada_at IS NULL`);
    await c.query('COMMIT');
    const vis = (await db.query(`SELECT count(*) FILTER (WHERE bs.is_enabled)::int n FROM booking_settings bs`)).rows[0].n;
    console.log(`ALTA visibilidad: ${r1.rowCount} médicos fuera del directorio · ${r2.rowCount} páginas de reserva apagadas · páginas activas ahora: ${vis} (Bechelli + demo de Meta por link directo)`);
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
