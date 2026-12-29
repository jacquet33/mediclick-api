import { BadRequestException, Body, Controller, ForbiddenException, Get, Post, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthUser, Public } from '../../common/guards/auth.guard';
import { MercadoPagoService } from '../payments/mercadopago.service';
import { ADICIONAL_WA_ARS, ADICIONAL_WA_USD, PLANES, PLANES_ODONTO, PROFESIONAL_EXTRA_ARS, PROFESIONAL_EXTRA_USD, PROMO, PlanesService, promoAbierta } from './planes.service';

/** Plan del médico: GET /planes/mio · POST /planes/mejorar · POST /planes/cancelar · GET /public/planes */
@Controller('api/v1')
export class PlanesController {
  constructor(private planes: PlanesService, private mp: MercadoPagoService, private config: ConfigService) {}
  private medico(u: AuthUser) {
    if (u.userType !== 'doctor' || !u.doctorId) throw new ForbiddenException('El plan lo administra el médico titular');
    return u.doctorId;
  }

  @Public()
  @Get('public/planes')
  publicos() {
    return { planes: Object.entries(PLANES).filter(([id]) => id !== 'gratis').map(([id, p]) => ({ id, nombre: p.nombre, precio: p.precio, usd: p.usd, waAutoMes: p.waAutoMes, profesionales: p.profesionales })),
      odontologia: Object.entries(PLANES_ODONTO).map(([id, p]) => ({ id, nombre: p.nombre, precio: p.precio, usd: p.usd, waAutoMes: PLANES[id as 'profesional'].waAutoMes, profesionales: PLANES[id as 'profesional'].profesionales })),
      adicionalWhatsappUsd: ADICIONAL_WA_USD, profesionalExtraUsd: PROFESIONAL_EXTRA_USD,
      adicionalWhatsappArs: ADICIONAL_WA_ARS, profesionalExtraArs: PROFESIONAL_EXTRA_ARS, promo: promoAbierta() ? PROMO : null,
      diasPrueba: PlanesService.DIAS_PRUEBA };
  }

  @Get('planes/mio')
  mio(@CurrentUser() u: AuthUser) { return this.planes.estado(this.medico(u)); }

  /**
   * GET /app/acceso — ¿puede usar la app móvil? Con plan pago o durante la prueba gratis de 7 días
   * (el alta se puede hacer en la app; el pago, solo desde la cuenta en la web). Secretarías: si algún profesional del consultorio paga.
   */
  /** POST /admin/planes/cortesia { email, plan, meses } — plan sin cargo (solo administradores) */
  @Post('admin/planes/cortesia')
  cortesia(@CurrentUser() u: AuthUser, @Body() b: { email?: string; plan?: string; meses?: number }) {
    const plan = (['profesional', 'consultorio', 'clinica'] as const).find((x) => x === b?.plan) || 'profesional';
    return this.planes.asignarCortesia(u.doctorId, String(b?.email || ''), plan, Number(b?.meses || 1));
  }

  @Get('app/acceso')
  async accesoApp(@CurrentUser() u: AuthUser) {
    const no = { permitido: false, motivo: 'Tu prueba gratis terminó. Tus datos siguen guardados: activá tu plan desde tu cuenta de TusRecetasMed y volvé a abrir la app.' };
    if (u.isPlatformAdmin) return { permitido: true };
    if (u.userType === 'doctor' && u.doctorId) {
      const m = await this.planes.bloqueoMatricula(u.doctorId);
      if (m) return { permitido: false, motivo: m, code: 'matricula_en_revision' };
      const e = await this.planes.estado(u.doctorId);
      // Plan pago, o los 7 días de prueba gratis desde que se registró (también desde la app)
      if (e.origen === 'pago') return { permitido: true, plan: e.plan };
      if (e.origen === 'prueba') return { permitido: true, plan: e.plan, prueba: true, diasPrueba: e.diasPrueba };
      return no;
    }
    if (u.userType === 'staff' && u.organizationId) {
      for (const d of await this.planes.doctoresDeOrganizacion(u.organizationId)) {
        if (['pago', 'prueba'].includes((await this.planes.estado(d)).origen)) return { permitido: true };
      }
      return { ...no, motivo: 'El consultorio no tiene un plan activo. Pedile al profesional titular que lo active desde la web de TusRecetasMed.' };
    }
    return { permitido: false, motivo: 'La app de TusRecetasMed es para profesionales de la salud.' };
  }

  /** Inicia el pago mensual en Mercado Pago y devuelve el link de checkout */
  @Post('planes/mejorar')
  async mejorar(@CurrentUser() u: AuthUser, @Body() b: { plan?: string; whatsapp?: boolean }) {
    const doctorId = this.medico(u);
    const plan = (['profesional', 'consultorio', 'clinica'] as const).find((x) => x === b?.plan) || null;
    if (!plan) throw new BadRequestException('Elegí un plan');
    if (!this.config.get('MP_ACCESS_TOKEN')) {
      throw new ServiceUnavailableException('El pago online se habilita en breve. Mientras tanto escribinos a support@tusrecetasmed.com y te activamos el plan.');
    }
    const base = (await this.planes.esOdonto(doctorId)) ? PLANES_ODONTO[plan].mpPlan : PLANES[plan].mpPlan!;
    const r = await this.mp.createSubscription(doctorId, (b?.whatsapp ? `${base}_wa` : base) as any);
    return { checkoutUrl: r.checkoutUrl };
  }

  /** GET /planes/baja/resumen — lo que tiene en su cuenta y qué ofertas le corresponden */
  @Get('planes/baja/resumen')
  async bajaResumen(@CurrentUser() u: AuthUser) {
    const id = this.medico(u);
    const e = await this.planes.estado(id);
    const datos = await this.planes.resumenCuenta(id);
    const yaUsoDescuento = await this.planes.usoOferta(id, 'descuento');
    return { plan: e.plan, nombre: e.nombre, ...datos, descuentoDisponible: !yaUsoDescuento && e.origen === 'pago', puedeBajar: e.plan === 'consultorio' || e.plan === 'clinica' };
  }

  /** POST /planes/baja/oferta { oferta: descuento | ayuda | bajar_plan, motivo, detalle } */
  @Post('planes/baja/oferta')
  async bajaOferta(@CurrentUser() u: AuthUser, @Body() b: { oferta?: string; motivo?: string; detalle?: string }) {
    const id = this.medico(u);
    const motivo = String(b?.motivo || 'otro').slice(0, 40), detalle = String(b?.detalle || '').slice(0, 1000);
    if (b?.oferta === 'descuento') {
      if (await this.planes.usoOferta(id, 'descuento')) throw new BadRequestException('El descuento ya lo usaste');
      const r = await this.mp.aplicarDescuento(id, 0.5);
      await this.planes.registrarBaja(id, motivo, detalle, 'descuento', 'acepto_oferta');
      return { ok: true, mensaje: `¡Listo! Tu próximo mes cuesta $${r.ahora.toLocaleString('es-AR')} en lugar de $${r.antes.toLocaleString('es-AR')}. Después vuelve al precio normal.` };
    }
    if (b?.oferta === 'ayuda') {
      await this.planes.registrarBaja(id, motivo, detalle, 'ayuda', 'acepto_oferta');
      return { ok: true, mensaje: 'Te vamos a contactar por WhatsApp en el día para ayudarte a dejarlo andando. Tu plan sigue igual.' };
    }
    if (b?.oferta === 'bajar_plan') {
      await this.planes.registrarBaja(id, motivo, detalle, 'bajar_plan', 'acepto_oferta');
      const r = await this.mp.createSubscription(id, 'pro');
      return { ok: true, checkoutUrl: r.checkoutUrl };
    }
    throw new BadRequestException('Oferta inválida');
  }

  @Post('planes/cancelar')
  async cancelar(@CurrentUser() u: AuthUser, @Body() b: { motivo?: string; detalle?: string }) {
    const id = this.medico(u);
    const motivo = String(b?.motivo || 'sin_motivo').slice(0, 40), detalle = String(b?.detalle || '').slice(0, 1000);
    await this.planes.registrarBaja(id, motivo, detalle, null, 'cancelo');
    await this.mp.cancelSubscription(id, `${motivo}${detalle ? ' — ' + detalle : ''}`);
    return { ok: true, mensaje: 'Cancelaste la renovación. Seguís con el plan hasta el final del período pagado.' };
  }
}
