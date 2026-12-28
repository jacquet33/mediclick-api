// Solo lectura, sin datos personales: prueba que las consultas del historial del paciente funcionan
// (columnas correctas) y cuenta cuántos eventos de cada tipo hay en total.
const { Pool } = require('pg');
(async () => {
  const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const pruebas = {
    turnos: `SELECT count(*) FILTER (WHERE a.created_at IS NOT NULL)::int reservas, count(a.paciente_confirmo_at)::int confirmo, count(a.whatsapp_reminder_sent_at)::int recordatorio, count(a.checked_in_at)::int llego, count(a.email_recordatorio_at)::int email, count(DISTINCT a.confirmado_por)::int via, count(DISTINCT a.created_by_type)::int origenes FROM appointments a JOIN organization_doctors od ON od.id = a.org_doctor_id JOIN doctors d ON d.id = od.doctor_id`,
    cobros: `SELECT count(*)::int n, count(anulado_at)::int anulados, count(numero)::int, count(fecha)::int, count(prestacion)::int, count(medio_pago)::int, count(obra_social)::int, count(factura_numero)::int FROM cobros_consulta`,
    pagos: `SELECT count(*)::int n, count(confirmed_at)::int confirmados, count(DISTINCT payment_type)::int tipos, count(method)::int FROM payments`,
    consentimientos: `SELECT count(*)::int n, count(revoked_at)::int revocados, count(accepted_at)::int, count(revoked_reason)::int FROM informed_consents`,
    seguimientos: `SELECT count(resumen_enviado_at)::int resumen, count(visto_at)::int visto, count(seguimiento_enviado_at)::int seg, count(seguimiento_respondido_at)::int resp, count(seguimiento_respuesta)::int, count(control_avisado_at)::int control, count(control_reservado_at)::int reservo FROM consulta_seguimientos`,
    espera: `SELECT count(*)::int n, count(notified_at)::int avisados, count(desired_date)::int FROM waitlist`,
    prestaciones: `SELECT count(*)::int n, count(realizada_at)::int realizadas, count(pieza)::int, count(caras)::int, count(estado)::int FROM prestaciones_odonto`,
    odontograma: `SELECT count(*)::int n FROM odontograma_historial`,
    docs_anulados: `SELECT count(*) FILTER (WHERE deleted_at IS NOT NULL)::int anulados, count(deleted_reason)::int FROM patient_documents`,
    records: `SELECT count(created_at)::int n FROM medical_records`,
  };
  for (const [k, sql] of Object.entries(pruebas)) {
    try { const r = (await db.query(sql)).rows[0]; console.log(`ALTA ${k} ok ${JSON.stringify(r)}`); }
    catch (e) { console.log(`ALTA ${k} ERROR ${String(e.message).slice(0, 120)}`); }
  }
  await db.end();
})();
