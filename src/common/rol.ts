/**
 * Rol del proceso (misma imagen, distinto trabajo):
 *   api    → solo atiende pedidos HTTP (lo que usan médicos, pacientes y farmacias)
 *   worker → solo tareas programadas y colas (recordatorios, facturas, repositorio, auditoría, mails…)
 *   todo   → las dos cosas (por defecto: así funcionaba antes y sirve si el worker no está)
 */
export type Rol = 'api' | 'worker' | 'todo';
export const rol = (): Rol => (['api', 'worker'].includes(String(process.env.ROL)) ? (process.env.ROL as Rol) : 'todo');
/** ¿Este proceso corre tareas programadas y consume colas? */
export const correTareas = () => rol() !== 'api';
/** ¿Este proceso atiende HTTP? */
export const atiendeHttp = () => rol() !== 'worker';
