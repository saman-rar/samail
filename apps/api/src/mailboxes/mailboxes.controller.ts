import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Mailbox } from '@mailstack/contracts';

import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { CreateMailboxDto, ResetMailboxPasswordDto, UpdateMailboxDto } from './mailboxes.dto';
import { MailboxesService } from './mailboxes.service';

@ApiTags('mailboxes')
@Controller('mailboxes')
export class MailboxesController {
  constructor(private readonly mailboxes: MailboxesService) {}

  @Get()
  @ApiOperation({ summary: 'Mailboxes of a project' })
  list(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('projectId') projectId: string,
  ): Promise<Mailbox[]> {
    return this.mailboxes.list(actor, projectId);
  }

  @Post()
  @ApiOperation({ summary: 'Create a real IMAP/SMTP account in Stalwart' })
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() body: CreateMailboxDto,
  ): Promise<Mailbox> {
    return this.mailboxes.create(actor, body);
  }

  @Get(':id')
  get(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string): Promise<Mailbox> {
    return this.mailboxes.get(actor, id);
  }

  @Patch(':id')
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: UpdateMailboxDto,
  ): Promise<Mailbox> {
    return this.mailboxes.update(actor, id, body);
  }

  @Post(':id/password')
  @ApiOperation({ summary: 'Reset a mailbox password' })
  resetPassword(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: ResetMailboxPasswordDto,
  ): Promise<{ ok: true }> {
    return this.mailboxes.resetPassword(actor, id, body);
  }

  @Delete(':id')
  remove(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string): Promise<{ ok: true }> {
    return this.mailboxes.remove(actor, id);
  }
}
