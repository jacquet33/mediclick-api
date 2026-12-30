import { rol } from './common/rol';
import { Logger } from '@nestjs/common';
import { PlataformaService } from './modules/plataforma/plataforma.service';
import { PlataformaController } from './modules/plataforma/plataforma.controller';
import { QueueService } from './common/queue.service';
import { AvisosAdminService } from './common/avisos-admin.service';
import { RegistroActividadService } from './common/registro-actividad.service';
import { SegundoFactorService } from './modules/auth/segundo-factor.service';
import { SegundoFactorController } from './modules/auth/segundo-factor.controller';
import { EstadoService, EstadoController, RegistroActividadController } from './modules/plataforma/estado.service';
import { FiscalizacionService } from './modules/plataforma/fiscalizacion.service';
import { RetiroService, RetiroController } from './modules/prescriptions/retiro.service';
import { SeguimientoService } from './modules/seguimiento/seguimiento.service';
import { CobrosService } from './modules/cobros/cobros.service';
import { ArcaService } from './modules/facturacion/arca.service';
import { FacturasService } from './modules/facturacion/facturas.service';
import { FacturasController } from './modules/facturacion/facturas.controller';
import { CobrosController } from './modules/cobros/cobros.controller';
import { SeguimientoController, SeguimientoPublicoController } from './modules/seguimiento/seguimiento.controller';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe } from '@nestjs/common';
import { join } from 'path';
import { json } from 'express';
import { SanitizeInterceptor } from './common/interceptors/sanitize.interceptor';
import { GlobalExceptionFilter } from './common/filters/http-exception.filter';
import { Module, Controller, Get, NestModule, MiddlewareConsumer } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { DatabaseService } from './database/database.service';
import { AuthController, AuthSessionController } from './modules/auth/auth.controller';
import { WhatsappWebhookController } from './modules/whatsapp/whatsapp-webhook.controller';
import { InboxController } from './modules/notifications/inbox.controller';
import { WhatsappAccountService } from './modules/reminders/whatsapp-account.service';
import { WhatsappAccountController } from './modules/reminders/whatsapp-account.controller';
import { PlanesController } from './modules/subscriptions/planes.controller';
import { MedicamentosController } from './modules/medicamentos/medicamentos.controller';
import { CoberturaController } from './modules/cobertura/cobertura.controller';
import { PedidosController, PedidosFarmaciaController } from './modules/pedidos/pedidos.controller';
import { PedidosService } from './modules/pedidos/pedidos.service';
import { TiendaController, TiendaFarmaciaController } from './modules/tienda/tienda.controller';
import { TiendaService } from './modules/tienda/tienda.service';
import { CoberturaService } from './modules/cobertura/cobertura.service';
import { MedicamentosService } from './modules/medicamentos/medicamentos.service';
import { PlanesService } from './modules/subscriptions/planes.service';
import { CotizacionService } from './modules/subscriptions/cotizacion.service';
import { WhatsappRespuestasService } from './modules/whatsapp/whatsapp-respuestas.service';
import { AuthService } from './modules/auth/auth.service';
import { OAuthController } from './modules/auth/oauth.controller';
import { OAuthService } from './modules/auth/oauth.service';
import { OrganizationController, InvitationController } from './modules/organizations/organization.controller';
import { OrganizationService } from './modules/organizations/organization.service';
import { PatientController } from './modules/patients/patient.controller';
import { PatientService } from './modules/patients/patient.service';
import { PatientHistoryService } from './modules/patients/patient-history.service';
import { AppointmentController } from './modules/appointments/appointment.controller';
import { AppointmentService } from './modules/appointments/appointment.service';
import { PrescriptionController } from './modules/prescriptions/prescription.controller';
import { PrescriptionService } from './modules/prescriptions/prescription.service';
import { PrescriptionPdfService } from './modules/prescriptions/prescription-pdf.service';
import { HilosPdf } from './modules/prescriptions/hilos-pdf';
import { PrescriptionTemplateController } from './modules/prescriptions/prescription-template.controller';
import { PrescriptionTemplateService } from './modules/prescriptions/prescription-template.service';
import { MedicalRecordController } from './modules/medical-records/medical-record.controller';
import { BorradorService } from './modules/medical-records/borrador.service';
import { MedicalRecordService } from './modules/medical-records/medical-record.service';
import { MedicalRecordPdfService } from './modules/medical-records/medical-record-pdf.service';
import { ChatController } from './modules/chat/chat.controller';
import { ChatService } from './modules/chat/chat.service';
import { ScheduleController } from './modules/schedules/schedule.controller';
import { ScheduleService } from './modules/schedules/schedule.service';
import { BookingController, PublicBookingController } from './modules/booking/booking.controller';
import { BookingService } from './modules/booking/booking.service';
import { BookingPageController } from './modules/booking/page.controller';
import { DirectoryController } from './modules/booking/directory.controller';
import { PublicChatbotController, ChatbotConfigController } from './modules/chatbot/chatbot.controller';
import { ChatbotService } from './modules/chatbot/chatbot.service';
import { HubController } from './modules/hub/hub.controller';
import { HubService } from './modules/hub/hub.service';
import { GenericRestAdapter } from './modules/hub/adapters/generic-rest.adapter';
import { ManualAdapter } from './modules/hub/adapters/manual.adapter';
import { InsurerController } from './modules/insurers/insurer.controller';
import { InsurerService } from './modules/insurers/insurer.service';
import { NomenclatorController } from './modules/nomenclators/nomenclator.controller';
import { NomenclatorService } from './modules/nomenclators/nomenclator.service';
import { BillingController } from './modules/billing/billing.controller';
import { BillingService } from './modules/billing/billing.service';
import { ReminderSettingsController } from './modules/reminders/reminder-settings.controller';
import { ReminderSettingsService } from './modules/reminders/reminder-settings.service';
import { RolesController, OrgMembersController } from './modules/roles/roles.controller';
import { RolesService } from './modules/roles/roles.service';
import { WaitlistController, PublicWaitlistController } from './modules/waitlist/waitlist.controller';
import { WaitlistService } from './modules/waitlist/waitlist.service';
import { PushController } from './modules/push/push.controller';
import { PushNotificationService } from './modules/push/push.service';
import { SubscriptionController } from './modules/subscriptions/subscription.controller';
import { SubscriptionService } from './modules/subscriptions/subscription.service';
import { ProfileController } from './modules/profile/profile.controller';
import { ProfileService } from './modules/profile/profile.service';
import { VerificationController } from './modules/verification/verification.controller';
import { VerificationService } from './modules/verification/verification.service';
import { RefepsService } from './modules/verification/refeps.service';
import { PrescriptionSigningService } from './modules/prescriptions/prescription-signing.service';
import { DigitalSignatureService } from './modules/prescriptions/digital-signature.service';
import { DigitalSignatureController } from './modules/prescriptions/digital-signature.controller';
import { PharmacyService } from './modules/pharmacy/pharmacy.service';
import { PrivacyController } from './modules/privacy/privacy.controller';
import { FhirService } from './modules/prescriptions/fhir.service';
import { CentralRepoService } from './modules/prescriptions/central-repo.service';
import { PharmacyApiController, PharmacyAdminController } from './modules/pharmacy/pharmacy.controller';
import { AuditController } from './modules/audit/audit.controller';
import { AuditService } from './modules/audit/audit.service';
import { ConsentController } from './modules/consent/consent.controller';
import { ConsentService } from './modules/consent/consent.service';
import { OnboardingController } from './modules/onboarding/onboarding.controller';
import { OnboardingService } from './modules/onboarding/onboarding.service';
import { ReminderCronController } from './modules/reminders/reminder-cron.controller';
import { ReminderCronService } from './modules/reminders/reminder-cron.service';
import { WhatsappReminderService } from './modules/reminders/whatsapp-reminder.service';
import { DocumentsService } from './modules/documents/documents.service';
import { AiService } from './modules/ai/ai.service';
import { GrowthService } from './modules/growth/growth.service';
import { ActivityService } from './modules/activity/activity.service';
import { AdminActivityController, OnboardingPublicController } from './modules/activity/activity.controller';
import { GrowthController } from './modules/growth/growth.controller';
import { AiController } from './modules/ai/ai.controller';
import { PatientDocumentsController, MyDocumentsController, EstudiosController } from './modules/documents/documents.controller';
import { WhatsappReminderController } from './modules/reminders/whatsapp-reminder.controller';
import { DashboardController } from './modules/dashboard/dashboard.controller';
import { WidgetController } from './modules/widget/widget.controller';
import { OdontologiaController, OdontologiaService } from './modules/odontologia/odontologia.controller';
import { DashboardService } from './modules/dashboard/dashboard.service';
import { PaymentController } from './modules/payments/payment.controller';
import { MercadoPagoService } from './modules/payments/mercadopago.service';
import { EmailService } from './modules/email/email.service';
import { TurnoEmailService } from './modules/booking/turno-email.service';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerModule, ThrottlerStorage } from '@nestjs/throttler';
import { IpThrottlerGuard } from './common/guards/ip-throttler.guard';
import { APP_GUARD } from '@nestjs/core';
import { AuthGuard } from './common/guards/auth.guard';
import { ProGuard } from './common/guards/pro.guard';
import { RedisService } from './common/redis.service';
import { ThrottlerRedisStorage } from './common/throttler-redis.storage';
import helmet from 'helmet';
import { RequestIdMiddleware } from './common/middleware/request-id.middleware';
import { RequestLoggerMiddleware } from './common/middleware/request-logger.middleware';

import { Public } from './common/guards/auth.guard';
import { SkipThrottle } from './common/decorators/throttle.decorator';

@Public()
@SkipThrottle()
@Controller('api/v1')
class HealthController {
  constructor(private db: DatabaseService, private config: ConfigService, private plataforma: PlataformaService) {}

  @Get('health')
  async health() {
    const dbOk = await this.db.isHealthy();
    const schema = dbOk
      ? await this.db.queryOne<{ v: string }>(`SELECT max(filename) AS v FROM schema_migrations`).catch(() => null)
      : null;
    return {
      status: dbOk ? 'ok' : 'degraded',
      service: 'mediclick-api',
      schema: schema?.v?.slice(0, 3) || null,
      version: '1.0.0',
      database: dbOk ? 'connected' : 'disconnected',
      timestamp: new Date().toISOString(),
    };
  }

  @Get('public/config')
  async publicConfig() {
    return {
      // Servicios prendidos desde el panel de administración (p. ej. receta electrónica)
      ...(await this.plataforma.publica()),
      // produccion | fiscalizacion (en fiscalización la web muestra un aviso de datos ficticios)
      entorno: process.env.ENTORNO || 'produccion',
      googleClientId: this.config.get('GOOGLE_CLIENT_ID_WEB') || this.config.get('GOOGLE_CLIENT_ID') || '',
      appleSignInEnabled: !!this.config.get('APPLE_CLIENT_ID'),
      // Clave pública de Cloudflare Turnstile (captcha). Vacía = sin captcha
      turnstileSiteKey: this.config.get('TURNSTILE_SECRET') ? (this.config.get('TURNSTILE_SITE_KEY') || '') : '',
      // Link de la app para médicos (App Store). Variable IOS_APP_STORE_URL (vacío = "próximamente")
      iosAppUrl: this.config.get('IOS_APP_STORE_URL') || '',
      androidAppUrl: this.config.get('ANDROID_APP_URL') || '',
    };
  }
}

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    JwtModule.register({ global: true }),
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 60 }]),
  ],
  controllers: [
    HealthController,
    AuthController,
    AuthSessionController,
    WhatsappWebhookController,
    PlataformaController,
    SeguimientoController, SeguimientoPublicoController,
    CobrosController,
    FacturasController,
    InboxController,
    WhatsappAccountController,
    PlanesController,
    MedicamentosController,
    CoberturaController,
    PedidosController,
    PedidosFarmaciaController,
    TiendaController,
    TiendaFarmaciaController,
    OAuthController,
    SegundoFactorController,
    EstadoController,
    RetiroController,
    RegistroActividadController,
    OrganizationController,
    InvitationController,
    PatientController,
    AppointmentController,
    PrescriptionController,
    PrescriptionTemplateController,
    MedicalRecordController,
    ChatController,
    ScheduleController,
    BookingController,
    PublicBookingController,
    BookingPageController,
    DirectoryController,
    PublicChatbotController,
    ChatbotConfigController,
    HubController,
    InsurerController,
    NomenclatorController,
    BillingController,
    ReminderSettingsController,
    RolesController,
    OrgMembersController,
    WaitlistController,
    PublicWaitlistController,
    PushController,
    SubscriptionController,
    ProfileController,
    VerificationController,
    DigitalSignatureController,
    PharmacyApiController,
    PharmacyAdminController,
    PrivacyController,
    AuditController,
    ConsentController,
    OnboardingController,
    PatientDocumentsController, MyDocumentsController, EstudiosController, AiController, GrowthController, AdminActivityController, OnboardingPublicController, WhatsappReminderController, ReminderCronController,
    DashboardController,
    WidgetController,
    OdontologiaController,
    PaymentController,
  ],
  providers: [
    { provide: APP_GUARD, useClass: IpThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    RedisService,
    QueueService,
    AvisosAdminService,
    RegistroActividadService,
    SegundoFactorService,
    EstadoService,
    FiscalizacionService,
    RetiroService,
    SeguimientoService,
    CobrosService,
    ArcaService,
    FacturasService,
    PlataformaService,
    ThrottlerRedisStorage,
    { provide: ThrottlerStorage, useExisting: ThrottlerRedisStorage }, // límites compartidos en Redis
    DatabaseService,
    AuthService,
    OAuthService,
    OrganizationService,
    PatientService,
    PatientHistoryService,
    AppointmentService,
    PrescriptionService,
    PrescriptionPdfService,
    HilosPdf,
    PrescriptionTemplateService,
    ChatbotService,
    BorradorService, MedicalRecordService,
    MedicalRecordPdfService,
    ChatService,
    ScheduleService,
    WhatsappAccountService,
    BookingService,
    HubService,
    GenericRestAdapter,
    ManualAdapter,
    InsurerService,
    NomenclatorService,
    BillingService,
    ReminderSettingsService,
    RolesService,
    WaitlistService,
    PushNotificationService,
    SubscriptionService,
    ProfileService,
    VerificationService,
    RefepsService,
    PrescriptionSigningService,
    DigitalSignatureService,
    PharmacyService,
    FhirService,
    CentralRepoService,
    AuditService,
    ConsentService,
    OnboardingService,
    ReminderCronService, WhatsappReminderService, DocumentsService, AiService, GrowthService, ActivityService,
    DashboardService,
    MercadoPagoService,
    PlanesService,
    CotizacionService,
    MedicamentosService,
    CoberturaService,
    PedidosService,
    TiendaService,
    WhatsappRespuestasService,
    EmailService,
    TurnoEmailService,
    OdontologiaService,
    { provide: APP_GUARD, useClass: ProGuard },
  ],
})
class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(RequestIdMiddleware, RequestLoggerMiddleware)
      .forRoutes('*');
  }
}

// Convert snake_case body keys to camelCase (iOS sends snake_case, NestJS DTOs expect camelCase)
function snakeToCamel(obj: any): any {
  if (Array.isArray(obj)) return obj.map(snakeToCamel);
  if (obj && typeof obj === 'object' && !(obj instanceof Date)) {
    return Object.keys(obj).reduce((acc: any, key: string) => {
      const camel = key.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
      acc[camel] = snakeToCamel(obj[key]);
      return acc;
    }, {});
  }
  return obj;
}

// Primeras partes de URL que no pueden ser el link corto de un médico
const RUTAS_RESERVADAS = new Set([
  'api', 'listo', 'js', 'css', 'img', 'shots', 'assets', 'public', 'app', 'admin', 'www', 'static',
  'portal', 'medicos', 'para-medicos', 'odontologos', 'odontologia', 'para-odontologos', 'reservar', 'registro', 'turno', 'cobertura', 'farmacia', 'farmacias',
  'privacidad', 'terminos', 'pedido', 'pedidos', 'pedido-tienda', 'farmacia-tienda', 'tienda', 'f', 'verificar-receta', 'receta', 'recetas', 'payment-result', 'index', 'health', 'estado', 'api-docs', 'fiscalizacion', 'seguridad', 'retirar',
  'login', 'ingresar', 'registrarse', 'precios', 'planes', 'ayuda', 'soporte', 'contacto', 'blog', 'favicon',
  'robots', 'sitemap', 'manifest', 'hospital', 'clinica', 'consultorio', 'tuconsultorio', 'tuconsultorioonline', 'tusrecetasmed', 'tusrecetas', 'rispy',
]);

/** Proceso worker: sin servidor HTTP, solo tareas programadas y colas. Late cada 15 s para el healthcheck. */
async function bootstrapWorker() {
  const ctx = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn', 'log'] });
  ctx.enableShutdownHooks();
  const latir = () => { try { require('fs').writeFileSync('/tmp/latido', String(Date.now())); } catch { /* sin disco: el healthcheck avisará */ } };
  latir();
  setInterval(latir, 15_000).unref();
  new Logger('Worker').log('Worker listo: tareas programadas y colas (sin HTTP)');
}

/** true mientras esta copia se está retirando: el balanceador deja de mandarle pedidos */
let retirando = false;

/**
 * Apagado sin perder pedidos (hay dos copias de la API detrás del balanceador):
 *  1) /listo pasa a 503 y el balanceador manda todo a la otra copia; acá se sigue atendiendo mientras se entera
 *  2) se dejan de aceptar conexiones y se espera a que terminen los pedidos en curso
 *  3) recién ahí se cierran la base y Redis
 * No se usa enableShutdownHooks: Nest cierra la base ANTES que el servidor HTTP y los pedidos en curso fallaban.
 */
function apagadoSinCortes(app: NestExpressApplication) {
  const log = new Logger('Apagado');
  const srv = app.getHttpServer();
  // Más largo que las conexiones reutilizadas del balanceador (90 s): si no, a veces mandaba un pedido
  // por una conexión que la API acababa de cerrar.
  srv.keepAliveTimeout = 95_000;
  srv.headersTimeout = 100_000;
  const espera = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
  const apagar = async (senal: string) => {
    if (retirando) return;
    retirando = true;
    log.log(`${senal}: me retiro del balanceador`);
    await espera(Number(process.env.APAGADO_AVISO_MS) || (process.env.NODE_ENV === 'production' ? 8_000 : 0));
    const cerrado = new Promise<void>((ok) => srv.close(() => ok()));
    const barrer = setInterval(() => srv.closeIdleConnections(), 250);
    srv.closeIdleConnections();
    await Promise.race([cerrado, espera(40_000)]);
    clearInterval(barrer);
    await espera(1_000); // tareas que quedaron corriendo después de responder (avisos, registros)
    log.log('Pedidos terminados: cierro');
    await Promise.race([app.close().catch((e) => log.error(e.message)), espera(8_000)]);
    process.exit(0);
  };
  process.on('SIGTERM', () => void apagar('SIGTERM'));
  process.on('SIGINT', () => void apagar('SIGINT'));
}

async function bootstrap() {
  if (rol() === 'worker') return bootstrapWorker();
  // CORS: allow the app's own domain + localhost for dev
  const allowedOrigins = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  // Dominios propios: siempre permitidos (el nuevo de Rispy Health y el anterior, mientras dure la migración).
  // En producción nunca se abre a cualquier origen, aunque falte CORS_ORIGINS.
  if (allowedOrigins.length || process.env.NODE_ENV === 'production') {
    for (const o of ['https://tusrecetasmed.com', 'https://www.tusrecetasmed.com', 'https://medicos.rispy.io', 'https://mediclick.art3d-studio.com.ar']) {
      if (!allowedOrigins.includes(o)) allowedOrigins.push(o);
    }
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    cors: {
      origin: allowedOrigins.length
        ? (origin, callback) => {
            // Allow requests with no origin (mobile apps, server-to-server)
            if (!origin) return callback(null, true);
            if (allowedOrigins.includes(origin)) {
              return callback(null, true);
            }
            callback(new Error('CORS not allowed'));
          }
        : true, // fallback: allow all in dev if CORS_ORIGINS not set
      credentials: true,
    },
  });
  // Chequeo del balanceador: va primero, sin base ni registro (se consulta cada 2 segundos)
  app.use((req: any, res: any, next: any) => {
    if (req.url === '/listo') return res.status(retirando ? 503 : 200).type('text/plain').send(retirando ? 'retirando' : 'ok');
    if (retirando) res.setHeader('Connection', 'close');
    next();
  });
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'", 'https://accounts.google.com/gsi/client', 'https://challenges.cloudflare.com', 'https://connect.facebook.net'],
          // Las páginas públicas usan onclick="..." en los botones: Helmet los bloquea por defecto
          // (script-src-attr 'none') y el login del portal no hacía nada.
          scriptSrcAttr: ["'unsafe-inline'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://accounts.google.com/gsi/style'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com'],
          imgSrc: ["'self'", 'data:', 'https:'],
          connectSrc: ["'self'", 'https://accounts.google.com/gsi/', 'https://challenges.cloudflare.com', 'https://*.facebook.com', 'https://connect.facebook.net'],
          frameSrc: ["'self'", 'https://accounts.google.com/gsi/', 'https://challenges.cloudflare.com', 'https://*.facebook.com'],
        },
      },
      // Login con Google (popup): con COOP "same-origin" la ventana de Google no puede devolver
      // la respuesta y queda en blanco en /gsi/transform; y Google valida el origen con el Referer.
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    }),
  );
  app.useGlobalFilters(new GlobalExceptionFilter());
  app.useGlobalInterceptors(new SanitizeInterceptor());
  app.useGlobalPipes(new ValidationPipe({
    whitelist: true,           // strip unknown properties
    forbidNonWhitelisted: true, // throw on unknown properties
    transform: true,           // auto-transform payloads to DTO instances
    transformOptions: { enableImplicitConversion: true },
    stopAtFirstError: false,
  }));
  // Páginas públicas: /portal y /portal.html sirven lo mismo (los mails enlazan sin .html)
  // Dominio anterior (mediclick.art3d-studio.com.ar): las páginas redirigen al nuevo.
  // La API sigue respondiendo ahí para las versiones de la app que todavía lo usan.
  app.use((req, res, next) => {
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(':')[0].toLowerCase();
    const url = String(req.originalUrl || req.url || '/');
    if (host === 'medicos.rispy.io' && (url === '/' || url.startsWith('/?'))) {
      req.url = '/medicos.html' + url.slice(1);
    }
    // Link corto del médico: tusrecetasmed.com/su-nombre → su página de reservas
    if ((req.method === 'GET' || req.method === 'HEAD')) {
      const m = url.match(/^\/([a-z0-9][a-z0-9-]{2,59})\/?(\?.*)?$/i);
      if (m && !RUTAS_RESERVADAS.has(m[1].toLowerCase())) req.url = '/reservar.html' + (m[2] || '');
      // Tienda online de una farmacia: tusrecetasmed.com/f/su-farmacia
      const f = url.match(/^\/f\/([a-z0-9][a-z0-9-]{2,59})\/?(\?.*)?$/i);
      if (f) req.url = '/tienda.html?s=' + f[1].toLowerCase() + (f[2] ? '&' + f[2].slice(1) : '');
    }
    // Dominios anteriores → tusrecetasmed.com (solo páginas: la API sigue respondiendo en todos para las apps viejas).
    // REDIRECT_OLD_DOMAINS=true se activa recién cuando el dominio nuevo ya tiene certificado.
    if ((req.method === 'GET' || req.method === 'HEAD') && !url.startsWith('/api/') && !url.startsWith('/.well-known/')) {
      const nuevo = process.env.PUBLIC_DOMAIN || 'tusrecetasmed.com';
      const migrar = process.env.REDIRECT_OLD_DOMAINS === 'true';
      const destino = url.replace(/^\/portal\.html/, '/portal');
      if (host === 'www.' + nuevo) return res.redirect(301, `https://${nuevo}${destino}`);
      if (migrar && ['tuconsultorio.rispy.io', 'medicos.rispy.io', 'mediclick.art3d-studio.com.ar'].includes(host)) {
        const ruta = host === 'medicos.rispy.io' && (url === '/' || url.startsWith('/?')) ? '/medicos' + url.slice(1) : destino;
        return res.redirect(301, `https://${nuevo}${ruta}`);
      }
      if (!migrar && host === 'mediclick.art3d-studio.com.ar') return res.redirect(301, 'https://tuconsultorio.rispy.io' + destino);
    }
    next();
  });
  // Detrás de Traefik (red de Docker): tomar la IP real del cliente para límites y auditoría
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');
  // security.txt (RFC 9116): contacto para reportar vulnerabilidades
  app.getHttpAdapter().getInstance().get('/.well-known/security.txt', (_req: any, res: any) => {
    res.type('text/plain').send(
      'Contact: mailto:support@tusrecetasmed.com\nExpires: 2027-12-31T23:59:59.000Z\nPreferred-Languages: es, en\nCanonical: https://tusrecetasmed.com/.well-known/security.txt\nPolicy: https://tusrecetasmed.com/privacidad\n');
  });
  // Permisos del navegador: cámara solo para escanear el QR de las recetas; nada de micrófono ni ubicación
  app.use((_req: any, res: any, next: any) => {
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(), payment=(self), usb=(), interest-cohort=()');
    next();
  });
  // Entorno de fiscalización: que los buscadores no lo indexen
  if (process.env.ENTORNO === 'fiscalizacion') app.use((_req: any, res: any, next: any) => { res.setHeader('X-Robots-Tag', 'noindex, nofollow'); next(); });
  app.useStaticAssets(join(__dirname, '..', 'public'), { extensions: ['html'] });
  
  // Auto-convert snake_case → camelCase on all incoming JSON bodies.
  // El JSON se parsea acá mismo: Nest agrega su parser recién en init(), así que sin esto
  // req.body todavía no existía y la conversión nunca corría (las apps mandan snake_case
  // y los DTO rechazaban esos campos, o se guardaban vacíos).
  // Los webhooks de terceros (Mercado Pago, Apple, Google) se dejan tal cual llegan.
  // rawBody: necesario para validar la firma de los webhooks de Meta (X-Hub-Signature-256)
  app.use(json({ limit: '10mb', verify: (req: any, _res: any, buf: Buffer) => { if (String(req.originalUrl || '').includes('/webhooks/')) req.rawBody = buf; } }));
  app.use((req: any, _res: any, next: any) => {
    if (req.body && typeof req.body === 'object' && !String(req.originalUrl || req.url).includes('/webhooks/')) {
      req.body = snakeToCamel(req.body);
    }
    next();
  });
  const port = process.env.PORT || 3000;
  await app.listen(port, '0.0.0.0');
  apagadoSinCortes(app);
  console.log(`TusRecetasMed API v1.0.0 running on port ${port}`);
  console.log(`Health: http://localhost:${port}/api/v1/health`);
}
bootstrap();
