// SOLO LECTURA. Sin nombres ni contenido: estado de los resúmenes por WhatsApp de hoy.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  await db.query('BEGIN TRANSACTION READ ONLY');
  const f = (c) => `to_char(${c} AT TIME ZONE 'America/Argentina/Buenos_Aires','DD/MM HH24:MI')`;
  const r = await db.query(`SELECT dense_rank() OVER (ORDER BY cs.patient_id) p, ${f('cs.created_at')} c, ${f('cs.updated_at')} u, cs.resumen_pendiente pend, cs.resumen_intentos i,
      cs.resumen_enviado_at IS NOT NULL env, length(coalesce(cs.indicaciones,''))>0 ind, length(coalesce(cs.lo_que_vimos,''))>0 vim,
      CASE WHEN cs.resumen_error IS NULL THEN '-' WHEN cs.resumen_error ~ 'SIN_VENTANA' THEN 'SIN_VENTANA' WHEN cs.resumen_error ~* 'aprobaci' THEN 'plantilla_en_aprobacion' ELSE 'otro' END err,
      (SELECT count(*)::int FROM medical_records m WHERE m.appointment_id = cs.appointment_id AND m.deleted_at IS NULL) hc,
      (SELECT count(*)::int FROM medical_records m WHERE m.patient_id = cs.patient_id AND m.deleted_at IS NULL AND m.created_at > now() - interval '12 hours') hcp, a.status::text st
    FROM consulta_seguimientos cs JOIN appointments a ON a.id = cs.appointment_id WHERE cs.updated_at > now() - interval '7 days' ORDER BY cs.updated_at DESC LIMIT 30`);
  console.log(`ALTA ahora=${(await db.query(`SELECT ${f('now()')} t`)).rows[0].t} resumenes=${r.rowCount}`);
  for (const x of r.rows) console.log(`ALTA P${x.p} creado=${x.c} ultimo=${x.u} pendiente=${x.pend} intentos=${x.i} enviado=${x.env} conIndicaciones=${x.ind} conLoQueVimos=${x.vim} error=${x.err} historiaDelTurno=${x.hc} historiasHoy=${x.hcp} turno=${x.st}`);
  const m = await db.query(`SELECT ${f('created_at')} c, version v, appointment_id IS NOT NULL t FROM medical_records WHERE deleted_at IS NULL AND created_at > now() - interval '12 hours' ORDER BY created_at DESC LIMIT 20`);
  for (const x of m.rows) console.log(`ALTA historia guardada=${x.c} v=${x.v} conTurno=${x.t}`);
  const s = await db.query(`SELECT count(*) FILTER (WHERE wa_solo_gratis)::int g, count(*)::int n FROM doctor_reminder_settings`);
  console.log(`ALTA modo_sin_costo=${s.rows[0].g} de ${s.rows[0].n}`);
  await db.query('ROLLBACK'); await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
