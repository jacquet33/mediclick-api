// Los recordatorios del 22/12 de la Dra. Bechelli salieron con el número desconectado (no llegaron):
// vuelven a la lista del Dashboard para enviarlos gratis con el botón desde la app. No se envía nada desde acá.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const r = await db.query(`UPDATE appointments a SET whatsapp_reminder_sent_at = NULL, whatsapp_reminder_channel = NULL, whatsapp_reminder_status = NULL,
                                   whatsapp_reminder_wamid = NULL, whatsapp_auto_omitido_at = now(), whatsapp_reminder_error = NULL
                              FROM organization_doctors od JOIN doctors d ON d.id = od.doctor_id
                             WHERE od.id = a.org_doctor_id AND d.last_name ILIKE '%bechelli%' AND a.date = '2026-12-22'
                               AND a.whatsapp_reminder_sent_at IS NOT NULL AND a.whatsapp_reminder_channel = 'auto'
                               AND a.status NOT IN ('cancelled','completed','no_show')
                         RETURNING to_char(a.start_time,'HH24:MI') h`);
  console.log(`ALTA vuelven a "por enviar": ${r.rows.map((x) => x.h).join(', ') || 'ninguno'}`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
