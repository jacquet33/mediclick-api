// Diagnóstico (solo lectura): turnos de la Dra. Bechelli de mañana en adelante. Sin datos personales del paciente.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const r = await db.query(`
    SELECT a.date::text f, to_char(a.start_time,'HH24:MI') i, to_char(a.end_time,'HH24:MI') e, a.status, a.created_by_type cb,
           a.created_at, (p.first_name = 'Turno ya reservado' OR p.last_name ILIKE '%reservado%') AS bloqueo,
           (p.dni IS NOT NULL) tiene_dni, (a.reason IS NOT NULL AND a.reason <> '') tiene_motivo,
           (SELECT count(*) FROM appointments x WHERE x.patient_id = a.patient_id)::int turnos_paciente, a.whatsapp_reminder_sent_at rec, (p.phone IS NOT NULL AND p.phone <> '') tel
      FROM appointments a JOIN organization_doctors od ON od.id = a.org_doctor_id JOIN doctors d ON d.id = od.doctor_id
      LEFT JOIN patients p ON p.id = a.patient_id
     WHERE d.last_name ILIKE '%bechelli%' AND a.date >= CURRENT_DATE ORDER BY a.date, a.start_time`);
  for (const x of r.rows) console.log(`ALTA TUR ${x.f} ${x.i}-${x.e} ${x.status} origen=${x.cb} creado=${new Date(x.created_at).toISOString().slice(0,16)}Z bloqueo=${x.bloqueo} dni=${x.tiene_dni} motivo=${x.tiene_motivo} turnos_del_paciente=${x.turnos_paciente} tel=${x.tel} recordatorio=${x.rec ? new Date(x.rec).toISOString().slice(0,16)+'Z' : 'no'}`);
  if (!r.rowCount) console.log('ALTA TUR sin turnos');
  await db.end();
})().catch((e) => { console.log('ALTA TUR error', String(e.message).slice(0, 200)); process.exit(1); });
