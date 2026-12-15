// Corrige "CODMED" por "COMED" en todos los textos de la Dra. Bechelli (consultorio, perfil, reservas, respuestas automáticas).
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const d = (await db.query(`SELECT d.id, od.id od, od.organization_id org FROM doctors d JOIN organization_doctors od ON od.doctor_id = d.id
                               WHERE d.last_name ILIKE '%bechelli%' AND d.cuenta_eliminada_at IS NULL ORDER BY d.created_at DESC LIMIT 1`)).rows[0];
  if (!d) { console.log('ALTA no hay cuenta'); return db.end(); }
  const T = [['organizations', 'id', d.org], ['doctors', 'id', d.id], ['booking_settings', 'org_doctor_id', d.od], ['doctor_reminder_settings', 'doctor_id', d.id], ['organization_doctors', 'id', d.od]];
  let total = 0; const donde = [];
  for (const [t, k, v] of T) {
    const cols = (await db.query(`SELECT column_name FROM information_schema.columns WHERE table_name = $1 AND data_type IN ('text','character varying')`, [t])).rows.map((x) => x.column_name);
    for (const c of cols) {
      const r = await db.query(`UPDATE ${t} SET "${c}" = regexp_replace("${c}", 'CODMED', 'COMED', 'gi') WHERE ${k} = $1 AND "${c}" ~* 'CODMED'`, [v]);
      if (r.rowCount) { total += r.rowCount; donde.push(`${t}.${c}`); }
    }
  }
  const dir = (await db.query(`SELECT address FROM organizations WHERE id = $1`, [d.org])).rows[0];
  console.log(`ALTA corregido en ${total} campo(s): ${donde.join(', ') || '-'} · dirección del consultorio: ${dir?.address || '-'}`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
