import { Controller, Get, Post, Patch, Body, Param, Query } from '@nestjs/common';
import { ChatService, SendMessageDto } from './chat.service';
import { OrgId, DoctorId } from '../../common/decorators/current-user.decorator';

@Controller('api/v1')
export class ChatController {
  constructor(private chatService: ChatService) {}

  @Get('conversations')
  getConversations(
    @OrgId() orgId: string,
    @DoctorId() doctorId: string,
  ) {
    return this.chatService.getConversations(orgId, doctorId);
  }

  @Get('conversations/:id/messages')
  getMessages(
    @OrgId() orgId: string,
    @DoctorId() doctorId: string,
    @Param('id') conversationId: string,
    @Query('since') since?: string,
    @Query('limit') limit?: string,
  ) {
    return this.chatService.getMessages(orgId, doctorId, conversationId, {
      since, limit: limit ? parseInt(limit) : 50,
    });
  }

  @Post('messages')
  sendMessage(
    @OrgId() orgId: string,
    @DoctorId() doctorId: string,
    @Body() dto: SendMessageDto,
  ) {
    return this.chatService.sendMessage(orgId, doctorId, dto);
  }

  @Patch('conversations/:id/read')
  markAsRead(
    @OrgId() orgId: string,
    @DoctorId() doctorId: string,
    @Param('id') conversationId: string,
  ) {
    return this.chatService.markAsRead(orgId, doctorId, conversationId);
  }

  @Get('messages')
  getNewMessages(
    @OrgId() orgId: string,
    @DoctorId() doctorId: string,
    @Query('since') since: string,
  ) {
    return this.chatService.getNewMessages(orgId, doctorId, since);
  }
}
