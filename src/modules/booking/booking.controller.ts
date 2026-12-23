const PDFDocument = require('pdfkit');
import { join } from 'path';
const QRCode = require('qrcode');
import { Response } from 'express';
import { ScheduleService } from '../schedules/schedule.service';
import { UseGuards, Res } from '@nestjs/common';
import { CaptchaGuard } from '../../common/guards/captcha.guard';
import { Controller, Get, Post, Put, Patch, Body, Param, Query } from '@nestjs/common';
import { BookingService } from './booking.service';
import { WhatsappReminderService } from '../reminders/whatsapp-reminder.service';
import { TurnoEmailService } from './turno-email.service';
import { CreateBookingDto, BookingSettingsDto } from '../../common/dto/booking.dto';
import { PublicRegisterPatientDto } from '../../common/dto/public-patient.dto';
import { UploadPaymentProofDto, CancelBookingDto, WhatsappReminderDto } from '../../common/dto/misc.dto';
import { OrgId, DoctorId } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/guards/auth.guard';
import { PublicThrottle, StrictThrottle } from '../../common/decorators/throttle.decorator';

// ═══════════════════════════════════════════════════════════
// PÚBLICO — sin autenticación (para pacientes)
// ═══════════════════════════════════════════════════════════

@Public()
@PublicThrottle()
@Controller('api/v1/public/booking')
export class PublicBookingController {
  constructor(private bookingService: BookingService, private waReminder: WhatsappReminderService, private schedules: ScheduleService, private turnoEmail: TurnoEmailService) {}

  /** POST /public/booking/status/:token/whatsapp-reminder — el paciente pide recordatorio 1 día antes */
  @Post('status/:token/whatsapp-reminder')
  whatsappReminder(@Param('token') token: string, @Body() body: WhatsappReminderDto) {
    return this.waReminder.solicitar(token, String(body?.phone || ''));
  }

  /** GET /public/booking/doctor/:doctorSlug — todos los consultorios del doctor */
  @Get('doctor/:doctorSlug')
  getDoctorLocations(@Param('doctorSlug') doctorSlug: string) {
    return this.bookingService.getPublicDoctorLocations(doctorSlug);
  }

  /** GET /public/booking/:slug — perfil del médico (por org_doctor slug) */
  @Get(':slug')
  getProfile(@Param('slug') slug: string) {
    return this.bookingService.getPublicProfile(slug);
  }

  /** GET /public/booking/:slug/qr — QR (PNG) del link de turnos del médico, para imprimir en el consultorio */
  @Get(':slug/qr')
  async getQr(@Param('slug') slug: string, @Res() res: Response) {
    const p: any = await this.bookingService.getPublicProfile(slug);
    const base = (process.env.BASE_URL || 'https://tusrecetasmed.com').replace(/\/$/, '');
    const png: Buffer = await QRCode.toBuffer(`${base}/${p.public_slug}`, { width: 720, margin: 2, color: { dark: '#1B2A20', light: '#FFFFFF' } });
    res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400', 'Content-Disposition': `inline; filename="turnos-${p.public_slug}.png"` });
    res.end(png);
  }

  /** GET /public/booking/:slug/cartel.pdf — cartel A4 con el QR para imprimir y pegar en el consultorio */
  @Get(':slug/cartel.pdf')
  async getCartel(@Param('slug') slug: string, @Res() res: Response) {
    const p: any = await this.bookingService.getPublicProfile(slug);
    const base = (process.env.BASE_URL || 'https://tusrecetasmed.com').replace(/\/$/, '');
    const link = `${base}/${p.public_slug}`;
    const qr: Buffer = await QRCode.toBuffer(link, { width: 900, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#1B2A20', light: '#FFFFFF' } });
    const doc = new PDFDocument({ size: 'A4', margin: 0, info: { Title: `Turnos online — Dr/a. ${p.doctor_name}`, Author: 'TusRecetasMed' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    const fin = new Promise<Buffer>((ok) => doc.on('end', () => ok(Buffer.concat(chunks))));
    const W = 595.28, H = 841.89, cx = W / 2;
    const tinta = '#1B2A20', cara = '#1F5130', salvia = '#3C763D', suave = '#6B5F55';

    // Fondo crema y franja superior
    doc.rect(0, 0, W, H).fill('#FAFCF9');
    doc.rect(0, 0, W, 150).fill('#1B2A20');
    try { doc.image(join(__dirname, '..', '..', '..', 'public', 'img', 'logo-256.png'), cx - 26, 30, { width: 52 }); } catch { /* sin logo */ }
    doc.font('Helvetica-Bold').fontSize(20).fillColor('#FFFFFF');
    const marca1 = 'TusRecetas', marca2 = 'Med';
    const wMarca = doc.widthOfString(marca1) + doc.widthOfString(marca2);
    doc.text(marca1, cx - wMarca / 2, 94, { continued: true }).fillColor('#B9C79B').text(marca2);

    // Titular
    doc.font('Helvetica-Bold').fontSize(34).fillColor(tinta).text('Sacá tu turno online', 0, 190, { width: W, align: 'center' });
    doc.font('Helvetica').fontSize(15).fillColor(suave).text('Sin llamar, las 24 horas, desde tu celular', 0, 234, { width: W, align: 'center' });

    // Médico
    const prof = `Dr/a. ${p.doctor_name}`;
    doc.font('Helvetica-Bold').fontSize(20).fillColor(cara).text(prof, 40, 280, { width: W - 80, align: 'center' });
    const sub = [p.specialty, p.medical_license ? `MP ${p.medical_license}` : null, p.org_name && p.org_name !== `Dr. ${p.doctor_name}` ? p.org_name : null].filter(Boolean).join('  ·  ');
    if (sub) doc.font('Helvetica').fontSize(12).fillColor(suave).text(sub, 40, 308, { width: W - 80, align: 'center' });

    // QR en tarjeta blanca
    const q = 300, qx = cx - q / 2, qy = 345;
    doc.roundedRect(qx - 22, qy - 22, q + 44, q + 44, 26).lineWidth(1.2).fillAndStroke('#FFFFFF', '#DCE6DA');
    doc.image(qr, qx, qy, { width: q });

    // Link
    const corto = link.replace(/^https?:\/\//, '');
    doc.font('Helvetica-Bold').fontSize(19).fillColor(tinta).text(corto, 0, qy + q + 40, { width: W, align: 'center' });

    // Pasos
    const pasos = ['Abrí la cámara y apuntá al código', 'Elegí el día y el horario', 'Listo: te llega el recordatorio por WhatsApp'];
    const py = qy + q + 86, colW = (W - 80) / 3;
    pasos.forEach((t, i) => {
      const x = 40 + i * colW;
      doc.circle(x + colW / 2, py + 14, 14).fill(salvia);
      doc.font('Helvetica-Bold').fontSize(13).fillColor('#FFFFFF').text(String(i + 1), x, py + 7, { width: colW, align: 'center' });
      doc.font('Helvetica').fontSize(11).fillColor(tinta).text(t, x + 10, py + 36, { width: colW - 20, align: 'center' });
    });

    doc.font('Helvetica').fontSize(9).fillColor('#8A988C').text('tusrecetasmed.com · Turnos, recetas e historia clínica', 0, H - 34, { width: W, align: 'center' });
    doc.end();
    const pdf = await fin;
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="cartel-turnos-${p.public_slug}.pdf"`, 'Cache-Control': 'no-store' });
    res.end(pdf);
  }

  /** GET /public/booking/:slug/days — días de la semana con atención y fechas bloqueadas (el resto va en gris) */
  @Get(':slug/days')
  async getDays(@Param('slug') slug: string) {
    const p: any = await this.bookingService.getPublicProfile(slug);
    const hoy = new Date();
    const hasta = new Date(hoy.getTime() + (Number(p.max_days_in_advance) || 60) * 86400000);
    return this.schedules.diasConAtencion(p.org_doctor_id, hoy.toISOString().slice(0, 10), hasta.toISOString().slice(0, 10));
  }

  /** GET /public/booking/:slug/slots?date=2026-09-01 */
  @Get(':slug/slots')
  getSlots(@Param('slug') slug: string, @Query('date') date: string) {
    return this.bookingService.getPublicSlots(slug, date);
  }

  /** POST /public/booking/:slug — crear reserva */
  @Post(':slug')
  @StrictThrottle()
  @UseGuards(CaptchaGuard)
  createBooking(@Param('slug') slug: string, @Body() dto: CreateBookingDto) {
    return this.bookingService.createBooking(slug, dto);
  }

  /** GET /public/booking/status/:token — consultar reserva */
  @Get('status/:token')
  getStatus(@Param('token') token: string) {
    return this.bookingService.getBookingByToken(token);
  }

  /** POST /public/booking/status/:token/payment — subir comprobante */
  @Post('status/:token/payment')
  uploadProof(
    @Param('token') token: string,
    @Body() dto: UploadPaymentProofDto,
  ) {
    return this.bookingService.uploadPaymentProof(token, dto.proofUrl, dto.reference);
  }

  /** GET /public/booking/status/:token/calendario.ics — agregar el turno al calendario (iPhone, Outlook, Google) */
  @Get('status/:token/calendario.ics')
  async calendario(@Param('token') token: string, @Res() res: Response) {
    const t = await this.turnoEmail.turnoPorToken(token);
    if (!t) { res.status(404).send('Turno no encontrado'); return; }
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', 'inline; filename="turno.ics"');
    res.send(this.turnoEmail.ics(t));
  }

  /** GET /public/booking/status/:token/turno — página del turno desde el email: "Sí, asisto" / "No, cancelar" */
  @Get('status/:token/turno')
  async paginaTurno(@Param('token') token: string, @Query('accion') accion: string, @Res() res: Response) {
    const t = await this.turnoEmail.turnoPorToken(token);
    res.type('html').send(this.paginaHtml(t, token, null, accion === 'cancelar' ? 'cancelar' : 'confirmar'));
  }

  /** POST /public/booking/status/:token/turno — el paciente confirma o cancela (formulario, no un link: los
   *  antivirus del correo abren los links solos y no deben confirmar ni cancelar nada) */
  @Post('status/:token/turno')
  async accionTurno(@Param('token') token: string, @Body() body: any, @Res() res: Response) {
    const accion = body?.accion === 'cancelar' ? 'cancelar' : 'confirmar';
    let msg = '';
    try {
      if (accion === 'confirmar') { const t = await this.turnoEmail.confirmarPorEmail(token); msg = t ? (t.status === 'cancelled' ? 'Este turno ya estaba cancelado.' : '¡Gracias! Tu turno quedó confirmado. Te esperamos.') : 'No encontramos el turno.'; }
      else { await this.bookingService.cancelBooking(token, 'Cancelado por el paciente desde el email'); msg = 'Listo, cancelamos tu turno. Gracias por avisar.'; }
    } catch (e: any) { msg = e?.message || 'No pudimos procesar el pedido.'; }
    const t = await this.turnoEmail.turnoPorToken(token);
    res.type('html').send(this.paginaHtml(t, token, msg, accion));
  }

  private paginaHtml(t: any, token: string, msg: string | null, foco: 'confirmar' | 'cancelar') {
    const e = (s: string) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
    const cuando = t ? `${new Date(`${t.fecha}T12:00:00Z`).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })} a las ${t.inicio} hs` : '';
    const cancelado = t?.status === 'cancelled';
    const form = (accion: string, txt: string, estilo: string) =>
      `<form method="post" style="margin:0"><input type="hidden" name="accion" value="${accion}"><button style="${estilo}">${txt}</button></form>`;
    const bVerde = 'width:100%;padding:16px;border:0;border-radius:14px;background:#1F6B36;color:#fff;font-size:18px;font-weight:800;cursor:pointer';
    const bRojo = 'width:100%;padding:14px;border:2px solid #E5B4B4;border-radius:14px;background:#fff;color:#A32F2F;font-size:16px;font-weight:700;cursor:pointer';
    return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tu turno</title></head>
<body style="margin:0;background:#F3F7F3;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#16301F">
<div style="max-width:440px;margin:0 auto;padding:28px 20px">
<div style="font-weight:800;color:#2E7D4F;margin-bottom:18px">TusRecetasMed</div>
${!t ? '<h2>No encontramos el turno</h2>' : `
<div style="background:#fff;border-radius:18px;padding:22px;box-shadow:0 8px 30px -18px rgba(0,0,0,.25)">
<div style="font-size:14px;color:#6B7F70;font-weight:700">TU TURNO</div>
<div style="font-size:22px;font-weight:800;margin:6px 0;text-transform:capitalize">${e(cuando)}</div>
<div>Dr/a. ${e(t.medico)}</div><div style="color:#6B7F70">${e([t.consultorio, t.direccion].filter(Boolean).join(' · '))}</div>
${msg ? `<div style="margin-top:16px;padding:14px;border-radius:12px;background:${cancelado ? '#FBE3E3' : '#DFF3E3'};font-weight:700">${e(msg)}</div>` : ''}
${!cancelado && !msg ? `<div style="margin-top:20px;display:grid;gap:10px">
  <div style="font-weight:700">¿Asistís a tu turno?</div>
  ${form('confirmar', '✓ Sí, asisto', bVerde + (foco === 'confirmar' ? ';box-shadow:0 0 0 4px #BFE8CB' : ''))}
  ${form('cancelar', 'No, cancelar el turno', bRojo + (foco === 'cancelar' ? ';box-shadow:0 0 0 4px #F5D0D0' : ''))}</div>` : ''}
${!cancelado && t.incompleto && t.slug ? `<div style="margin-top:18px;padding:16px;border-radius:14px;background:#FFF7E0">
  <div style="font-weight:800">📝 Completá tus datos antes de la consulta</div>
  <div style="font-size:14px;margin:4px 0 10px">DNI, fecha de nacimiento y obra social: así el día del turno no esperás en recepción.</div>
  <a href="/registro/${e(t.slug)}" style="display:block;text-align:center;padding:13px;border-radius:12px;background:#B07A00;color:#fff;font-weight:800;text-decoration:none">Completar mis datos</a></div>` : ''}
${!cancelado ? `<div style="margin-top:18px;display:flex;gap:8px;flex-wrap:wrap">
  <a href="${this.turnoEmail.googleLink(t)}" style="flex:1;text-align:center;padding:12px;border-radius:12px;background:#E8F0FE;color:#1A56C4;font-weight:700;text-decoration:none">📅 Google Calendar</a>
  <a href="/api/v1/public/booking/status/${e(token)}/calendario.ics" style="flex:1;text-align:center;padding:12px;border-radius:12px;background:#F1F1F1;color:#111;font-weight:700;text-decoration:none">🍎 iPhone</a></div>` : ''}
</div>`}</div></body></html>`;
  }

  /** POST /public/booking/status/:token/cancel */
  @Post('status/:token/cancel')
  cancel(@Param('token') token: string, @Body() dto: CancelBookingDto) {
    return this.bookingService.cancelBooking(token, dto?.reason);
  }

  /** POST /public/booking/:slug/register-patient — auto-registro en cartilla */
  @Post(':slug/register-patient')
  @UseGuards(CaptchaGuard)
  registerPatient(@Param('slug') slug: string, @Body() dto: PublicRegisterPatientDto) {
    return this.bookingService.registerPatientPublic(slug, dto);
  }
}

// ═══════════════════════════════════════════════════════════
// PRIVADO — médico autenticado
// ═══════════════════════════════════════════════════════════

@Controller('api/v1/booking')
export class BookingController {
  constructor(private bookingService: BookingService) {}

  /** GET /booking/tema — colores y logo del consultorio para el portal (médicos y secretaría) */
  @Get('tema')
  tema(@OrgId() orgId: string, @DoctorId() userId: string) {
    return this.bookingService.temaConsultorio(orgId, userId);
  }

  /** GET /booking/settings — configuración de reservas */
  @Get('settings')
  getSettings(
    @OrgId() orgId: string,
    @DoctorId() doctorId: string,
  ) {
    return this.bookingService.getSettings(orgId, doctorId);
  }

  /** PUT /booking/settings — actualizar configuración */
  @Put('settings')
  updateSettings(
    @OrgId() orgId: string,
    @DoctorId() doctorId: string,
    @Body() dto: BookingSettingsDto,
  ) {
    return this.bookingService.updateSettings(orgId, doctorId, dto);
  }

  /** GET /booking/requests — solicitudes pendientes */
  @Get('requests')
  getPending(
    @OrgId() orgId: string,
    @DoctorId() doctorId: string,
  ) {
    return this.bookingService.getPendingRequests(orgId, doctorId);
  }

  /** POST /booking/requests/:id/approve */
  @Post('requests/:id/approve')
  approve(
    @OrgId() orgId: string,
    @DoctorId() doctorId: string,
    @Param('id') id: string,
  ) {
    return this.bookingService.approveRequest(orgId, doctorId, id);
  }

  /** POST /booking/requests/:id/reject */
  @Post('requests/:id/reject')
  reject(
    @OrgId() orgId: string,
    @DoctorId() doctorId: string,
    @Param('id') id: string,
    @Body() dto: CancelBookingDto,
  ) {
    return this.bookingService.rejectRequest(orgId, doctorId, id, dto?.reason);
  }

  /** PATCH /booking/requests/:id/confirm-payment */
  @Patch('requests/:id/confirm-payment')
  confirmPayment(
    @OrgId() orgId: string,
    @DoctorId() doctorId: string,
    @Param('id') id: string,
  ) {
    return this.bookingService.confirmPayment(orgId, doctorId, id);
  }

  /** POST /booking/appointments/:id/no-show */
  @Post('appointments/:id/no-show')
  noShow(
    @OrgId() orgId: string,
    @DoctorId() doctorId: string,
    @Param('id') id: string,
  ) {
    return this.bookingService.registerNoShow(orgId, doctorId, id);
  }
}
