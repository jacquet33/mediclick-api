import { BadRequestException } from '@nestjs/common';

export const ZONA = 'America/Argentina/Buenos_Aires';

/** Hoy en Argentina (YYYY-MM-DD), con `dias` de diferencia. El servidor corre en UTC: a partir de las 21 ahí ya es mañana. */
export function hoyAR(dias = 0): string {
  return new Date(Date.now() - 3 * 3600_000 + dias * 86400_000).toISOString().slice(0, 10);
}

/** Día calendario de un valor: una fecha sin hora (nacimiento, turno) no se corre; un instante se pasa a hora argentina */
export function diaAR(v: Date | string | null | undefined): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d = v instanceof Date ? v : new Date(v);
  if (isNaN(d.getTime())) return null;
  const iso = d.toISOString();
  if (/T0[03]:00:00\.000Z$/.test(iso)) return iso.slice(0, 10); // columna DATE leída por el driver
  return new Date(d.getTime() - 3 * 3600_000).toISOString().slice(0, 10);
}

/** DD/MM/AAAA, o vacío si no hay fecha */
export function fechaAR(v: Date | string | null | undefined): string {
  const d = diaAR(v);
  return d ? d.split('-').reverse().join('/') : '';
}

/** DD/MM/AAAA HH:MM en hora argentina, o vacío */
export function fechaHoraAR(v: Date | string | null | undefined): string {
  if (!v) return '';
  const d = new Date(v);
  if (isNaN(d.getTime())) return '';
  const x = new Date(d.getTime() - 3 * 3600_000).toISOString();
  return `${x.slice(0, 10).split('-').reverse().join('/')} ${x.slice(11, 16)}`;
}

/** Edad en años a una fecha (hoy por defecto); null si falta o es imposible */
export function edadAR(nacimiento: Date | string | null | undefined, al = hoyAR()): number | null {
  const n = diaAR(nacimiento);
  if (!n) return null;
  const a = Number(al.slice(0, 4)) - Number(n.slice(0, 4)) - (al.slice(5) < n.slice(5) ? 1 : 0);
  return a >= 0 && a < 130 ? a : null;
}

/** Texto cargado: recorta; vacío y los "null"/"undefined" que mandan algunos formularios quedan como null */
export function textoONulo(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const t = String(v).trim();
  return !t || /^(null|undefined|nan)$/i.test(t) ? null : t;
}

/** Fecha de nacimiento: AAAA-MM-DD o DD/MM/AAAA. Vacía = null. Rechaza las imposibles (31/02, futuras, antes de 1900). */
export function nacimientoValido(v: unknown): string | null {
  const t = textoONulo(v);
  if (!t) return null;
  const m = t.match(/^(\d{4})-(\d{2})-(\d{2})(T|$)/) || (() => { const x = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/); return x ? [t, x[3], x[2].padStart(2, '0'), x[1].padStart(2, '0')] : null; })();
  const iso = m ? `${m[1]}-${m[2]}-${m[3]}` : '';
  const d = new Date(iso + 'T12:00:00Z');
  if (!iso || isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso || iso > hoyAR() || iso < '1900-01-01') {
    throw new BadRequestException('La fecha de nacimiento no es válida. Usá día, mes y año, por ejemplo 28/03/1990.');
  }
  return iso;
}

/** Lista de textos sin vacíos; acepta "a, b" */
export function listaTextos(v: unknown): string[] | null {
  if (v === null || v === undefined) return null;
  const l = (Array.isArray(v) ? v : String(v).split(/[,;\n]/)).map(textoONulo).filter((x): x is string => !!x);
  return l.length ? l : null;
}
