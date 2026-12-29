// SOLO LECTURA. Sin nombres, teléfonos, motivos ni identificadores: solo horarios y estados.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  await db.query('BEGIN TRANSACTION READ ONLY');
  const Z = `AT TIME ZONE 'America/Argentina/Buenos_Aires'`;
  const f = (c) => `to_char(${c} ${Z},'DD/MM HH24:MI')`;
  const O = `(SELECT od.id FROM organization_doctors od JOIN doctors d ON d.id = od.doctor_id WHERE d.last_name ILIKE '%bechelli%')`;
  const r = await db.query(`SELECT to_char(a.date,'DD/MM') dia, left(a.start_time::text,5) h, a.status::text s, a.cancelled_by cb, ${f('a.cancelled_at')} ca, ${f('a.created_at')} cr, ${f('a.updated_at')} up,
      a.created_by_type ct, a.paciente_confirmo_at IS NOT NULL conf, (a.whatsapp_reminder_sent_at IS NOT NULL) rec, COALESCE(p.is_active,false) pac,
      CASE WHEN a.cancelled_reason ILIKE '%whatsapp%' THEN 'por_whatsapp' WHEN a.cancelled_reason ILIKE '%paciente%' THEN 'por_paciente' WHEN a.cancelled_reason IS NULL THEN '-' ELSE 'otro' END m
    FROM appointments a LEFT JOIN patients p ON p.id = a.patient_id
    WHERE a.org_doctor_id IN ${O} AND (a.date = (now() ${Z})::date OR a.updated_at > now() - interval '30 hours' OR (a.start_time = '13:30' AND a.date >= (now() ${Z})::date - 1)) ORDER BY a.date, a.start_time`);
  console.log(`ALTA turnos=${r.rowCount} ahora=${(await db.query(`SELECT ${f('now()')} t`)).rows[0].t}`);
  for (const x of r.rows) console.log(`ALTA ${x.dia} ${x.h} ${x.s} creado=${x.cr} por=${x.ct} modificado=${x.up} cancelado=${x.ca || '-'} canceladoPor=${x.cb || '-'} via=${x.m} confirmo=${x.conf} recordatorio=${x.rec} pacienteActivo=${x.pac}`);
  const g = await db.query(`SELECT accion, recurso, actor_tipo t, ${f('created_at')} c FROM registro_actividad
     WHERE created_at > now() - interval '30 hours' AND recurso_id::text IN (SELECT id::text FROM appointments WHERE org_doctor_id IN ${O}) ORDER BY created_at`).catch((e) => ({ rows: [], e }));
  if (g.e) console.log('ALTA registro no disponible'); for (const x of g.rows.slice(-25)) console.log(`ALTA registro ${x.c} ${x.t} ${x.accion} ${x.recurso}`);
  await db.query('ROLLBACK'); await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
