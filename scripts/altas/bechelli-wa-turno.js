// Diagnóstico (solo lectura): estado del WhatsApp del turno del 12/01/2027 13:00 de la Dra. Bechelli. Sin datos personales.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const a = (await db.query(`
    SELECT a.id, a.created_by_type cb, a.created_at, a.whatsapp_reminder wa, a.whatsapp_reminder_requested_at req,
           a.whatsapp_reminder_sent_at sent, left(coalesce(a.whatsapp_reminder_error,''),160) err, od.doctor_id
      FROM appointments a JOIN organization_doctors od ON od.id = a.org_doctor_id JOIN doctors d ON d.id = od.doctor_id
     WHERE d.last_name ILIKE '%bechelli%' AND a.date = '2027-01-12' AND a.start_time = '13:00' ORDER BY a.created_at DESC LIMIT 1`)).rows[0];
  if (!a) { console.log('ALTA no encontré el turno'); return db.end(); }
  console.log(`ALTA turno: cargado por ${a.cb} ${new Date(a.created_at).toISOString().slice(0,16)}Z · pidió WhatsApp=${a.wa} (${a.req ? new Date(a.req).toISOString().slice(0,16)+'Z' : 'no'}) · recordatorio enviado=${a.sent ? 'sí' : 'no'} · error=${a.err || '-'}`);
  const e = (await db.query(`SELECT * FROM whatsapp_envios WHERE doctor_id = $1 ORDER BY created_at DESC LIMIT 6`, [a.doctor_id]).catch((x) => ({ rows: [], err: x.message }))).rows;
  for (const x of e) console.log(`ALTA envío ${new Date(x.created_at).toISOString().slice(0,16)}Z tipo=${x.tipo || x.kind || '-'} cobrable=${x.cobrable} estado=${x.status || x.estado || '-'}`);
  const pm = (await db.query(`SELECT count(*)::int n FROM whatsapp_envios WHERE doctor_id = $1 AND created_at > now() - interval '7 days'`, [a.doctor_id])).rows[0];
  console.log(`ALTA envíos últimos 7 días: ${pm.n}`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
