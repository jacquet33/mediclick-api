// Configura el consultorio de la Dra. Antonella Bechelli (primer caso piloto) una vez que ella creó su cuenta.
// Corre DENTRO del contenedor de la API. Sólo datos profesionales públicos; no imprime email ni DNI.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const d = (await db.query(
    `SELECT d.id, od.id AS od_id, od.organization_id AS org
       FROM doctors d JOIN organization_doctors od ON od.doctor_id = d.id AND od.is_owner
      WHERE d.last_name ILIKE '%bechelli%' AND d.cuenta_eliminada_at IS NULL
      ORDER BY d.created_at DESC LIMIT 1`)).rows[0];
  if (!d) { console.log('ALTA pendiente: todavía no hay una cuenta con apellido Bechelli'); await db.end(); return; }
  const c = await db.connect();
  try {
    await c.query('BEGIN');
    await c.query(`UPDATE doctors SET phone = '5493442311989', specialty = 'Medicina clínica', title_prefix = COALESCE(title_prefix, 'Dra.') WHERE id = $1`, [d.id]);
    await c.query(`UPDATE organizations SET name = 'Dra. Antonella Bechelli · Médica clínica', address = 'Ameghino 131 (Comed)',
                   city = 'Concepción del Uruguay', province = 'Entre Ríos', postal_code = '3260', phone = '5493442311989',
                   default_slot_duration = 40 WHERE id = $1`, [d.org]);
    // Agenda: martes de 8 a 14, turnos de 40 minutos (reemplaza la agenda por defecto)
    await c.query(`DELETE FROM doctor_schedules WHERE org_doctor_id = $1`, [d.od_id]);
    await c.query(`INSERT INTO doctor_schedules (org_doctor_id, day_of_week, start_time, end_time, slot_duration_minutes, max_patients_per_slot)
                   VALUES ($1, 2, '08:00', '14:00', 40, 1)`, [d.od_id]);
    // Página de reservas activa, con slug lindo si está libre
    let bs = (await c.query(`SELECT public_slug FROM booking_settings WHERE org_doctor_id = $1`, [d.od_id])).rows[0];
    if (!bs) {
      await c.query(`INSERT INTO booking_settings (org_doctor_id, public_slug, is_enabled) VALUES ($1, 'antonella-bechelli', true)`, [d.od_id]);
    } else {
      const libre = (await c.query(`SELECT 1 FROM booking_settings WHERE public_slug = 'antonella-bechelli' AND org_doctor_id <> $1`, [d.od_id])).rowCount === 0;
      await c.query(`UPDATE booking_settings SET is_enabled = true ${libre ? ", public_slug = 'antonella-bechelli'" : ''} WHERE org_doctor_id = $1`, [d.od_id]);
    }
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
  const slug = (await db.query(`SELECT public_slug FROM booking_settings WHERE org_doctor_id = $1`, [d.od_id])).rows[0].public_slug;
  const lic = (await db.query(`SELECT license_status FROM doctors WHERE id = $1`, [d.id])).rows[0].license_status;
  const turnos = (await db.query(`SELECT count(*)::int n FROM appointments WHERE org_doctor_id = $1 AND date >= CURRENT_DATE AND status NOT IN ('cancelled')`, [d.od_id])).rows[0].n;
  console.log(`ALTA OK agenda martes 8-14 (40 min) · Ameghino 131 Comed · página https://tusrecetasmed.com/${slug} · matrícula ${lic} · turnos futuros ${turnos}`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
