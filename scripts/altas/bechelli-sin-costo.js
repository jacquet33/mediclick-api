// Activa el modo "sin costo en Meta" para la Dra. Bechelli (no se envían plantillas pagas).
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const r = await db.query(`UPDATE doctor_reminder_settings rs SET wa_solo_gratis = true, updated_at = now()
                              FROM doctors d WHERE d.id = rs.doctor_id AND d.last_name ILIKE '%bechelli%' AND d.cuenta_eliminada_at IS NULL RETURNING rs.whatsapp_reminder_mode m`);
  console.log(`ALTA sin costo activado: ${r.rowCount} cuenta(s), modo recordatorios=${r.rows[0]?.m || '-'}`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
