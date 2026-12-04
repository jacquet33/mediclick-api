import { Injectable, Logger } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { BlockList, isIPv4, isIPv6 } from 'net';

// Rangos publicados por Cloudflare (se refrescan una vez por día desde cloudflare.com/ips-v4 e ips-v6)
const CF_V4 = ['173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20',
  '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22'];
const CF_V6 = ['2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32'];

const logger = new Logger('IpThrottler');
let lista = armar(CF_V4, CF_V6);
let actualizado = 0;

function armar(v4: string[], v6: string[]) {
  const b = new BlockList();
  for (const c of v4) { const [ip, p] = c.split('/'); if (isIPv4(ip)) b.addSubnet(ip, Number(p), 'ipv4'); }
  for (const c of v6) { const [ip, p] = c.split('/'); if (isIPv6(ip)) b.addSubnet(ip, Number(p), 'ipv6'); }
  return b;
}
async function refrescar() {
  if (Date.now() - actualizado < 24 * 3600e3) return;
  actualizado = Date.now();
  try {
    const leer = async (u: string) => (await (await fetch(u, { signal: AbortSignal.timeout(5000) })).text()).split(/\s+/).filter((x) => x.includes('/'));
    const [v4, v6] = await Promise.all([leer('https://www.cloudflare.com/ips-v4'), leer('https://www.cloudflare.com/ips-v6')]);
    if (v4.length > 5) lista = armar(v4, v6);
  } catch (e) { logger.warn(`No se pudieron actualizar los rangos de Cloudflare: ${e.message}`); }
}

const esCloudflare = (ip: string) => {
  const limpio = ip.replace(/^::ffff:/, '');
  return isIPv4(limpio) ? lista.check(limpio, 'ipv4') : isIPv6(limpio) ? lista.check(limpio, 'ipv6') : false;
};
const esPrivada = (ip: string) => /^(::ffff:)?(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|127\.)|^::1$|^f[cd]/i.test(ip);

/** IP real del cliente para límites y registro de actividad (no se puede falsificar con headers) */
export function ipReal(req: Record<string, any>): string {
  void refrescar();
  const directa = String(req.ip || req.socket?.remoteAddress || 'desconocido');
  const cf = String(req.headers?.['cf-connecting-ip'] || '').trim();
  if (cf && (isIPv4(cf) || isIPv6(cf))) {
    if (esCloudflare(directa)) return cf;
    if (process.env.ENTORNO === 'fiscalizacion' && esPrivada(directa)) return cf;
  }
  return directa;
}

/**
 * Limita por IP real del cliente. Detrás de Traefik, `req.ip` (con trust proxy) es la IP que se conectó.
 * El header CF-Connecting-IP solo se cree si esa conexión viene de Cloudflare: si no, cualquiera podría
 * inventarse una IP distinta en cada pedido y saltear el límite de intentos (por ejemplo, del login).
 * En el entorno de fiscalización se acepta desde la red interna, para las pruebas de carga.
 */
@Injectable()
export class IpThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    return ipReal(req);
  }
}
