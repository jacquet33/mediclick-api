// Solo lectura: la página del turno y el .ics responden (no confirma ni cancela nada). Sin datos personales.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const cols = await db.query(`SELECT count(*)::int n FROM information_schema.columns WHERE table_name='appointments' AND column_name IN ('email_confirmacion_at','email_recordatorio_at','confirmado_por')`);
  const t = (await db.query(`SELECT br.confirmation_token tk FROM booking_requests br JOIN appointments a ON a.id = br.appointment_id WHERE a.date >= current_date ORDER BY br.created_at DESC LIMIT 1`)).rows[0];
  const b = `http://127.0.0.1:${process.env.PORT || 3000}/api/v1/public/booking/status/${t?.tk}`;
  const p = await fetch(b + '/turno'); const html = await p.text();
  const i = await fetch(b + '/calendario.ics'); const ics = await i.text();
  console.log(`ALTA columnas=${cols.rows[0].n}/3 · pagina=${p.status} botones=${/Sí, asisto/.test(html)} formulario_datos=${/Completar mis datos/.test(html)} · ics=${i.status} ${i.headers.get('content-type')} vevent=${/BEGIN:VEVENT/.test(ics)} dtstart=${(ics.match(/DTSTART:(\d{8}T\d{4})/) || [])[1] ? 'ok' : 'no'}`);
  const fs = require('fs'); let envf = ''; for (const f of ['/app/.env', '/app/.env.production']) { try { envf += fs.readFileSync(f, 'utf8'); } catch {} }
  console.log(`ALTA smtp: env=${!!process.env.SMTP_HOST} archivo=${/^SMTP_HOST=\S+/m.test(envf)} claves=${Object.keys(process.env).filter((k) => /SMTP|MAIL|RESEND|BREVO/i.test(k)).join(',') || '-'}`);
  const log = await db.query(`SELECT count(*)::int n FROM information_schema.tables WHERE table_name = 'email_log'`).catch(() => ({ rows: [{ n: 0 }] }));
  console.log(`ALTA tabla email_log=${log.rows[0].n}`);
  await db.end();
})().catch((e) => { console.log('ALTA error', String(e.message).slice(0, 200)); process.exit(1); });
