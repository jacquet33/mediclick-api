/**
 * Turno por médico y día: quien va a dar, mover o reactivar un turno toma este bloqueo dentro de su transacción,
 * recién ahí mira si el horario está libre, y guarda. Un segundo pedido para el mismo médico y día (de esta copia
 * de la API o de la otra) espera a que el primero termine y ya lo ve ocupado.
 * Otros médicos y otros días no esperan. Se libera solo al confirmar o deshacer la transacción.
 * Orden fijo para no trabarse: primero la agenda, después la fila del turno.
 */
export const bloquearAgenda = (c: { query: (q: string, p?: any[]) => Promise<any> }, doctorId: string, fecha: string) =>
  c.query(`SELECT pg_advisory_xact_lock(hashtext('agenda'), hashtext($1 || ':' || $2))`, [doctorId, String(fecha).slice(0, 10)]);
