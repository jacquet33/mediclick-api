// SOLO LECTURA: cantidad de turnos y pacientes por cuenta. Sin nombres ni datos personales.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  await db.query('BEGIN TRANSACTION READ ONLY');
  const H = `(now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`;
  const r = await db.query(`SELECT d.last_name ILIKE '%bechelli%' b, d.is_platform_admin adm, od.id od, od.organization_id org, d.is_active act FROM doctors d JOIN organization_doctors od ON od.doctor_id = d.id WHERE d.last_name ILIKE '%bechelli%' OR d.is_platform_admin`);
  for (const x of r.rows) {
    const q = await db.query(`SELECT a.date - ${H} dia, a.status::text s, count(*)::int n FROM appointments a WHERE a.org_doctor_id = $1 AND a.date >= ${H} GROUP BY 1,2 ORDER BY 1,2`, [x.od]);
    const p = (await db.query(`SELECT count(*)::int n, count(*) FILTER (WHERE is_active)::int a FROM patients WHERE organization_id = $1`, [x.org])).rows[0];
    const t = (await db.query(`SELECT count(*)::int n, count(*) FILTER (WHERE updated_at > now() - interval '3 hours')::int m, count(*) FILTER (WHERE status = 'cancelled' AND cancelled_at > now() - interval '3 hours')::int c FROM appointments WHERE org_doctor_id = $1`, [x.od])).rows[0];
    console.log(`ALTA cuenta=${x.b ? 'Bechelli' : 'admin'} activa=${x.act} turnos_total=${t.n} modificados_3h=${t.m} cancelados_3h=${t.c} pacientes=${p.n} activos=${p.a}`);
    console.log(`ALTA   desde_hoy: ${q.rows.map((y) => `+${y.dia}d ${y.s}=${y.n}`).join(' | ') || 'ninguno'}`);
  }
  await db.query('ROLLBACK'); await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
