// Bechelli: agenda abierta todos los martes de enero 2027, 8 a 14 h, turnos de 30 min.
// Asegura el horario semanal del martes y que la página deje reservar hasta el 31/01. Informa los turnos libres por martes.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const bs = (await db.query(`SELECT bs.id, bs.org_doctor_id od, bs.max_days_in_advance m, bs.is_enabled FROM booking_settings bs WHERE bs.public_slug = 'antonella-bechelli'`)).rows[0];
  if (!bs) { console.log('ALTA no hay página'); return db.end(); }
  const hoy = new Date(Date.now() - 3 * 3600e3);
  const dias = Math.ceil((Date.UTC(2027, 0, 31) - Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), hoy.getUTCDate())) / 864e5) + 1;
  const nuevoMax = Math.max(Number(bs.m) || 0, dias);
  await db.query(`UPDATE booking_settings SET max_days_in_advance = $2, is_enabled = true WHERE id = $1`, [bs.id, nuevoMax]);
  const h = (await db.query(`SELECT to_char(start_time,'HH24:MI') i, to_char(end_time,'HH24:MI') e, slot_duration s, is_active FROM doctor_schedules WHERE org_doctor_id = $1 AND day_of_week = 2`, [bs.od]).catch(() => ({ rows: [] }))).rows;
  console.log(`ALTA anticipación máxima: ${bs.m} → ${nuevoMax} días · horario del martes: ${h.map((x) => `${x.i}-${x.e} cada ${x.s} min${x.is_active === false ? ' (inactivo)' : ''}`).join(', ') || 'NO CARGADO'}`);
  for (const f of ['2027-01-05', '2027-01-12', '2027-01-19', '2027-01-26']) {
    const j = await (await fetch(`http://127.0.0.1:${process.env.PORT || 3000}/api/v1/public/booking/antonella-bechelli/slots?date=${f}`)).json().catch(() => []);
    const arr = Array.isArray(j) ? j : [];
    console.log(`ALTA ${f}: ${arr.filter((x) => x.isAvailable).length} libres (${arr.filter((x) => x.isAvailable).map((x) => x.startTime.slice(0, 5)).join(' ')}) · ${arr.filter((x) => !x.isAvailable).length} ocupados`);
  }
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
