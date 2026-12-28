// Solo lectura y sin datos personales: qué mensajes de WhatsApp hubo con el turno de código B5490D
// (entrantes, enviados por el sistema y enviados desde el celular del consultorio). Muestra solo hora y tipo.
const { Pool } = require('pg');
const CODIGO = 'B5490D';
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const hora = (t) => (t ? new Date(t).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : '-');
  const t = (await db.query(
    `SELECT a.id, a.status, a.paciente_confirmo_at, a.confirmado_por, a.whatsapp_reminder_requested_at, a.created_at,
            right(regexp_replace(COALESCE(a.whatsapp_reminder_phone, p.phone, ''), '\\D', '', 'g'), 10) AS clave
       FROM appointments a JOIN patients p ON p.id = a.patient_id
      WHERE upper(left(replace(a.id::text, '-', ''), 6)) = $1 ORDER BY a.created_at DESC LIMIT 1`, [CODIGO])).rows[0];
  if (!t) { console.log('ALTA no se encontró el turno'); await db.end(); return; }
  console.log(`ALTA turno: estado=${t.status} · reservado ${hora(t.created_at)} · pidió WhatsApp ${hora(t.whatsapp_reminder_requested_at)} · confirmó ${hora(t.paciente_confirmo_at)} por ${t.confirmado_por || '-'}`);
  const ev = [];
  const clasif = (s) => {
    const x = String(s || '').toLowerCase();
    if (/c[oó]digo\s+[a-f0-9]{6}/.test(x)) return 'pedido de confirmación con código';
    if (/^\s*(si|sí|confirmo|ok)\s*[.!]?\s*$/.test(x)) return '"SI"';
    if (x.includes('quedó confirmado')) return 'texto "¡Gracias! … quedó confirmado"';
    if (x.includes('quedó agendado')) return 'texto "¡Listo! … quedó agendado"';
    if (x.includes('cancelamos tu turno')) return 'texto de cancelación';
    if (x.includes('gracias') && x.includes('saludos')) return 'texto "Gracias saludos"';
    if (x.includes('recibimos tu mensaje')) return 'respuesta automática genérica';
    return `otro texto (${x.length} caracteres)`;
  };
  // Entrantes del paciente
  for (const r of (await db.query(
    `SELECT created_at, payload FROM whatsapp_events WHERE kind = 'message' AND created_at > now() - interval '3 days'
       AND right(regexp_replace(COALESCE(from_phone, ''), '\\D', '', 'g'), 10) = $1 ORDER BY created_at`, [t.clave])).rows) {
    const m = r.payload?.value?.messages?.[0] || r.payload?.messages?.[0] || r.payload || {};
    const txt = m?.text?.body || m?.button?.text || m?.interactive?.button_reply?.title || '';
    ev.push([r.created_at, `ENTRA del paciente: ${clasif(txt)}${m?.button || m?.interactive ? ' (botón)' : ''}`]);
  }
  // Enviados por el sistema (API)
  for (const r of (await db.query(
    `SELECT tipo, created_at, wamid IS NOT NULL AS ok FROM whatsapp_envios WHERE created_at > now() - interval '3 days'
       AND right(regexp_replace(COALESCE(telefono, ''), '\\D', '', 'g'), 10) = $1 ORDER BY created_at`, [t.clave])).rows) {
    ev.push([r.created_at, `SALE del sistema: tipo=${r.tipo}${r.ok ? '' : ' (sin id de Meta)'}`]);
  }
  // Enviados desde la app WhatsApp Business del celular (Meta los informa como "echo")
  for (const r of (await db.query(
    `SELECT x.created_at, e FROM whatsapp_events x, jsonb_array_elements(COALESCE(x.payload->'value'->'message_echoes', '[]'::jsonb)) e
      WHERE x.kind = 'other' AND x.payload->>'field' = 'smb_message_echoes' AND x.created_at > now() - interval '3 days'
        AND right(regexp_replace(COALESCE(e->>'to', ''), '\\D', '', 'g'), 10) = $1 ORDER BY x.created_at`, [t.clave]).catch(() => ({ rows: [] }))).rows) {
    ev.push([r.created_at, `SALE desde el celular (WhatsApp Business): ${clasif(r.e?.text?.body)}${r.e?.type && r.e.type !== 'text' ? ' · ' + r.e.type : ''}`]);
  }
  // Mensajes borrados o editados desde el celular
  for (const r of (await db.query(
    `SELECT x.created_at, x.payload->>'field' AS f FROM whatsapp_events x WHERE x.kind = 'other' AND x.created_at > now() - interval '3 days'
       AND x.payload::text ILIKE '%' || $1 || '%' AND x.payload->>'field' <> 'smb_message_echoes'`, [t.clave]).catch(() => ({ rows: [] }))).rows) {
    ev.push([r.created_at, `Evento de Meta: ${r.f}`]);
  }
  ev.sort((a, b) => new Date(a[0]) - new Date(b[0]));
  for (const [at, d] of ev) console.log(`ALTA ${hora(at)} · ${d}`);
  if (!ev.length) console.log('ALTA no hay mensajes registrados para ese número en los últimos 3 días');
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
