import { Controller, Get, Post, Delete, Body, Param, Query } from '@nestjs/common';
import { WaitlistService, AddToWaitlistDto } from './waitlist.service';
import { OrgId, DoctorId, CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthUser, Public } from '../../common/guards/auth.guard';
import { AppointmentService } from '../appointments/appointment.service';
import { PublicWaitlistDto, BookWaitlistDto } from '../../common/dto/waitlist.dto';

// ═══════════════════════════════════════════════════════════
// PRIVADO — médico autenticado
// ═══════════════════════════════════════════════════════════

@Controller('api/v1/waitlist')
export class WaitlistController {
  constructor(private service: WaitlistService, private appts: AppointmentService) {}

  /** Médico: su lista. Secretaria: la de los médicos que maneja (o el elegido) */
  private async agendas(orgId: string, user: AuthUser, doctorId?: string) {
    if (user.userType === 'staff') return this.appts.visibleOrgDoctorIds(orgId, user, doctorId);
    return this.appts.visibleOrgDoctorIds(orgId, { doctorId: user.doctorId, userType: 'doctor', orgRole: user.orgRole }, user.doctorId);
  }

  /** POST /waitlist — agregar paciente */
  @Post()
  add(
    @OrgId() orgId: string,
    @DoctorId() doctorId: string,
    @Body() dto: AddToWaitlistDto,
  ) {
    return this.service.add(orgId, doctorId, dto);
  }

  /** GET /waitlist — listar (filtrar por ?date= y ?status=) */
  @Get()
  async list(
    @OrgId() orgId: string,
    @CurrentUser() user: AuthUser,
    @Query('date') date?: string,
    @Query('status') status?: string,
    @Query('doctor_id') medico?: string,
  ) {
    return this.service.list(orgId, await this.agendas(orgId, user, medico), { date, status });
  }

  /** GET /waitlist/stats */
  @Get('stats')
  async stats(@OrgId() orgId: string, @CurrentUser() user: AuthUser, @Query('doctor_id') medico?: string) {
    return this.service.stats(orgId, await this.agendas(orgId, user, medico));
  }

  /** DELETE /waitlist/:id */
  @Delete(':id')
  cancel(@OrgId() orgId: string, @Param('id') id: string) {
    return this.service.cancel(orgId, id);
  }

  /** POST /waitlist/:id/book — convertir en turno */
  @Post(':id/book')
  async book(
    @OrgId() orgId: string,
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: BookWaitlistDto,
  ) {
    const doctorId = user.userType === 'staff' ? await this.service.medicoDe(orgId, id) : user.doctorId;
    return this.service.bookFromWaitlist(orgId, doctorId, id, dto.startTime, dto.endTime);
  }
}

// ═══════════════════════════════════════════════════════════
// PÚBLICO — paciente pide ser avisado (desde página de booking)
// ═══════════════════════════════════════════════════════════

@Public()
@Controller('api/v1/public/waitlist')
export class PublicWaitlistController {
  constructor(private service: WaitlistService) {}

  /** POST /public/waitlist/:slug — avisame si se libera un turno */
  @Post(':slug')
  addPublic(
    @Param('slug') slug: string,
    @Body() dto: PublicWaitlistDto,
  ) {
    return this.service.addPublic(slug, dto);
  }
}
