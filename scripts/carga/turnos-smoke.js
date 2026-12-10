// Corre DENTRO de la API de fiscalización: prueba crear y reprogramar turnos con un médico de carga.
// Sin servicios externos (los pacientes de carga no pidieron WhatsApp). Deja los turnos de prueba cancelados.
if (process.env.ENTORNO !== 'fiscalizacion') { console.error('Solo en fiscalización'); process.exit(1); }
const { Pool } = require('pg');
const jwt = require('jsonwebtoken');
const BASE = 'http://127.0.0.1:' + (process.env.PORT || 3000);
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  const d = (await db.query(`SELECT d.id, d.email, od.organization_id org FROM doctors d JOIN organization_doctors od ON od.doctor_id = d.id
                              WHERE d.email = 'medico-01@carga.invalid' LIMIT 1`)).rows[0];
  if (!d) throw new Error('no hay médico de carga');
  const pac = (await db.query(`SELECT id FROM patients WHERE organization_id = $1 ORDER BY dni LIMIT 2`, [d.org])).rows.map((r) => r.id);
  const token = jwt.sign({ sub: d.id, email: d.email, role: 'doctor', userType: 'doctor' }, process.env.JWT_SECRET, { expiresIn: '10m' });
  const H = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, 'x-organization-id': d.org };
  const call = async (m, p, b) => { const r = await fetch(BASE + p, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }); let j = null; try { j = await r.json(); } catch {} return { s: r.status, j }; };
  // Un día dentro de 20 días, a horas raras para no chocar con la carga sembrada
  const f = new Date(Date.now() + 20 * 864e5).toISOString().slice(0, 10);
  const out = (n, ok, extra = '') => console.log(`SMOKE ${ok ? 'OK ' : 'FALLA'} ${n}${extra ? ' · ' + extra : ''}`);
  const ids = [];
  try {
    let r = await call('POST', '/api/v1/appointments', { patientId: pac[0], date: f, startTime: '21:00', endTime: '21:20', reason: 'Prueba' });
    const a1 = r.j?.appointment?.id; if (a1) ids.push(a1); out('crear turno', r.s === 201 && !!a1, `HTTP ${r.s} ${r.j?.message || ''}`);
    r = await call('POST', '/api/v1/appointments', { patientId: pac[1], date: f, startTime: '22:00', endTime: '22:20', reason: 'Prueba' });
    const a2 = r.j?.appointment?.id; if (a2) ids.push(a2); out('crear segundo turno', r.s === 201 && !!a2, `HTTP ${r.s}`);
    r = await call('PATCH', `/api/v1/appointments/${a1}/reschedule`, { date: f, startTime: '9:30 p. m.' });
    const ap = r.j?.appointment; out('reprogramar (hora 12 h, duración conservada)', r.s === 200 && String(ap?.start_time).startsWith('21:30') && String(ap?.end_time).startsWith('21:50'), `HTTP ${r.s} ${ap?.start_time}-${ap?.end_time} whatsapp=${r.j?.whatsapp}`);
    r = await call('PATCH', `/api/v1/appointments/${a1}/reschedule`, { date: f, startTime: '22:10' });
    out('superposición → 409', r.s === 409, `HTTP ${r.s} ${r.j?.message || ''}`);
    r = await call('PATCH', `/api/v1/appointments/${a1}/reschedule`, { date: f, startTime: '22:10', forceCreate: true });
    out('forzar superposición', r.s === 200 && !!r.j?.warnings, `HTTP ${r.s}`);
    r = await call('PATCH', `/api/v1/appointments/${a1}/reschedule`, { date: '2020-01-01', startTime: '10:00' });
    out('fecha pasada → 400', r.s === 400, `HTTP ${r.s} ${r.j?.message || ''}`);
    r = await call('PATCH', `/api/v1/appointments/${a1}/reschedule`, { date: f, startTime: 'abc' });
    out('hora inválida → 400', r.s === 400, `HTTP ${r.s} ${r.j?.message || ''}`);
    const fila = (await db.query(`SELECT whatsapp_reminder_sent_at FROM appointments WHERE id = $1`, [a1])).rows[0];
    out('recordatorio reprogramado (sent_at vacío)', fila && fila.whatsapp_reminder_sent_at === null);
    r = await call('GET', `/api/v1/appointments/available-slots?doctor_id=${d.id}&date=${f}`);
    out('horarios libres', r.s === 200 && Array.isArray(r.j), `HTTP ${r.s} ${Array.isArray(r.j) ? r.j.length + ' horarios' : ''}`);
  } finally {
    for (const id of ids) await call('PATCH', `/api/v1/appointments/${id}/status`, { status: 'cancelled', cancelReason: 'prueba automática' });
    const r2 = (await db.query(`SELECT count(*)::int n FROM appointments WHERE id = ANY($1) AND status = 'cancelled'`, [ids])).rows[0].n;
    console.log(`SMOKE limpieza ${r2}/${ids.length} turnos de prueba cancelados`);
    await db.end();
  }
})().catch((e) => { console.error('SMOKE FALLA error', e.message); process.exit(1); });
