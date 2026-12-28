import {
  Injectable, Logger, BadRequestException,
  InternalServerErrorException, OnModuleInit,
} from '@nestjs/common';
import { conDescuento, descuentoPct, promoAbierta } from '../subscriptions/planes.service';
import { ConfigService } from '@nestjs/config';
import { FacturasService } from '../facturacion/facturas.service';
import { AvisosAdminService } from '../../common/avisos-admin.service';
import { DatabaseService } from '../../database/database.service';

/**
 * Servicio de integración con Mercado Pago.
 *
 * Usa la API de Preapproval (suscripciones recurrentes) de Mercado Pago.
 * Docs: https://www.mercadopago.com.ar/developers/es/reference/subscriptions/_preapproval/post
 *
 * Variables de entorno requeridas:
 *   MP_ACCESS_TOKEN      — Access token de producción
 *   MP_PUBLIC_KEY        — Public key (para frontend checkout)
 *   MP_WEBHOOK_SECRET    — Secret para validar webhooks (opcional)
 *   MP_NOTIFICATION_URL  — URL pública para webhooks (ej: https://tusrecetasmed.com/api/v1/payments/webhooks/mercadopago)
 */

interface MpPreapproval {
  id: string;
  status: string;
  init_point: string;
  payer_id: number;
  external_reference: string;
  date_created: string;
  last_modified: string;
  preapproval_plan_id?: string;
  auto_recurring: {
    frequency: number;
    frequency_type: string;
    transaction_amount: number;
    currency_id: string;
  };
}

@Injectable()
export class MercadoPagoService implements OnModuleInit {
  private readonly logger = new Logger(MercadoPagoService.name);
  private readonly apiBase = 'https://api.mercadopago.com';

  constructor(
    private db: DatabaseService,
    private config: ConfigService,
    private facturas: FacturasService,
    private avisos: AvisosAdminService,
  ) {}

  onModuleInit() {
    // Promo: al terminar el verano o los primeros 6 meses, el monto de la suscripción sube solo al que corresponde
    setTimeout(() => this.ajustarMontosPromo().catch(() => {}), 120_000);
    setInterval(() => this.ajustarMontosPromo().catch(() => {}), 12 * 3600_000);
  }

  /** Actualiza en Mercado Pago el monto de las suscripciones con promo cuando cambia el descuento (solo las que cambian) */
  async ajustarMontosPromo() {
    if (!this.config.get('MP_ACCESS_TOKEN')) return;
    await this.db.conBloqueo('tarea:montos-promo', async () => {
      const subs = await this.db.queryMany<any>(
        `SELECT id, store_transaction_id, precio_lista, monto_actual, promo_inicio FROM subscriptions
          WHERE store = 'mercadopago' AND status IN ('active','grace_period','billing_retry')
            AND promo_inicio IS NOT NULL AND precio_lista IS NOT NULL AND store_transaction_id IS NOT NULL`).catch(() => []);
      for (const x of subs) {
        const monto = conDescuento(Number(x.precio_lista), descuentoPct(new Date(x.promo_inicio)));
        if (Number(x.monto_actual) === monto) continue;
        try {
          const r = await fetch(`${this.apiBase}/preapproval/${x.store_transaction_id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.getAccessToken()}` },
            body: JSON.stringify({ auto_recurring: { transaction_amount: monto, currency_id: 'ARS' } }),
          });
          if (!r.ok) { this.logger.warn(`No se pudo actualizar el monto de la suscripción ${x.id}: ${r.status}`); continue; }
          await this.db.query(`UPDATE subscriptions SET monto_actual = $2, price_usd = $2, monto_actualizado_at = now() WHERE id = $1`, [x.id, monto]);
          this.logger.log(`Suscripción ${x.id}: monto actualizado a $${monto} (promo)`);
        } catch (e: any) { this.logger.warn(`Monto promo ${x.id}: ${String(e.message).slice(0, 80)}`); }
        await new Promise((res) => setTimeout(res, 1500)); // sin apurar a Mercado Pago
      }
    });
  }

  // ═══════════════════════════════════════════════════════════
  // CREAR SUSCRIPCIÓN
  // ═══════════════════════════════════════════════════════════

  /**
   * Crea una suscripción de Mercado Pago y devuelve la URL de pago.
   * El doctor es redirigido a Mercado Pago para completar el pago.
   */
  async createSubscription(
    doctorId: string,
    planType: string,
  ): Promise<{ checkoutUrl: string; subscriptionId: string }> {
    const accessToken = this.getAccessToken();

    // Obtener datos del plan
    const plan = await this.db.queryOne<{
      id: string; name: string; description: string;
      amount: number; currency: string;
    }>(
      `SELECT id, name, description, amount, currency
       FROM mp_plans WHERE internal_plan = $1 AND is_active = true`,
      [planType],
    );

    if (!plan) {
      throw new BadRequestException(`Plan "${planType}" no disponible`);
    }

    // Obtener datos del doctor
    const doctor = await this.db.queryOne<{
      email: string; first_name: string; last_name: string;
    }>(
      `SELECT email, first_name, last_name FROM doctors WHERE id = $1`,
      [doctorId],
    );

    if (!doctor) {
      throw new BadRequestException('Doctor no encontrado');
    }

    const notificationUrl = this.config.get('MP_NOTIFICATION_URL')
      || `${this.config.get('BASE_URL') || this.config.get('API_BASE_URL') || 'https://tusrecetasmed.com'}/api/v1/payments/webhooks/mercadopago`;

    // Promo de verano y primeros 6 meses: si ya tuvo una suscripción con promo, se cuenta desde la primera
    const previa = await this.db.queryOne<{ inicio: string }>(
      `SELECT MIN(promo_inicio) AS inicio FROM subscriptions WHERE doctor_id = $1 AND promo_inicio IS NOT NULL`, [doctorId]).catch(() => null);
    const promoInicio = previa?.inicio ? new Date(previa.inicio) : (promoAbierta() ? new Date() : null);
    const precioLista = Number(plan.amount);
    const monto = promoInicio ? conDescuento(precioLista, descuentoPct(promoInicio)) : precioLista;

    // Crear preapproval (suscripción) en Mercado Pago
    const body = {
      reason: plan.name,
      external_reference: `${doctorId}|${planType}`,
      payer_email: doctor.email,
      auto_recurring: {
        frequency: 1,
        frequency_type: 'months',
        transaction_amount: monto,
        currency_id: plan.currency,
      },
      back_url: `${this.config.get('BASE_URL') || this.config.get('API_BASE_URL') || 'https://tusrecetasmed.com'}/payment-result`,
      notification_url: notificationUrl,
    };

    try {
      const response = await fetch(`${this.apiBase}/preapproval`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${accessToken}`,
        },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const errBody = await response.text();
        this.logger.error(`MP create subscription failed: ${response.status} ${errBody}`);
        throw new InternalServerErrorException('Error al crear suscripción en Mercado Pago');
      }

      const mpSub = (await response.json()) as MpPreapproval;

      // Guardar/actualizar suscripción en nuestra DB
      await this.db.transaction(async (client) => {
        // Desactivar suscripción anterior si existe
        await client.query(
          `UPDATE subscriptions SET status = 'expired'
           WHERE doctor_id = $1 AND store = 'mercadopago'
             AND status = 'pending'`,
          [doctorId],
        );

        // Crear nueva suscripción (pendiente hasta que MP confirme)
        const sub = await client.query(
          `INSERT INTO subscriptions
             (doctor_id, plan, status, store, store_product_id,
              store_transaction_id, price_usd, currency,
              current_period_start, raw_receipt, precio_lista, monto_actual, promo_inicio)
           VALUES ($1, $2, 'pending', 'mercadopago', $3, $4, $5, 'ARS', NOW(),
                   $6::jsonb, $7, $5, $8)
           RETURNING id`,
          [
            doctorId,
            planType === 'centro' ? 'pro' : 'pro', // ambos dan Pro
            planType,
            mpSub.id,
            monto,
            JSON.stringify({ mp_preapproval_id: mpSub.id, init_point: mpSub.init_point }),
            precioLista,
            promoInicio,
          ],
        );

        // Registrar evento
        await client.query(
          `INSERT INTO subscription_events
             (subscription_id, doctor_id, event_type, from_plan, to_plan,
              from_status, to_status, store, amount_usd, reason)
           VALUES ($1, $2, 'subscribe', 'free', 'pro', NULL, 'pending',
                   'mercadopago', $3, 'Mercado Pago checkout')`,
          [sub.rows[0].id, doctorId, plan.amount],
        );
      });

      this.logger.log(`MP subscription created for doctor ${doctorId}: ${mpSub.id}`);

      return {
        checkoutUrl: mpSub.init_point,
        subscriptionId: mpSub.id,
      };
    } catch (err) {
      if (err instanceof BadRequestException || err instanceof InternalServerErrorException) throw err;
      this.logger.error('MP create subscription error', err);
      throw new InternalServerErrorException('Error al conectar con Mercado Pago');
    }
  }

  // ═══════════════════════════════════════════════════════════
  // WEBHOOK
  // ═══════════════════════════════════════════════════════════

  /**
   * Procesa notificaciones webhook de Mercado Pago.
   * MP envía notificaciones tipo IPN o Webhooks V2.
   */
  async handleWebhook(body: Record<string, unknown>, query: Record<string, string>): Promise<void> {
    // Mercado Pago puede enviar notificaciones por query params (IPN) o body (Webhooks)
    const topic = (query.topic || body.type) as string;
    const resourceId = (query.id || body.data && (body.data as any).id) as string;

    this.logger.log(`MP webhook: topic=${topic}, id=${resourceId}`);

    if (!topic || !resourceId) {
      this.logger.warn('MP webhook missing topic or id');
      return;
    }

    switch (topic) {
      case 'payment':
        await this.handlePaymentNotification(resourceId);
        break;
      case 'subscription_preapproval':
      case 'preapproval':
        await this.handlePreapprovalNotification(resourceId);
        break;
      case 'subscription_authorized_payment':
      case 'authorized_payment':
        await this.handleAuthorizedPayment(resourceId);
        break;
      default:
        this.logger.log(`MP webhook topic not handled: ${topic}`);
    }
  }

  /**
   * Maneja notificación de pago (payment).
   * Consulta el estado del pago en la API de MP.
   */
  /** Promo: 6 meses del plan Profesional en un solo pago (US$ 45 al dólar oficial del día) */
  async crearPagoSemestral(doctorId: string): Promise<{ checkoutUrl: string; ars: number; usd: number; meses: number }> {
    const { PROMO_SEMESTRAL } = await import('../subscriptions/planes.service');
    const { CotizacionService } = await import('../subscriptions/cotizacion.service');
    const u = await this.db.queryOne<{ venta: string }>(`SELECT venta FROM cotizacion_dolar ORDER BY fecha DESC LIMIT 1`).catch(() => null);
    const venta = u ? Number(u.venta) : 0;
    if (!venta) throw new Error('No hay cotización del dólar cargada');
    const ars = CotizacionService.enPesos(PROMO_SEMESTRAL.usd, venta);
    const base = this.config.get('BASE_URL') || this.config.get('API_BASE_URL') || 'https://tusrecetasmed.com';
    const r = await fetch(`${this.apiBase}/checkout/preferences`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.getAccessToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ title: `TusRecetasMed Profesional · ${PROMO_SEMESTRAL.meses} meses`, quantity: 1, currency_id: 'ARS', unit_price: ars }],
        external_reference: `${doctorId}|semestral`,
        notification_url: this.config.get('MP_NOTIFICATION_URL') || `${base}/api/v1/payments/webhooks/mercadopago`,
        back_urls: { success: `${base}/portal?pago=ok`, pending: `${base}/portal?pago=pendiente`, failure: `${base}/portal?pago=error` },
        auto_return: 'approved',
        statement_descriptor: 'TUSRECETASMED',
      }),
    });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok || !j.init_point) throw new Error(`Mercado Pago: ${j?.message || r.status}`);
    return { checkoutUrl: j.init_point, ars, usd: PROMO_SEMESTRAL.usd, meses: PROMO_SEMESTRAL.meses };
  }

  /** Pago aprobado de la promo semestral: activa (o extiende) 6 meses del plan Profesional. Idempotente. */
  private async acreditarSemestral(doctorId: string, paymentId: string, payment: Record<string, unknown>) {
    if (payment.status !== 'approved') return;
    const ref = `mp_pago:${paymentId}`; // se guarda como plan 'manual' (pago único, sin débito automático)
    const ya = await this.db.queryOne(`SELECT 1 FROM subscriptions WHERE store = 'manual' AND store_transaction_id = $1`, [ref]);
    if (ya) return;
    const fin = await this.db.queryOne<{ hasta: Date }>(
      `SELECT max(current_period_end) hasta FROM subscriptions WHERE doctor_id = $1 AND status IN ('active','grace_period') AND current_period_end > now()`, [doctorId]);
    const desde = fin?.hasta ? new Date(fin.hasta) : new Date();
    await this.db.query(
      `INSERT INTO subscriptions (doctor_id, plan, status, store, store_product_id, store_transaction_id, current_period_start, current_period_end)
       VALUES ($1, 'pro', 'active', 'manual', 'pro', $2, $3, $3::timestamptz + interval '6 months')`,
      [doctorId, ref, desde.toISOString()]);
    this.logger.log(`Promo semestral acreditada: doctor ${doctorId}, pago ${paymentId}`);
  }

  private async handlePaymentNotification(paymentId: string): Promise<void> {
    const accessToken = this.getAccessToken();

    try {
      const response = await fetch(`${this.apiBase}/v1/payments/${paymentId}`, {
        headers: { 'Authorization': `Bearer ${accessToken}` },
      });

      if (!response.ok) {
        this.logger.error(`MP get payment failed: ${response.status}`);
        return;
      }

      const payment = (await response.json()) as Record<string, unknown>;
      const status = payment.status as string;
      const externalRef = payment.external_reference as string;
      const preapprovalId = (payment.metadata as Record<string, unknown>)?.preapproval_id as string;

      if (!externalRef) {
        this.logger.warn('MP payment without external_reference');
        return;
      }

      // Abono de la tienda online de una farmacia: lo gestiona TiendaService (consulta el preapproval)
      if (externalRef.startsWith('farmacia:')) return;
      // external_reference = "doctorId|planType"
      const [doctorId, tipoRef] = externalRef.split('|');
      if (tipoRef === 'semestral') { await this.acreditarSemestral(doctorId, paymentId, payment); return; }

      // Buscar suscripción del doctor
      const sub = await this.db.queryOne<{ id: string; status: string }>(
        `SELECT id, status FROM subscriptions
         WHERE doctor_id = $1 AND store = 'mercadopago'
           AND status IN ('pending', 'active', 'grace_period', 'billing_retry')
         ORDER BY (store_transaction_id = $2) DESC, created_at DESC LIMIT 1`,
        [doctorId, preapprovalId || ''],
      );

      if (!sub) {
        this.logger.warn(`No MP subscription found for doctor ${doctorId}`);
        return;
      }

      // Guardar registro de pago
      await this.db.query(
        `INSERT INTO mp_payments
           (subscription_id, doctor_id, mp_payment_id, mp_preapproval_id,
            mp_status, mp_status_detail, amount, currency,
            date_approved, date_created, raw_data)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)
         ON CONFLICT (mp_payment_id) DO UPDATE SET
           mp_status = EXCLUDED.mp_status,
           mp_status_detail = EXCLUDED.mp_status_detail,
           raw_data = EXCLUDED.raw_data`,
        [
          sub.id, doctorId, paymentId, preapprovalId || null,
          status, payment.status_detail as string || null,
          payment.transaction_amount as number || 0,
          payment.currency_id as string || 'ARS',
          payment.date_approved || null,
          payment.date_created || null,
          JSON.stringify(payment),
        ],
      );

      // Actualizar estado de suscripción según estado del pago
      if (status === 'approved') {
        const periodEnd = new Date();
        periodEnd.setMonth(periodEnd.getMonth() + 1);

        await this.db.query(
          `UPDATE subscriptions SET
             status = 'active', plan = 'pro',
             current_period_start = NOW(),
             current_period_end = $1,
             last_verified_at = NOW()
           WHERE id = $2`,
          [periodEnd, sub.id],
        );

        // Una sola suscripción vigente por médico: las anteriores (cambio de plan) quedan vencidas
        await this.db.query(
          `UPDATE subscriptions SET status = 'expired'
            WHERE doctor_id = $1 AND store = 'mercadopago' AND id <> $2 AND status IN ('active','grace_period','billing_retry','pending')`,
          [doctorId, sub.id],
        );
        this.logger.log(`MP payment approved: doctor ${doctorId} is Pro`);
        // Factura C automática (si ARCA no está lista queda pendiente y se emite después)
        await this.facturas.encolarPago(String(paymentId)).catch((e) => this.logger.warn(`Factura pendiente: ${e?.message}`));
      } else if (status === 'rejected') {
        await this.db.query(
          `UPDATE subscriptions SET status = 'billing_retry' WHERE id = $1 AND status <> 'pending'`,
          [sub.id],
        );
        this.logger.warn(`MP payment rejected for doctor ${doctorId}`);
        const d = await this.db.queryOne<any>(`SELECT first_name || ' ' || last_name AS n, email FROM doctors WHERE id = $1`, [doctorId]).catch(() => null);
        this.avisos.avisar('pago_rechazado', `Pago rechazado: ${d?.n || 'un médico'}`, `Mercado Pago rechazó el pago del plan de ${d?.n || doctorId} (${d?.email || ''}). La suscripción queda en reintento.`);
      }
    } catch (err) {
      this.logger.error(`MP payment notification error for ${paymentId}`, err);
    }
  }

  /**
   * Maneja notificación de cambio en la suscripción (preapproval).
   */
  private async handlePreapprovalNotification(preapprovalId: string): Promise<void> {
    const accessToken = this.getAccessToken();

    try {
      const response = await fetch(`${this.apiBase}/preapproval/${preapprovalId}`, {
        headers: { 'Authorization': `Bearer ${accessToken}` },
      });

      if (!response.ok) {
        this.logger.error(`MP get preapproval failed: ${response.status}`);
        return;
      }

      const preapproval = (await response.json()) as MpPreapproval;
      const externalRef = preapproval.external_reference;

      if (!externalRef) return;

      // Abono de la tienda online de una farmacia
      if (externalRef.startsWith('farmacia:')) {
        await this.db.query(
          `UPDATE farmacia_suscripciones SET estado = $2, proximo_cobro = $3, consultado_at = now(), updated_at = now() WHERE mp_preapproval_id = $1`,
          [preapprovalId, (preapproval as any).status, (preapproval as any).next_payment_date || null]);
        return;
      }

      const [doctorId] = externalRef.split('|');

      const sub = await this.db.queryOne<{ id: string; status: string; plan: string }>(
        `SELECT id, status, plan FROM subscriptions
         WHERE store_transaction_id = $1 OR
               (doctor_id = $2 AND store = 'mercadopago'
                AND status IN ('pending', 'active', 'grace_period', 'billing_retry'))
         ORDER BY created_at DESC LIMIT 1`,
        [preapprovalId, doctorId],
      );

      if (!sub) return;

      // Mapear estados de MP a nuestro modelo
      switch (preapproval.status) {
        case 'authorized':
        case 'active': {
          // El médico autorizó el débito mensual: se activa el plan. Si un cobro después falla, pasa a billing_retry.
          const next = (preapproval as any).next_payment_date ? new Date((preapproval as any).next_payment_date) : null;
          const act = await this.db.queryOne(
            `UPDATE subscriptions SET status = 'active', plan = 'pro', current_period_start = COALESCE(current_period_start, NOW()),
                    current_period_end = COALESCE($2::timestamptz, NOW() + interval '1 month'), last_verified_at = NOW()
              WHERE id = $1 AND status = 'pending' RETURNING id`,
            [sub.id, next],
          );
          if (act) {
            await this.db.query(
              `UPDATE subscriptions SET status = 'expired'
                WHERE doctor_id = $1 AND store = 'mercadopago' AND id <> $2 AND status IN ('active','grace_period','billing_retry','pending')`,
              [doctorId, sub.id],
            );
            await this.logEvent(sub.id, doctorId, 'activate', 'free', 'pro', 'pending', 'active', 'MP authorized');
          }
          break;
        }
        case 'paused':
          await this.db.query(
            `UPDATE subscriptions SET status = 'billing_retry' WHERE id = $1`,
            [sub.id],
          );
          break;
        case 'cancelled':
          await this.db.query(
            `UPDATE subscriptions SET cancelled_at = COALESCE(cancelled_at, NOW()),
                    status = CASE WHEN status = 'pending' THEN 'expired'::subscription_status ELSE status END
              WHERE id = $1`,
            [sub.id],
          );
          await this.logEvent(sub.id, doctorId, 'cancel', sub.plan, sub.plan, sub.status, sub.status, 'MP cancelled');
          break;
      }

      this.logger.log(`MP preapproval ${preapprovalId} status: ${preapproval.status}`);
    } catch (err) {
      this.logger.error(`MP preapproval notification error for ${preapprovalId}`, err);
    }
  }

  /** Cobro mensual de una suscripción (authorized_payment): si se aprobó, extiende el período un mes */
  private async handleAuthorizedPayment(id: string): Promise<void> {
    const accessToken = this.getAccessToken();
    try {
      const r = await fetch(`${this.apiBase}/authorized_payments/${id}`, { headers: { Authorization: `Bearer ${accessToken}` } });
      if (!r.ok) { this.logger.error(`MP get authorized_payment failed: ${r.status}`); return; }
      const ap = (await r.json()) as any;
      const preapprovalId = ap?.preapproval_id;
      const estadoPago = ap?.payment?.status || ap?.status;
      if (!preapprovalId) return;
      const sub = await this.db.queryOne<{ id: string; doctor_id: string; current_period_end: string }>(
        `SELECT id, doctor_id, current_period_end FROM subscriptions WHERE store_transaction_id = $1`, [preapprovalId]);
      if (!sub) return;
      if (estadoPago === 'approved') {
        await this.db.query(
          `UPDATE subscriptions SET status = 'active', plan = 'pro', last_verified_at = NOW(),
                  current_period_end = GREATEST(COALESCE(current_period_end, NOW()), NOW()) + interval '1 month'
            WHERE id = $1`, [sub.id]);
        this.logger.log(`MP cobro mensual aprobado (suscripción ${sub.id})`);
        await this.restaurarPrecio(sub.id).catch(() => {});
        // El pago mensual también genera su factura (idempotente por id de pago)
        if (ap?.payment?.id) await this.handlePaymentNotification(String(ap.payment.id));
      } else if (['rejected', 'cancelled'].includes(String(estadoPago))) {
        await this.db.query(`UPDATE subscriptions SET status = 'billing_retry' WHERE id = $1 AND status = 'active'`, [sub.id]);
        this.logger.warn(`MP cobro mensual rechazado (suscripción ${sub.id})`);
      }
    } catch (err) {
      this.logger.error(`MP authorized_payment error ${id}`, err);
    }
  }

  // ═══════════════════════════════════════════════════════════
  // CANCELAR SUSCRIPCIÓN
  // ═══════════════════════════════════════════════════════════

  /** Oferta de retención: el próximo cobro mensual con descuento (se restaura solo después de ese cobro) */
  async aplicarDescuento(doctorId: string, pct: number): Promise<{ antes: number; ahora: number }> {
    const sub = await this.db.queryOne<any>(
      `SELECT s.id, s.store_transaction_id, s.descuento_original, p.amount::float AS amount
         FROM subscriptions s LEFT JOIN mp_plans p ON p.internal_plan = s.store_product_id
        WHERE s.doctor_id = $1 AND s.store = 'mercadopago' AND s.status IN ('active','grace_period','billing_retry')
        ORDER BY s.created_at DESC LIMIT 1`, [doctorId]);
    if (!sub?.store_transaction_id || !sub.amount) throw new BadRequestException('No encontramos una suscripción activa para aplicar el descuento');
    if (sub.descuento_original) throw new BadRequestException('Ya tenés un descuento aplicado para el próximo mes');
    const ahora = Math.round(sub.amount * (1 - pct));
    const r = await fetch(`${this.apiBase}/preapproval/${sub.store_transaction_id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.getAccessToken()}` },
      body: JSON.stringify({ auto_recurring: { transaction_amount: ahora, currency_id: 'ARS' } }),
    });
    if (!r.ok) { this.logger.error(`MP descuento falló: ${r.status}`); throw new BadRequestException('No pudimos aplicar el descuento. Escribinos a support@tusrecetasmed.com'); }
    await this.db.query(`UPDATE subscriptions SET descuento_original = $2 WHERE id = $1`, [sub.id, sub.amount]);
    return { antes: sub.amount, ahora };
  }

  /** Después del cobro con descuento vuelve al precio normal */
  private async restaurarPrecio(subId: string) {
    const s = await this.db.queryOne<any>(`SELECT store_transaction_id, descuento_original::float AS original FROM subscriptions WHERE id = $1`, [subId]);
    if (!s?.original || !s.store_transaction_id) return;
    const r = await fetch(`${this.apiBase}/preapproval/${s.store_transaction_id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.getAccessToken()}` },
      body: JSON.stringify({ auto_recurring: { transaction_amount: s.original, currency_id: 'ARS' } }),
    }).catch(() => null);
    if (r?.ok) await this.db.query(`UPDATE subscriptions SET descuento_original = NULL WHERE id = $1`, [subId]);
    else this.logger.error(`MP: no se pudo restaurar el precio de la suscripción ${subId}`);
  }

  async cancelSubscription(doctorId: string, motivo?: string): Promise<void> {
    const sub = await this.db.queryOne<{
      id: string; store_transaction_id: string; status: string; plan: string;
    }>(
      `SELECT id, store_transaction_id, status, plan FROM subscriptions
       WHERE doctor_id = $1 AND store = 'mercadopago'
         AND status IN ('active', 'grace_period', 'billing_retry', 'pending')
       ORDER BY created_at DESC LIMIT 1`,
      [doctorId],
    );

    if (!sub) {
      throw new BadRequestException('No tenés una suscripción activa de Mercado Pago');
    }

    const accessToken = this.getAccessToken();

    const quien = await this.db.queryOne<any>(`SELECT first_name || ' ' || last_name AS n, email FROM doctors WHERE id = $1`, [doctorId]).catch(() => null);
    this.avisos.avisar('baja', `Baja de suscripción: ${quien?.n || 'un médico'}`, `${quien?.n || doctorId} (${quien?.email || ''}) canceló su plan de Mercado Pago.${motivo ? `\nMotivo: ${motivo}` : ''}`);

    // Cancelar en MP
    try {
      const response = await fetch(`${this.apiBase}/preapproval/${sub.store_transaction_id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ status: 'cancelled' }),
      });

      if (!response.ok) {
        this.logger.error(`MP cancel failed: ${response.status}`);
      }
    } catch (err) {
      this.logger.error('MP cancel error', err);
    }

    // Marcar como cancelada localmente (sigue activa hasta fin del período)
    await this.db.query(
      `UPDATE subscriptions SET cancelled_at = NOW() WHERE id = $1`,
      [sub.id],
    );

    await this.logEvent(sub.id, doctorId, 'cancel', sub.plan, sub.plan, sub.status, sub.status, 'user_cancelled_mp');
    this.logger.log(`MP subscription cancelled for doctor ${doctorId}`);
  }

  // ═══════════════════════════════════════════════════════════
  // HELPERS
  // ═══════════════════════════════════════════════════════════

  private getAccessToken(): string {
    const token = this.config.get<string>('MP_ACCESS_TOKEN');
    if (!token) {
      throw new InternalServerErrorException('Mercado Pago no está configurado (MP_ACCESS_TOKEN)');
    }
    return token;
  }

  private async logEvent(
    subscriptionId: string, doctorId: string,
    eventType: string, fromPlan: string, toPlan: string,
    fromStatus: string, toStatus: string, reason?: string,
  ): Promise<void> {
    await this.db.query(
      `INSERT INTO subscription_events
         (subscription_id, doctor_id, event_type, from_plan, to_plan,
          from_status, to_status, store, reason)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'mercadopago', $8)`,
      [subscriptionId, doctorId, eventType, fromPlan, toPlan, fromStatus, toStatus, reason],
    );
  }
}
