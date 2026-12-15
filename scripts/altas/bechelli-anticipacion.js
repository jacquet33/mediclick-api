// Bechelli: permite reservar hoy los turnos que faltan antes de las 12 (anticipación mínima 0 h). Imprime el valor anterior.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const r = (await db.query(`SELECT bs.id, bs.min_hours_in_advance v FROM booking_settings bs WHERE bs.public_slug = 'antonella-bechelli'`)).rows[0];
  if (!r) { console.log('ALTA no hay página'); return db.end(); }
  await db.query(`UPDATE booking_settings SET min_hours_in_advance = 0 WHERE id = $1`, [r.id]);
  const hoy = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const j = await (await fetch(`http://127.0.0.1:${process.env.PORT || 3000}/api/v1/public/booking/antonella-bechelli/slots?date=${hoy}`)).json().catch(() => []);
  const arr = Array.isArray(j) ? j : [];
  console.log(`ALTA anticipación mínima: antes ${r.v} h, ahora 0 h · hoy libres ${arr.filter((x) => x.isAvailable).map((x) => x.startTime.slice(0, 5)).join(' ') || '-'} | ocupados ${arr.filter((x) => !x.isAvailable).map((x) => x.startTime.slice(0, 5)).join(' ')}`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
