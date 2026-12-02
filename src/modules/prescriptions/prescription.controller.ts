import { PublicThrottle, StrictThrottle } from '../../common/decorators/throttle.decorator';
import { Controller, Get, Post, Patch, Body, Param, Query, Res, Req, Headers, Header, BadRequestException, HttpCode } from '@nestjs/common';
import { Request } from 'express';
import { ipDe } from '../auth/segundo-factor.controller';
import { RegistroActividadService } from '../../common/registro-actividad.service';
import { EmailService } from '../email/email.service';
import { FhirService } from './fhir.service';
import { Public } from '../../common/guards/auth.guard';
import { PrescriptionService, CreatePrescriptionDto } from './prescription.service';
import { PrescriptionPdfService } from './prescription-pdf.service';
import { OrgId, DoctorId } from '../../common/decorators/current-user.decorator';
import { Response } from 'express';

@Controller('api/v1/prescriptions')
export class PrescriptionController {
  constructor(
    private rxService: PrescriptionService,
    private pdfService: PrescriptionPdfService,
    private emailService: EmailService,
    private fhir: FhirService,
    private registro: RegistroActividadService,
  ) {}

  /** GET /prescriptions/verify-cuir/:cuir — verificación pública por CUIR (24/7) */
  @Public()
  @PublicThrottle()
  @Get('verify-cuir/:cuir')
  verificarCuir(@Param('cuir') cuir: string, @Req() req: Request) {
    return this.rxService.verificarPorCuir(cuir, ipDe(req));
  }

  /** GET /prescriptions/:id/actividad — registro inalterable de la receta (emisión, consultas, verificaciones, dispensas) */
  @Get(':id/actividad')
  async actividad(@OrgId() orgId: string, @Param('id') id: string) {
    await this.rxService.findById(orgId, id);
    return this.registro.deRecurso('receta', id);
  }

  /** GET /prescriptions/frequent — medicamentos que más receta el médico */
  @Get('frequent')
  frecuentes(@DoctorId() doctorId: string) {
    return this.rxService.frecuentes(doctorId);
  }

  /** GET /prescriptions/metrics — tiempo promedio por receta */
  @Get('metrics')
  metricas(@DoctorId() doctorId: string) {
    return this.rxService.metricas(doctorId);
  }

  /** GET /prescriptions/patient/:patientId/recent — últimas recetas con medicamentos (para repetir) */
  @Get('patient/:patientId/recent')
  recientes(@OrgId() orgId: string, @Param('patientId') patientId: string) {
    return this.rxService.ultimasDelPaciente(orgId, patientId);
  }

  /** GET /prescriptions/:id/fhir — receta en HL7 FHIR R4 */
  @Get(':id/fhir')
  async fhirBundle(@OrgId() orgId: string, @DoctorId() doctorId: string, @Param('id') id: string, @Req() req: Request) {
    await this.rxService.findById(orgId, id);
    this.rxService.consultada(id, { tipo: 'doctor', id: doctorId, ip: ipDe(req) }, 'receta_exportada_fhir');
    return this.fhir.bundle(id);
  }

  /** POST /prescriptions/:id/email { email? } — manda el PDF de la receta (por defecto al email del paciente) */
  @Post(':id/email')
  async email(@OrgId() orgId: string, @DoctorId() doctorId: string, @Param('id') id: string, @Req() req: Request, @Body('email') email?: string) {
    const rx = await this.rxService.findById(orgId, id);
    this.rxService.consultada(id, { tipo: 'doctor', id: doctorId, ip: ipDe(req) }, 'receta_enviada_email');
    const to = (email || rx.patient_email || '').trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) throw new BadRequestException('Indicá un email válido');
    const buffer = (await this.rxService.signedPdf(id)) || await this.pdfService.generatePdf(orgId, id);
    const base = process.env.BASE_URL || 'https://tusrecetasmed.com';
    const sent = await this.emailService.sendWithAttachment({
      to,
      subject: `Receta — Dr/a. ${rx.doctor_name}`,
      html: this.emailService.wrapTemplate(`
        <h2 style="color:#1B2A20;margin-bottom:12px;">Tu receta electrónica</h2>
        <p>Hola ${rx.patient_name}, te enviamos la receta indicada por Dr/a. ${rx.doctor_name}.</p>
        <p>Podés presentarla en la farmacia desde el celular o impresa. Código de verificación: <b>${rx.verification_code}</b></p>
        <p><a href="${base}/verificar-receta?code=${rx.verification_code}">Verificar la receta</a></p>
      `),
      attachments: [{ filename: `receta-${rx.verification_code}.pdf`, content: buffer, contentType: 'application/pdf' }],
    });
    return { sent, to };
  }

  @Get()
  findAll(
    @OrgId() orgId: string,
    @DoctorId() doctorId: string,
    @Query('patient_id') patientId?: string,
    @Query('status') status?: string,
    @Query('updated_since') updatedSince?: string,
  ) {
    return this.rxService.findAll(orgId, doctorId, { patientId, status, updatedSince });
  }

  @Public()
  @PublicThrottle()
  @Get('verify/:code')
  verify(@Param('code') code: string, @Req() req: Request) {
    return this.rxService.verify(code, false, undefined, { ip: ipDe(req) });
  }

  /** Con el DNI del paciente (por POST: no queda en URLs ni logs) se ven diagnóstico y nombre completo */
  @Public()
  @StrictThrottle()
  @Post('verify/:code')
  @HttpCode(200)
  verifyConDni(@Param('code') code: string, @Req() req: Request, @Body('dni') dni?: string) {
    return this.rxService.verify(code, false, String(dni || ''), { ip: ipDe(req) });
  }

  /** Links viejos al PDF: llevan a la página de verificación, donde se pide el DNI */
  @Public()
  @Get('verify/:code/pdf')
  verifyPdfLink(@Param('code') code: string, @Res() res: Response) {
    return res.redirect(302, `/verificar-receta?code=${encodeURIComponent(code)}`);
  }

  /** PDF completo (tiene DNI, nacimiento y obra social): solo con el DNI del paciente */
  @Public()
  @StrictThrottle()
  @Post('verify/:code/pdf')
  async verifyAndDownloadPdf(@Param('code') code: string, @Body('dni') dni: string, @Req() req: Request, @Res() res: Response) {
    try {
      const rx = await this.rxService.verify(code, true, String(dni || ''));
      if (!rx.dni_ok) return res.status(403).json({ message: 'El DNI no coincide con el de la receta' });
      this.rxService.consultada(rx.id, { tipo: 'publico', ip: ipDe(req) }, 'receta_descargada');
      const buffer = (await this.rxService.signedPdf(rx.id)) || await this.pdfService.generatePdf(rx.organization_id, rx.id);
      res.set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="receta-${code}.pdf"`,
        'Content-Length': buffer.length,
        'Cache-Control': 'no-store',
      });
      res.end(buffer);
    } catch (e) {
      res.status(e?.status || 500).json({ message: e.message || 'Error generando PDF' });
    }
  }

  @Get(':id/pdf')
  async downloadPdf(
    @OrgId() orgId: string,
    @DoctorId() doctorId: string,
    @Param('id') id: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    try {
      await this.rxService.findById(orgId, id);
      this.rxService.consultada(id, { tipo: 'doctor', id: doctorId, ip: ipDe(req) }, 'receta_descargada');
      const buffer = (await this.rxService.signedPdf(id)) || await this.pdfService.generatePdf(orgId, id);
      res.set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="receta-${id.slice(0, 8)}.pdf"`,
        'Content-Length': buffer.length,
      });
      res.end(buffer);
    } catch (e) {
      console.error(`PDF error: ${e.message}`, e.stack);
      res.status(500).json({ message: 'Error generando el PDF' });
    }
  }

  @Get(':id')
  async findById(@OrgId() orgId: string, @DoctorId() doctorId: string, @Param('id') id: string, @Req() req: Request) {
    const r = await this.rxService.findById(orgId, id);
    this.rxService.consultada(id, { tipo: 'doctor', id: doctorId, ip: ipDe(req) });
    return r;
  }

  @Post()
  create(
    @OrgId() orgId: string,
    @DoctorId() doctorId: string,
    @Body() dto: CreatePrescriptionDto,
    @Req() req: Request,
    @Headers('x-segundo-factor') sesion2fa?: string,
  ) {
    return this.rxService.create(orgId, doctorId, dto, { sesion2fa, ip: ipDe(req) });
  }

  @Patch(':id/cancel')
  cancel(@OrgId() orgId: string, @DoctorId() doctorId: string, @Param('id') id: string, @Req() req: Request, @Body('motivo') motivo?: string) {
    return this.rxService.cancel(orgId, id, { doctorId, ip: ipDe(req), motivo: motivo ? String(motivo).slice(0, 300) : undefined });
  }
}
