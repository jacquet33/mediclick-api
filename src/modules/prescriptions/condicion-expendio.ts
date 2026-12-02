/**
 * Condición de expendio sugerida según el principio activo (la define ANMAT para cada especialidad).
 * - Antimicrobianos de uso sistémico: venta bajo receta archivada (Ley 27.680, art. 9).
 * - Psicotrópicos de las listas III y IV: bajo receta archivada (Ley 19.303).
 * - Estupefacientes y psicotrópicos de listas I y II: expendio legalmente restringido (además exige el domicilio del paciente).
 * El médico puede elegir una condición más estricta, nunca una más laxa que la sugerida.
 */
export type Condicion = 'libre' | 'bajo_receta' | 'archivada';

const norm = (t: string) => String(t || '').normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();

const ANTIMICROBIANOS = [
  'amoxicilina', 'ampicilina', 'penicilina', 'bencilpenicilina', 'fenoximetilpenicilina', 'oxacilina', 'dicloxacilina', 'piperacilina', 'sultamicilina',
  'cefalexina', 'cefadroxilo', 'cefaclor', 'cefuroxima', 'cefixima', 'ceftriaxona', 'cefotaxima', 'ceftazidima', 'cefepime', 'cefazolina', 'cefpodoxima',
  'azitromicina', 'claritromicina', 'eritromicina', 'roxitromicina', 'espiramicina',
  'ciprofloxacina', 'levofloxacina', 'norfloxacina', 'moxifloxacina', 'ofloxacina',
  'doxiciclina', 'minociclina', 'tetraciclina', 'tigeciclina',
  'trimetoprima', 'sulfametoxazol', 'cotrimoxazol', 'nitrofurantoina', 'fosfomicina', 'metronidazol', 'tinidazol', 'secnidazol', 'ornidazol',
  'clindamicina', 'lincomicina', 'gentamicina', 'amikacina', 'vancomicina', 'linezolid', 'rifampicina', 'rifaximina', 'isoniazida', 'etambutol', 'pirazinamida',
  'imipenem', 'meropenem', 'ertapenem', 'colistina', 'cloranfenicol', 'acido nalidixico', 'acido fusidico',
  'fluconazol', 'itraconazol', 'ketoconazol', 'voriconazol', 'posaconazol', 'terbinafina', 'griseofulvina', 'nistatina',
  'aciclovir', 'valaciclovir', 'famciclovir', 'oseltamivir', 'ivermectina', 'albendazol', 'mebendazol', 'nitazoxanida', 'hidroxicloroquina',
];
const PSICOTROPICOS_III_IV = [
  'alprazolam', 'clonazepam', 'diazepam', 'lorazepam', 'bromazepam', 'clobazam', 'clorazepato', 'midazolam', 'flunitrazepam', 'triazolam', 'ketazolam',
  'zolpidem', 'zopiclona', 'eszopiclona', 'fenobarbital', 'pregabalina', 'tramadol', 'codeina', 'dextropropoxifeno', 'fentermina', 'sibutramina',
];
const RESTRINGIDOS = ['morfina', 'oxicodona', 'fentanilo', 'metadona', 'buprenorfina', 'hidromorfona', 'tapentadol', 'metilfenidato', 'lisdexanfetamina', 'ketamina', 'remifentanilo', 'petidina'];

const contiene = (lista: string[], ifa: string) => { const n = norm(ifa); return lista.some((x) => n.includes(x)); };

export function condicionSugerida(ifas: string[]): { condicion: Condicion; restringido: boolean; motivo?: string } {
  const restr = ifas.find((i) => contiene(RESTRINGIDOS, i));
  if (restr) return { condicion: 'archivada', restringido: true, motivo: `${restr}: expendio legalmente restringido` };
  const anti = ifas.find((i) => contiene(ANTIMICROBIANOS, i));
  if (anti) return { condicion: 'archivada', restringido: false, motivo: `${anti}: antimicrobiano (Ley 27.680)` };
  const psi = ifas.find((i) => contiene(PSICOTROPICOS_III_IV, i));
  if (psi) return { condicion: 'archivada', restringido: false, motivo: `${psi}: psicotrópico (Ley 19.303)` };
  return { condicion: 'bajo_receta', restringido: false };
}

const ORDEN: Record<Condicion, number> = { libre: 0, bajo_receta: 1, archivada: 2 };
/** La elegida por el médico, salvo que sea más laxa que la sugerida */
export function condicionFinal(elegida: string | undefined, ifas: string[]) {
  const s = condicionSugerida(ifas);
  const e = (['libre', 'bajo_receta', 'archivada'] as Condicion[]).includes(elegida as Condicion) ? (elegida as Condicion) : s.condicion;
  return { ...s, condicion: ORDEN[e] >= ORDEN[s.condicion] ? e : s.condicion };
}

export const NOMBRE_CONDICION: Record<string, string> = { libre: 'Expendio libre', bajo_receta: 'Venta bajo receta', archivada: 'Venta bajo receta archivada' };
export const BUSCADOR_MEDICAMENTOS = 'https://www.argentina.gob.ar/buscador-de-precios-de-medicamentos';
