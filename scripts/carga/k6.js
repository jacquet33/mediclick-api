// Prueba de carga de TusRecetasMed: 25 consultorios (médico + secretaria + app de iPhone en sala de espera).
// Corre SOLO contra el entorno de fiscalización. Fases:
//   realista — ritmo de una hora pico intensa: una consulta cada ~2-3 min por médico (≈7 veces más rápido que la realidad)
//   pico     — los mismos 75 usuarios sin pausas largas (≈10 veces la fase realista: como 250 consultorios)
//   rampa    — sube hasta 300 usuarios sin pausas, para encontrar el límite
import http from 'k6/http';
import { check, sleep } from 'k6';
import { SharedArray } from 'k6/data';
import exec from 'k6/execution';
import { Counter, Trend } from 'k6/metrics';

const BASE = __ENV.BASE || 'http://trm-fisc-api:3000';
const PERFIL = __ENV.PERFIL || 'todo';
const DATOS = new SharedArray('consultorios', () => JSON.parse(open('/carga/tokens.json')));
const recetas = new Counter('recetas_emitidas');
const hc = new Counter('historias_guardadas');
const tPdf = new Trend('pdf_ms', true);

const fases = {
  realista: { dur: '3m', start: 0 },
  pico: { dur: '4m', start: 190 },
  rampa: { start: 440 },
};
const incluir = (f) => PERFIL === 'todo' || PERFIL === f;

function escenarios() {
  const s = {};
  let desplazo = 0;
  const off = (f) => `${(PERFIL === 'todo' ? fases[f].start : 0) + desplazo}s`;
  for (const f of ['realista', 'pico']) {
    if (!incluir(f)) continue;
    s[`medicos_${f}`] = { executor: 'constant-vus', vus: 25, duration: fases[f].dur, startTime: off(f), exec: 'medico', tags: { fase: f }, env: { FASE: f } };
    s[`secretarias_${f}`] = { executor: 'constant-vus', vus: 25, duration: fases[f].dur, startTime: off(f), exec: 'secretaria', tags: { fase: f }, env: { FASE: f } };
    s[`salaespera_${f}`] = { executor: 'constant-vus', vus: 25, duration: fases[f].dur, startTime: off(f), exec: 'salaEspera', tags: { fase: f }, env: { FASE: f } };
  }
  if (incluir('rampa')) {
    s.rampa = {
      executor: 'ramping-vus', startVUs: 25, startTime: off('rampa'), exec: 'mezcla', tags: { fase: 'rampa' }, env: { FASE: 'rampa' },
      stages: [{ duration: '1m', target: 75 }, { duration: '1m', target: 150 }, { duration: '1m', target: 225 }, { duration: '1m', target: 300 }, { duration: '1m', target: 300 }, { duration: '20s', target: 0 }],
      gracefulRampDown: '10s',
    };
  }
  return s;
}

const umbral = {};
for (const f of ['realista', 'pico', 'rampa']) {
  umbral[`http_req_duration{fase:${f}}`] = ['p(95)<1500'];
  umbral[`http_req_failed{fase:${f}}`] = ['rate<0.01'];
  for (const ep of ['agenda', 'ficha', 'historia', 'hc_guardar', 'buscar', 'medicamentos', 'receta', 'pdf', 'estado', 'turno_nuevo', 'dashboard']) {
    umbral[`http_req_duration{fase:${f},ep:${ep}}`] = ['p(95)<5000'];
    umbral[`http_req_failed{fase:${f},ep:${ep}}`] = ['rate<1'];
  }
}

export const options = {
  scenarios: escenarios(),
  thresholds: umbral,
  summaryTrendStats: ['avg', 'p(50)', 'p(95)', 'p(99)', 'max', 'count'],
  discardResponseBodies: false,
  noConnectionReuse: false,
  insecureSkipTLSVerify: true,
  // Con dos réplicas, el nombre resuelve a las dos IP: cada conexión nueva va a una distinta
  dns: { ttl: '0', select: 'roundRobin', policy: 'any' },
};

const hoy = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const dia = (d) => new Date(Date.now() - 3 * 3600e3 + d * 86400e3).toISOString().slice(0, 10);
const azar = (a) => a[Math.floor(Math.random() * a.length)];
const pausa = (realista, pico) => sleep(__ENV.FASE === 'realista' ? realista * (0.6 + Math.random() * 0.8) : __ENV.FASE === 'pico' ? pico * (0.5 + Math.random()) : 0.2 + Math.random() * 0.3);

function consultorio() {
  return DATOS[(exec.vu.idInTest - 1) % DATOS.length];
}
function cab(c, extra) {
  // Cada usuario simulado con su propia IP (como en la realidad), para que el límite de intentos sea por usuario
  const v = exec.vu.idInTest;
  return Object.assign({ Authorization: `Bearer ${c.token}`, 'x-organization-id': c.org, 'Content-Type': 'application/json', 'CF-Connecting-IP': `10.77.${Math.floor(v / 250)}.${(v % 250) + 1}` }, extra || {});
}
// Diagnóstico: cada pedido fallido o lento deja una línea con su código y en qué se fue el tiempo
function anotar(r, ep, ok) {
  const t = r.timings;
  if (!ok || t.duration > 800) {
    let msg = '';
    try { msg = String((r.json() || {}).message || '').slice(0, 60); } catch (e) { msg = String(r.error || '').slice(0, 60); }
    console.log(`DIAG ep=${ep} status=${r.status} total=${Math.round(t.duration)} bloqueado=${Math.round(t.blocked)} conexion=${Math.round(t.connecting)} espera=${Math.round(t.waiting)} recibir=${Math.round(t.receiving)} msg=${msg.replace(/\s+/g, '_')}`);
  }
}
function get(c, url, ep) {
  const r = http.get(`${BASE}${url}`, { headers: cab(c), tags: { ep, name: ep } });
  const ok = r.status === 200;
  check(r, { [`${ep} 200`]: () => ok });
  anotar(r, ep, ok);
  return r;
}
function post(c, url, body, ep, extra, esperados) {
  const r = http.post(`${BASE}${url}`, JSON.stringify(body), { headers: cab(c, extra), tags: { ep, name: ep }, responseCallback: esperados ? http.expectedStatuses({ min: 200, max: 399 }, ...esperados) : undefined });
  const ok = r.status >= 200 && r.status < 300 || (esperados || []).includes(r.status);
  check(r, { [`${ep} ok`]: () => ok });
  anotar(r, ep, ok);
  return r;
}

// Médico: una consulta completa
export function medico() {
  const c = consultorio();
  if (Math.random() < 0.1) {  // abre el inicio (dashboard), como el portal desde la Fase 1: agenda de hoy + contadores
    get(c, `/api/v1/appointments?date=${hoy()}`, 'dashboard');
    get(c, `/api/v1/appointments/counts?from=${dia(-7)}&to=${hoy()}`, 'dashboard');
    get(c, `/api/v1/appointments/counts?from=${dia(-30)}&to=${hoy()}`, 'dashboard');
    get(c, `/api/v1/patients?limit=1`, 'dashboard');
  }
  get(c, `/api/v1/appointments?date=${hoy()}`, 'agenda');
  pausa(8, 1);
  const pac = azar(c.pacientes);
  const turno = c.turnosHoy.length ? azar(c.turnosHoy) : null;
  if (turno) {
    const r = http.patch(`${BASE}/api/v1/appointments/${turno}/status`, JSON.stringify({ status: 'confirmed' }), { headers: cab(c), tags: { ep: 'estado', name: 'estado' }, responseCallback: http.expectedStatuses(200, 400) });
    anotar(r, 'estado', r.status === 200 || r.status === 400);
    if (r.status === 400) {
      const r2 = http.patch(`${BASE}/api/v1/appointments/${turno}/status`, JSON.stringify({ status: 'no_show' }), { headers: cab(c), tags: { ep: 'estado', name: 'estado' }, responseCallback: http.expectedStatuses(200, 400) });
      anotar(r2, 'estado', r2.status === 200 || r2.status === 400);
    }
  }
  get(c, `/api/v1/patients/${pac}/ficha`, 'ficha');
  get(c, `/api/v1/medical-records?patient_id=${pac}`, 'historia');
  pausa(25, 2);
  const r = post(c, '/api/v1/medical-records', {
    patientId: pac, chiefComplaint: 'Control (prueba de carga)', diagnosis: 'Control de salud',
    presentIllness: 'Texto de prueba de carga, sin datos reales. '.repeat(6), physicalExam: 'Normal', treatmentPlan: 'Control en 30 días',
  }, 'hc_guardar');
  if (r.status === 201 || r.status === 200) hc.add(1);
  if (Math.random() < 0.3) {  // 3 de cada 10 consultas terminan con receta
    for (const q of ['am', 'amox', 'amoxi']) { get(c, `/api/v1/medicamentos?q=${q}&limit=40`, 'medicamentos'); sleep(0.25); }
    const rx = post(c, '/api/v1/prescriptions', {
      patientId: pac, diagnosis: 'Faringitis aguda', diagnosisCode: 'J02.9', notes: 'prueba de carga',
      items: [{ genericName: 'Ibuprofeno', medicationName: 'Ibupirac', presentation: '400 mg comp. x 20', pharmaceuticalForm: 'Comprimidos', dosage: '1 comprimido', frequency: 'Cada 8 horas', duration: '5 días', quantity: 1 }],
    }, 'receta', { 'x-segundo-factor': c.sf });
    if (rx.status === 201 || rx.status === 200) {
      recetas.add(1);
      const id = rx.json('id');
      const p = http.get(`${BASE}/api/v1/prescriptions/${id}/pdf`, { headers: cab(c), tags: { ep: 'pdf', name: 'pdf' }, responseType: 'binary' });
      check(p, { 'pdf 200': (x) => x.status === 200 });
      anotar(p, 'pdf', p.status === 200);
      tPdf.add(p.timings.duration);
    }
  }
  pausa(60, 2);
}

// Secretaria: agenda, búsqueda de pacientes y turnos nuevos
export function secretaria() {
  const c = consultorio();
  get(c, `/api/v1/appointments?date=${hoy()}`, 'agenda');
  pausa(10, 1);
  for (const q of ['go', 'gom', 'gomez']) { get(c, `/api/v1/patients?search=${q}&limit=8`, 'buscar'); sleep(0.3); }
  pausa(10, 1);
  if (Math.random() < 0.5) {
    const d = dia(15 + Math.floor(Math.random() * 45));
    const slot = Math.floor(Math.random() * 15);
    const h = (m) => `${String(15 + Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    post(c, '/api/v1/appointments', { patientId: azar(c.pacientes), date: d, startTime: h(slot * 20), endTime: h(slot * 20 + 20), reason: 'Prueba de carga' }, 'turno_nuevo', null, [409]);
  }
  get(c, `/api/v1/appointments?from=${hoy()}&to=${dia(7)}`, 'agenda');
  pausa(40, 2);
}

// App de iPhone con la sala de espera abierta: refresca cada 30 s
export function salaEspera() {
  const c = consultorio();
  // Los celulares reales no refrescan todos en el mismo segundo: cada uno arranca en un momento distinto
  if (exec.vu.iterationInScenario === 0 && __ENV.FASE === 'realista') sleep(Math.random() * 30);
  get(c, `/api/v1/appointments?date=${hoy()}`, 'agenda');
  sleep(__ENV.FASE === 'realista' ? 30 : 3);
}

// Rampa: mezcla de los tres perfiles
export function mezcla() {
  const r = exec.vu.idInTest % 3;
  if (r === 0) medico(); else if (r === 1) secretaria(); else salaEspera();
}

export function handleSummary(data) {
  // Solo números agregados: tiempos, cantidades y errores por fase y por tipo de pedido
  const m = data.metrics;
  const out = { perfil: PERFIL, fases: {}, extra: {} };
  for (const [k, v] of Object.entries(m)) {
    const f = /fase:(\w+)/.exec(k), ep = /ep:(\w+)/.exec(k);
    if (!f) continue;
    out.fases[f[1]] = out.fases[f[1]] || { eps: {} };
    if (k.startsWith('http_req_duration') && !ep) out.fases[f[1]].tiempos = v.values;
    if (k.startsWith('http_req_failed') && !ep) out.fases[f[1]].errores = v.values.rate;
    if (k.startsWith('http_req_duration') && ep) out.fases[f[1]].eps[ep[1]] = { p50: v.values['p(50)'], p95: v.values['p(95)'], p99: v.values['p(99)'], max: v.values.max, n: v.values.count };
    if (k.startsWith('http_req_failed') && ep) { out.fases[f[1]].fallas = out.fases[f[1]].fallas || {}; out.fases[f[1]].fallas[ep[1]] = v.values.rate; }
  }
  for (const k of ['recetas_emitidas', 'historias_guardadas', 'pdf_ms', 'http_reqs', 'iterations', 'vus_max', 'checks']) if (m[k]) out.extra[k] = m[k].values;
  return { '/carga/resultado.json': JSON.stringify(out), stdout: 'CARGA fin\n' };
}
