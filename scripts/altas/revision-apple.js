// Cuenta de prueba para la revisión de Apple. Oculta al público: fuera del directorio y sin página de reservas.
// No define una contraseña conocida: crea la cuenta con una clave aleatoria que se descarta y pide el
// enlace de "Olvidé mi contraseña" al email del soporte, para que el dueño elija la clave.
// Sólo datos ficticios. No imprime datos personales.
const { Pool } = require('pg');
const crypto = require('crypto');
const EMAIL = 'support@tusrecetasmed.com';
const API = `http://127.0.0.1:${process.env.PORT || 3000}/api/v1`;
const post = (p, b) => fetch(API + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  let d = (await db.query(`SELECT id, last_name FROM doctors WHERE lower(email) = $1`, [EMAIL])).rows[0];
  if (d && d.last_name !== 'Apple') { console.log('ALTA ese email ya pertenece a otra cuenta, no toco nada'); return db.end(); }
  if (!d) {
    const r = await post('/auth/register', { email: EMAIL, password: crypto.randomBytes(18).toString('base64url') + 'Aa1!',
      firstName: 'Revisión', lastName: 'Apple', medicalLicense: 'MP 99999', specialty: 'Clínica médica' });
    console.log(`ALTA registro HTTP ${r.status}`);
    d = (await db.query(`SELECT id, last_name FROM doctors WHERE lower(email) = $1`, [EMAIL])).rows[0];
    if (!d) { console.log('ALTA no se creó la cuenta'); return db.end(); }
  }
  const od = (await db.query(`SELECT id, organization_id FROM organization_doctors WHERE doctor_id = $1 AND is_owner LIMIT 1`, [d.id])).rows[0];
  // Oculta al público
  await db.query(`UPDATE doctors SET en_directorio = false WHERE id = $1`, [d.id]);
  await db.query(`UPDATE booking_settings SET is_enabled = false WHERE org_doctor_id = $1`, [od.id]);
  await db.query(`UPDATE organizations SET name = 'Consultorio de prueba (revisión)' WHERE id = $1`, [od.organization_id]);
  // Plan sin cargo 3 meses
  const act = (await db.query(`SELECT 1 FROM subscriptions WHERE doctor_id = $1 AND status = 'active' AND current_period_end > now()`, [d.id])).rowCount;
  if (!act) await db.query(`INSERT INTO subscriptions (doctor_id, plan, status, store, store_product_id, current_period_start, current_period_end)
                            VALUES ($1, 'pro', 'active', 'manual', 'pro', now(), now() + interval '3 months')`, [d.id]);
  // Pacientes ficticios, sin teléfono (no reciben WhatsApp)
  const P = [['Lucía', 'Ejemplo', '99000001', 'OSDE'], ['Martín', 'Demo', '99000002', 'IOSPER'], ['Carla', 'Prueba', '99000003', 'Particular'], ['Jorge', 'Ficticio', '99000004', 'Swiss Medical']];
  const ids = [];
  for (const [n, a, dni, os] of P) {
    let p = (await db.query(`SELECT id FROM patients WHERE organization_id = $1 AND dni = $2`, [od.organization_id, dni])).rows[0];
    if (!p) p = (await db.query(`INSERT INTO patients (organization_id, first_name, last_name, dni, date_of_birth, insurance_provider, primary_doctor_id, notes)
                                 VALUES ($1, $2, $3, $4, '1985-05-10', $5, $6, 'Paciente ficticio para la revisión de Apple') RETURNING id`,
                                [od.organization_id, n, a, dni, os, d.id])).rows[0];
    ids.push(p.id);
  }
  // Turnos de hoy y mañana (hora Argentina)
  const ar = new Date(Date.now() - 3 * 3600e3); const hoy = ar.toISOString().slice(0, 10);
  const man = new Date(ar.getTime() + 864e5).toISOString().slice(0, 10);
  const T = [[hoy, '17:00', '17:30', 0, 'Control'], [hoy, '18:00', '18:30', 1, 'Chequeo anual'], [man, '10:00', '10:30', 2, 'Consulta'], [man, '11:00', '11:30', 3, 'Resultados de análisis']];
  let n = 0;
  for (const [f, i, e, k, m] of T) {
    const ya = (await db.query(`SELECT 1 FROM appointments WHERE org_doctor_id = $1 AND date = $2 AND start_time = $3::time AND status <> 'cancelled'`, [od.id, f, i])).rowCount;
    if (ya) continue;
    await db.query(`INSERT INTO appointments (organization_id, org_doctor_id, patient_id, date, start_time, end_time, status, reason, is_first_visit, is_online, created_by_type, created_by_id)
                    VALUES ($1, $2, $3, $4, $5::time, $6::time, 'confirmed', $7, false, false, 'doctor', $8)`, [od.organization_id, od.id, ids[k], f, i, e, m, d.id]);
    n++;
  }
  const r2 = await post('/auth/forgot-password', { email: EMAIL });
  const vis = (await db.query(`SELECT d.en_directorio, bs.is_enabled FROM doctors d LEFT JOIN booking_settings bs ON bs.org_doctor_id = $2 WHERE d.id = $1`, [d.id, od.id])).rows[0];
  console.log(`ALTA cuenta revisión lista · directorio=${vis.en_directorio} · página de reservas=${vis.is_enabled} · plan activo · ${ids.length} pacientes ficticios · ${n} turnos nuevos · enlace para elegir contraseña enviado (HTTP ${r2.status})`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
