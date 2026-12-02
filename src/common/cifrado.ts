import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'crypto';

/**
 * Cifrado AES-256-GCM para datos sensibles en la base (Disp. 1/2025 DNSISA, Anexo I).
 * Clave: DATA_ENCRYPTION_KEY o ENCRYPTION_KEY (32 bytes en base64/hex, o cualquier texto: se deriva con HKDF).
 * Si no hay ninguna, se deriva del JWT_SECRET.
 * Cada texto cifrado guarda el id de la clave, así una clave nueva no deja ilegibles los datos viejos.
 */
type Clave = { id: string; key: Buffer };

function desde(valor: string): Buffer {
  const v = valor.trim();
  if (/^[0-9a-f]{64}$/i.test(v)) return Buffer.from(v, 'hex');
  const b = Buffer.from(v, 'base64');
  if (b.length === 32) return b;
  return Buffer.from(hkdfSync('sha256', Buffer.from(v), Buffer.alloc(0), 'tusrecetasmed-datos', 32));
}

let cache: Clave[] | null = null;
export function claves(): Clave[] {
  if (cache) return cache;
  const lista: Buffer[] = [];
  if (process.env.DATA_ENCRYPTION_KEY) lista.push(desde(process.env.DATA_ENCRYPTION_KEY));
  if (process.env.ENCRYPTION_KEY) lista.push(desde(process.env.ENCRYPTION_KEY));
  for (const v of String(process.env.DATA_ENCRYPTION_KEYS_ANTERIORES || '').split(',').filter(Boolean)) lista.push(desde(v));
  if (process.env.JWT_SECRET) lista.push(Buffer.from(hkdfSync('sha256', Buffer.from(process.env.JWT_SECRET), Buffer.alloc(0), 'tusrecetasmed-datos', 32)));
  if (!lista.length) throw new Error('Falta DATA_ENCRYPTION_KEY');
  cache = lista.map((key) => ({ key, id: createHash('sha256').update(key).digest('hex').slice(0, 16) }));
  return cache;
}

export const claveActualId = () => claves()[0].id;

/** Devuelve "idClave:base64(iv|tag|datos)" */
export function cifrar(texto: string): string {
  const k = claves()[0];
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', k.key, iv);
  const datos = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return `${k.id}:${Buffer.concat([iv, c.getAuthTag(), datos]).toString('base64')}`;
}

export function descifrar(valor: string): string {
  const [id, b64] = valor.includes(':') ? valor.split(':', 2) : [claves()[0].id, valor];
  const k = claves().find((x) => x.id === id);
  if (!k) throw new Error('Clave de cifrado desconocida');
  const raw = Buffer.from(b64, 'base64');
  const d = createDecipheriv('aes-256-gcm', k.key, raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
}

/** Política de contraseñas (Disp. 1/2025, Anexo I): 10+ caracteres con mayúscula, minúscula, número y símbolo */
export function problemaClave(clave: string): string | null {
  const c = String(clave || '');
  if (c.length < 10) return 'La contraseña tiene que tener al menos 10 caracteres';
  if (!/[A-ZÁÉÍÓÚÑ]/.test(c)) return 'La contraseña tiene que tener al menos una mayúscula';
  if (!/[a-záéíóúñ]/.test(c)) return 'La contraseña tiene que tener al menos una minúscula';
  if (!/[0-9]/.test(c)) return 'La contraseña tiene que tener al menos un número';
  if (!/[^A-Za-z0-9ÁÉÍÓÚÑáéíóúñ]/.test(c)) return 'La contraseña tiene que tener al menos un símbolo (por ejemplo ! # $ % & * ?)';
  return null;
}
