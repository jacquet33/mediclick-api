// Diagnóstico (solo lectura): horarios de turnos reales del martes 22/12 de la Dra. Bechelli (sin datos personales).
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const r = (await db.query(`SELECT to_char(a.start_time,'HH24:MI') h, a.status, a.created_by_type cb, a.whatsapp_reminder wa, (p.first_name ILIKE 'Turno ya reservado%') bloqueo
      FROM appointments a JOIN organization_doctors od ON od.id = a.org_doctor_id JOIN doctors d ON d.id = od.doctor_id LEFT JOIN patients p ON p.id = a.patient_id
     WHERE d.last_name ILIKE '%bechelli%' AND a.date = '2026-12-22' AND a.status <> 'cancelled' ORDER BY a.start_time`)).rows;
  console.log('ALTA 22/12: ' + (r.map((x) => `${x.h} ${x.status} ${x.bloqueo ? '(bloqueo)' : 'origen=' + x.cb} wa=${x.wa}`).join(' | ') || 'sin turnos'));
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
