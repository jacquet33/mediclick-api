import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { existsSync, readFileSync } from 'fs';
import * as forge from 'node-forge';
import { DatabaseService } from '../../database/database.service';

export interface FacturaCRequest {
  puntoVenta: number;
  fecha: string;            // YYYYMMDD
  importe: number;
  docTipo: number;          // 80 CUIT · 96 DNI · 99 sin identificar
  docNro: string;
  condIvaReceptor: number;  // 1 RI · 4 exento · 5 consumidor final · 6 monotributo
  servDesde: string; servHasta: string; vtoPago: string;  // YYYYMMDD
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unesc = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const tag = (xml: string, t: string) => { const m = xml.match(new RegExp(`<(?:\\w+:)?${t}>([\\s\\S]*?)</(?:\\w+:)?${t}>`)); return m ? m[1] : null; };

/**
 * Factura electrónica de ARCA (ex AFIP): WSAA para el ticket de acceso y WSFEv1 para pedir el CAE.
 * La clave y el certificado viven solo en el servidor (/arca dentro del contenedor, montado de solo lectura).
 */
@Injectable()
export class ArcaService {
  private readonly logger = new Logger('ARCA');
  constructor(private db: DatabaseService, private config: ConfigService) {}

  private get dir() { return this.config.get<string>('ARCA_DIR') || '/arca'; }
  get cuit() { return String(this.config.get<string>('ARCA_CUIT') || '20347844803').replace(/\D/g, ''); }
  get puntoVenta() { return Number(this.config.get<string>('ARCA_PTO_VTA') || 0); }
  private get homologacion() { return String(this.config.get('ARCA_ENTORNO') || 'produccion') === 'homologacion'; }
  private get urlWsaa() { return this.homologacion ? 'https://wsaahomo.afip.gov.ar/ws/services/LoginCms' : 'https://wsaa.afip.gov.ar/ws/services/LoginCms'; }
  private get urlWsfe() { return this.homologacion ? 'https://wswhomo.afip.gov.ar/wsfev1/service.asmx' : 'https://servicios1.afip.gov.ar/wsfev1/service.asmx'; }

  /** ¿Está todo para facturar? (certificado cargado y punto de venta configurado) */
  estado() {
    const crt = existsSync(`${this.dir}/arca.crt`), key = existsSync(`${this.dir}/arca.key`);
    return { listo: crt && key && this.puntoVenta > 0, certificado: crt, clave: key, puntoVenta: this.puntoVenta, entorno: this.homologacion ? 'homologacion' : 'produccion' };
  }

  private async post(url: string, action: string, body: string) {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: action },
      body, signal: AbortSignal.timeout(30_000),
    });
    const text = await r.text();
    if (!r.ok && !text.includes('Envelope')) throw new Error(`ARCA HTTP ${r.status}`);
    const fault = tag(text, 'faultstring');
    if (fault) throw new Error(`ARCA: ${unesc(fault).slice(0, 300)}`);
    return text;
  }

  /** Ticket de acceso de WSAA (dura 12 h; se guarda en la base para no pedir otro mientras sirva) */
  private async ticket(): Promise<{ token: string; sign: string }> {
    const ta = await this.db.queryOne<any>(`SELECT token, sign FROM arca_ta WHERE servicio = 'wsfe' AND expira > now() + interval '10 minutes'`);
    if (ta) return ta;
    const crtPem = readFileSync(`${this.dir}/arca.crt`, 'utf8');
    const keyPem = readFileSync(`${this.dir}/arca.key`, 'utf8');
    const ahora = Date.now();
    const iso = (t: number) => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
    const tra = `<?xml version="1.0" encoding="UTF-8"?><loginTicketRequest version="1.0"><header><uniqueId>${Math.floor(ahora / 1000)}</uniqueId>`
      + `<generationTime>${iso(ahora - 10 * 60_000)}</generationTime><expirationTime>${iso(ahora + 10 * 60_000)}</expirationTime></header><service>wsfe</service></loginTicketRequest>`;
    const p7 = forge.pkcs7.createSignedData();
    p7.content = forge.util.createBuffer(tra, 'utf8');
    const cert = forge.pki.certificateFromPem(crtPem);
    p7.addCertificate(cert);
    p7.addSigner({
      key: forge.pki.privateKeyFromPem(keyPem) as forge.pki.rsa.PrivateKey, certificate: cert, digestAlgorithm: forge.pki.oids.sha256,
      authenticatedAttributes: [
        { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
        { type: forge.pki.oids.messageDigest },
        { type: forge.pki.oids.signingTime, value: new Date() as any },
      ],
    });
    p7.sign();
    const cms = forge.util.encode64(forge.asn1.toDer(p7.toAsn1()).getBytes());
    const xml = await this.post(this.urlWsaa, '',
      `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:wsaa="http://wsaa.view.sua.dvadac.desein.afip.gov"><soapenv:Header/><soapenv:Body><wsaa:loginCms><wsaa:in0>${cms}</wsaa:in0></wsaa:loginCms></soapenv:Body></soapenv:Envelope>`);
    const ret = unesc(tag(xml, 'loginCmsReturn') || '');
    const token = tag(ret, 'token'), sign = tag(ret, 'sign'), exp = tag(ret, 'expirationTime');
    if (!token || !sign) throw new Error('ARCA no devolvió el ticket de acceso');
    await this.db.query(
      `INSERT INTO arca_ta (servicio, token, sign, expira) VALUES ('wsfe', $1, $2, $3)
       ON CONFLICT (servicio) DO UPDATE SET token = $1, sign = $2, expira = $3, updated_at = now()`, [token, sign, exp || new Date(ahora + 11 * 3600_000).toISOString()]);
    this.logger.log('Ticket de acceso de ARCA renovado');
    return { token, sign };
  }

  private auth(t: { token: string; sign: string }) {
    return `<ar:Auth><ar:Token>${t.token}</ar:Token><ar:Sign>${t.sign}</ar:Sign><ar:Cuit>${this.cuit}</ar:Cuit></ar:Auth>`;
  }
  private sobre(cuerpo: string) {
    return `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ar="http://ar.gov.afip.dif.FEV1/"><soapenv:Header/><soapenv:Body>${cuerpo}</soapenv:Body></soapenv:Envelope>`;
  }

  async ultimoNumero(puntoVenta: number, tipo = 11): Promise<number> {
    const t = await this.ticket();
    const xml = await this.post(this.urlWsfe, 'http://ar.gov.afip.dif.FEV1/FECompUltimoAutorizado',
      this.sobre(`<ar:FECompUltimoAutorizado>${this.auth(t)}<ar:PtoVta>${puntoVenta}</ar:PtoVta><ar:CbteTipo>${tipo}</ar:CbteTipo></ar:FECompUltimoAutorizado>`));
    const err = tag(xml, 'Errors');
    if (err) throw new Error(`ARCA: ${tag(err, 'Msg') || 'error'}`);
    return Number(tag(xml, 'CbteNro') || 0);
  }

  /** Puntos de venta habilitados para web services (para configurar ARCA_PTO_VTA) */
  async puntosVenta(): Promise<{ numero: number; tipo: string; bloqueado: string; baja: string | null }[]> {
    const t = await this.ticket();
    const xml = await this.post(this.urlWsfe, 'http://ar.gov.afip.dif.FEV1/FEParamGetPtosVenta',
      this.sobre(`<ar:FEParamGetPtosVenta>${this.auth(t)}</ar:FEParamGetPtosVenta>`));
    const err = tag(xml, 'Errors');
    if (err && !/602|sin resultados/i.test(err)) throw new Error(`ARCA: ${tag(err, 'Msg') || 'error'}`);
    return [...xml.matchAll(/<PtoVenta>([\s\S]*?)<\/PtoVenta>/g)].map((m) => ({
      numero: Number(tag(m[1], 'Nro')), tipo: tag(m[1], 'EmisionTipo') || '', bloqueado: tag(m[1], 'Bloqueado') || '', baja: tag(m[1], 'FchBaja'),
    }));
  }

  /** Pide el CAE de una Factura C (tipo 11) por servicios */
  async facturaC(f: FacturaCRequest): Promise<{ numero: number; cae: string; caeVto: string }> {
    const t = await this.ticket();
    const numero = (await this.ultimoNumero(f.puntoVenta, 11)) + 1;
    const imp = f.importe.toFixed(2);
    const det = `<ar:FECAEDetRequest><ar:Concepto>2</ar:Concepto><ar:DocTipo>${f.docTipo}</ar:DocTipo><ar:DocNro>${f.docNro || '0'}</ar:DocNro>`
      + `<ar:CbteDesde>${numero}</ar:CbteDesde><ar:CbteHasta>${numero}</ar:CbteHasta><ar:CbteFch>${f.fecha}</ar:CbteFch>`
      + `<ar:ImpTotal>${imp}</ar:ImpTotal><ar:ImpTotConc>0</ar:ImpTotConc><ar:ImpNeto>${imp}</ar:ImpNeto><ar:ImpOpEx>0</ar:ImpOpEx><ar:ImpTrib>0</ar:ImpTrib><ar:ImpIVA>0</ar:ImpIVA>`
      + `<ar:FchServDesde>${f.servDesde}</ar:FchServDesde><ar:FchServHasta>${f.servHasta}</ar:FchServHasta><ar:FchVtoPago>${f.vtoPago}</ar:FchVtoPago>`
      + `<ar:MonId>PES</ar:MonId><ar:MonCotiz>1</ar:MonCotiz><ar:CondicionIVAReceptorId>${f.condIvaReceptor}</ar:CondicionIVAReceptorId></ar:FECAEDetRequest>`;
    const xml = await this.post(this.urlWsfe, 'http://ar.gov.afip.dif.FEV1/FECAESolicitar',
      this.sobre(`<ar:FECAESolicitar>${this.auth(t)}<ar:FeCAEReq><ar:FeCabReq><ar:CantReg>1</ar:CantReg><ar:PtoVta>${f.puntoVenta}</ar:PtoVta><ar:CbteTipo>11</ar:CbteTipo></ar:FeCabReq>`
        + `<ar:FeDetReq>${det}</ar:FeDetReq></ar:FeCAEReq></ar:FECAESolicitar>`));
    const resultado = tag(xml, 'Resultado');
    const cae = tag(xml, 'CAE');
    if (resultado !== 'A' || !cae) {
      const msgs = [...xml.matchAll(/<Msg>([\s\S]*?)<\/Msg>/g)].map((m) => unesc(m[1])).join(' · ');
      throw new Error(`ARCA rechazó la factura: ${msgs || resultado || 'sin detalle'}`.slice(0, 400));
    }
    return { numero, cae, caeVto: tag(xml, 'CAEFchVto') || '' };
  }
}

export { esc as xmlEsc };
