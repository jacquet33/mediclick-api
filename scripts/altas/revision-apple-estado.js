// Estado de la cuenta de revisión de Apple. SOLO LECTURA (transacción read only). Sin datos personales.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  await db.query('BEGIN TRANSACTION READ ONLY');
  const r = await db.query(`SELECT id, email, is_active, is_platform_admin, license_status, cuenta_eliminada_at IS NOT NULL AS eliminada, en_directorio,
      to_char(created_at,'YYYY-MM-DD') alta, to_char(last_login_at AT TIME ZONE 'America/Argentina/Buenos_Aires','YYYY-MM-DD HH24:MI') ingreso
    FROM doctors WHERE lower(email) = 'test.apple@tusrecetasmed.com' OR (last_name = 'Apple' AND first_name = 'Revisión')`);
  console.log(`ALTA cuentas encontradas=${r.rowCount}`);
  for (const d of r.rows) {
    const esTest = String(d.email).toLowerCase() === 'test.apple@tusrecetasmed.com';
    console.log(`ALTA email_test.apple=${esTest} activa=${d.is_active} eliminada=${d.eliminada} admin=${d.is_platform_admin} matricula=${d.license_status} directorio=${d.en_directorio} alta=${d.alta} ultimo_ingreso=${d.ingreso || 'nunca'}`);
    const s = await db.query(`SELECT plan, status, store, to_char(current_period_end,'YYYY-MM-DD') hasta, current_period_end > now() vigente FROM subscriptions WHERE doctor_id = $1 ORDER BY current_period_end DESC NULLS LAST LIMIT 3`, [d.id]);
    if (!s.rowCount) console.log('ALTA plan=ninguno');
    for (const x of s.rows) console.log(`ALTA plan=${x.plan} estado=${x.status} tipo=${x.store} hasta=${x.hasta} vigente=${x.vigente}`);
    const c = (await db.query(`SELECT (SELECT count(*) FROM patients p WHERE p.organization_id IN (SELECT organization_id FROM organization_doctors WHERE doctor_id = $1))::int pac,
      (SELECT count(*) FROM patients p WHERE p.organization_id IN (SELECT organization_id FROM organization_doctors WHERE doctor_id = $1) AND p.dni NOT LIKE '990000%')::int otros,
      (SELECT count(*) FROM appointments a JOIN organization_doctors od ON od.id = a.org_doctor_id WHERE od.doctor_id = $1 AND a.date >= (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date AND a.status <> 'cancelled')::int fut,
      (SELECT count(*) FROM medical_records WHERE doctor_id = $1)::int hc`, [d.id])).rows[0];
    console.log(`ALTA pacientes=${c.pac} pacientes_fuera_de_los_ficticios=${c.otros} turnos_desde_hoy=${c.fut} historias=${c.hc}`);
  }
  await db.query('ROLLBACK');
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
