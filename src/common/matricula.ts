/**
 * Las cuentas de médico creadas desde esta fecha no pueden usar nada de la plataforma hasta que un
 * administrador apruebe su matrícula. Las anteriores siguen como estaban.
 */
const PREDETERMINADA = '2026-12-29T02:30:00-03:00';
const pedida = new Date(process.env.BLOQUEO_MATRICULA_DESDE || PREDETERMINADA);
export const BLOQUEO_DESDE = (isNaN(pedida.getTime()) ? new Date(PREDETERMINADA) : pedida).toISOString();

/** Condición SQL: la cuenta (alias de `doctors`) está bloqueada a la espera de la matrícula */
export const sqlBloqueada = (d: string) =>
  `(${d}.created_at >= '${BLOQUEO_DESDE}'::timestamptz AND COALESCE(${d}.license_status, 'unverified') <> 'verified' AND NOT COALESCE(${d}.is_platform_admin, false))`;

export function motivoBloqueo(estado?: string | null, nota?: string | null): string {
  if (estado === 'pending') return 'Tu matrícula está en revisión (hasta 12 horas). Cuando la aprobemos vas a poder usar tu agenda, cargar pacientes y compartir tu página de turnos.';
  if (estado === 'rejected') return `No pudimos verificar tu matrícula${nota ? ': ' + nota : ''}. Corregí tus datos en tusrecetasmed.com/portal.`;
  return 'Falta verificar tu matrícula. Entrá a tusrecetasmed.com/portal con esta misma cuenta y enviá tu DNI y tu credencial profesional.';
}

/** Lo único que puede hacer una cuenta bloqueada: enviar sus datos, ver el estado, cerrar sesión o darse de baja */
const PERMITIDAS: [string, RegExp][] = [
  ['GET', /^\/api\/v1\/app\/acceso$/],
  ['GET', /^\/api\/v1\/verification$/],
  ['POST', /^\/api\/v1\/verification$/],
  ['GET', /^\/api\/v1\/profile$/],
  ['PUT', /^\/api\/v1\/profile$/],
  ['POST', /^\/api\/v1\/profile\/eliminar-cuenta$/],
  ['PUT', /^\/api\/v1\/organizations\/[0-9a-f-]{36}$/], // datos del consultorio, último paso del alta web
  ['POST', /^\/api\/v1\/referrals\/claim$/],
  ['POST', /^\/api\/v1\/auth\/(logout|change-password)$/],
];
export function permitidaBloqueada(metodo: string, url: string): boolean {
  const ruta = String(url || '').split('?')[0].replace(/\/+$/, '');
  return PERMITIDAS.some(([m, r]) => m === metodo.toUpperCase() && r.test(ruta));
}
