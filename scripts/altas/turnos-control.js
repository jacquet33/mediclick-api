// SOLO LECTURA. Mensajes que los pacientes mandaron para confirmar: solo antigüedad en horas, sin datos de nadie.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  await db.query('BEGIN TRANSACTION READ ONLY');
  const ev = (await db.query(`SELECT extract(epoch FROM now()-created_at)/3600 h, created_at, payload::text p FROM whatsapp_events WHERE kind = 'message' AND created_at > now() - interval '30 hours' ORDER BY created_at DESC LIMIT 200`)).rows;
  console.log(`ALTA entrantes_30h=${ev.length}`);
  for (const e of ev) {
    const c = (e.p.match(/digo ([A-Fa-f0-9]{6})/) || [])[1]; if (!c) continue;
    const a = (await db.query(`SELECT extract(epoch FROM $2::timestamptz-created_at)/3600 h, status FROM appointments WHERE upper(left(replace(id::text,'-',''),6)) = upper($1) LIMIT 1`, [c, e.created_at])).rows[0];
    console.log(`ALTA mensaje hace_h=${(+e.h).toFixed(1)} turno_creado_h_antes=${a ? (+a.h).toFixed(1) : 'no_hallado'} estado=${a ? a.status : '-'}`);
  }
  await db.query('ROLLBACK'); await db.end();
})().catch((e) => { console.log('ALTA error de consulta ' + (e.code || '')); process.exit(1); });
