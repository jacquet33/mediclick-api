// Lista las cuentas de médicos (emails enmascarados: el repo es público). Solo lectura.
const { Pool } = require('pg');
const mask = (e) => { const [u, d] = String(e || '').split('@'); const [n, ...t] = String(d || '').split('.'); return `${u.slice(0, 3)}***@${n.slice(0, 2)}***.${t.join('.')}`; };
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const r = await db.query(`SELECT d.email, d.last_name ILIKE '%bechelli%' AS bechelli, d.is_platform_admin AS admin, d.specialty, d.verification_status AS estado,
      to_char(d.created_at,'YYYY-MM-DD') AS alta, to_char(d.last_login_at,'YYYY-MM-DD') AS ingreso,
      (SELECT count(*) FROM appointments a JOIN organization_doctors od ON od.id = a.org_doctor_id WHERE od.doctor_id = d.id)::int AS turnos,
      (SELECT count(*) FROM medical_records m WHERE m.doctor_id = d.id)::int AS historias
    FROM doctors d WHERE d.cuenta_eliminada_at IS NULL ORDER BY d.created_at`);
  for (const x of r.rows) console.log(`ALTA cuenta ${mask(x.email)}${x.bechelli ? ' (Bechelli)' : ''}${x.admin ? ' (admin)' : ''} esp=${x.specialty || '-'} estado=${x.estado} alta=${x.alta} ingreso=${x.ingreso || 'nunca'} turnos=${x.turnos} historias=${x.historias}`);
  const s = await db.query(`SELECT count(*)::int n FROM staff WHERE COALESCE(is_active,true)`).catch(() => ({ rows: [{ n: '?' }] }));
  console.log(`ALTA secretarias activas=${s.rows[0].n}`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
