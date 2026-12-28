import { Controller, Get, Post, Delete, Body, Param, Query } from '@nestjs/common';
import { ChatbotService } from './chatbot.service';
import { Public } from '../../common/guards/auth.guard';
import { PublicThrottle } from '../../common/decorators/throttle.decorator';
import { OrgId, DoctorId } from '../../common/decorators/current-user.decorator';
import { ChatbotAskDto, UpsertChatbotConfigDto, AddFaqDto } from '../../common/dto/chatbot.dto';

// ═══ Público (widget en la web) ═══

@Public()
@PublicThrottle()
@Controller('api/v1/public/chatbot')
export class PublicChatbotController {
  constructor(private service: ChatbotService) {}

  @Get(':slug')
  getConfig(@Param('slug') slug: string) {
    return this.service.getConfig(slug);
  }

  @Post(':slug/ask')
  ask(@Param('slug') slug: string, @Body() dto: ChatbotAskDto) {
    return this.service.ask(slug, dto.message);
  }
}

// ═══ Privado (doctor configura su chatbot) ═══

@Controller('api/v1/chatbot')
export class ChatbotConfigController {
  constructor(private service: ChatbotService) {}

  @Post('config')
  async upsertConfig(
    @OrgId() orgId: string,
    @DoctorId() doctorId: string,
    @Body() dto: UpsertChatbotConfigDto,
  ) {
    const { DatabaseService } = require('../../database/database.service');
    // Get org_doctor_id
    const db = this.service['db'];
    const od = await db.queryOne(
      'SELECT id FROM organization_doctors WHERE organization_id = $1 AND doctor_id = $2',
      [orgId, doctorId],
    );
    if (!od) throw new Error('Doctor no encontrado en esta organización');
    return this.service.upsertConfig(od.id, dto);
  }

  @Post('faqs')
  async addFaq(@OrgId() orgId: string, @DoctorId() doctorId: string, @Body() dto: AddFaqDto) {
    await this.service.exigirPropia(orgId, doctorId, dto.configId);
    return this.service.addFaq(dto.configId, dto);
  }

  @Delete('faqs/:id')
  removeFaq(@OrgId() orgId: string, @DoctorId() doctorId: string, @Param('id') id: string) {
    return this.service.removeFaq(orgId, doctorId, id);
  }

  @Get('faqs/:configId')
  async listFaqs(@OrgId() orgId: string, @DoctorId() doctorId: string, @Param('configId') id: string) {
    await this.service.exigirPropia(orgId, doctorId, id);
    return this.service.listFaqs(id);
  }
}
