import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type {
  EmailDetail,
  EmailList,
  Folder,
  SendEmailResponse,
  UploadBlobResponse,
} from '@samail/contracts';
import type { FastifyReply } from 'fastify';

import { Public } from '../common/decorators/public.decorator';
import { MailAuthGuard, CurrentPrincipal } from './mail-principal';
import type { MailPrincipal } from './mail-principal';
import {
  AttachmentUploadQueryDto,
  BlobQueryDto,
  EmailQueryDto,
  MailboxIdQueryDto,
  SendEmailDto,
  UpdateEmailDto,
} from './webmail.dto';
import { WebmailService } from './webmail.service';

@ApiTags('webmail')
@Public()
@UseGuards(MailAuthGuard)
@Controller('mail')
export class WebmailController {
  constructor(private readonly webmail: WebmailService) {}

  @Post('submit')
  @ApiOperation({ summary: 'Send a message from the mailbox (draft + submission)' })
  send(
    @CurrentPrincipal() principal: MailPrincipal,
    @Body() body: SendEmailDto,
  ): Promise<SendEmailResponse> {
    return this.webmail.sendEmail(principal, body);
  }

  @Get('folders')
  @ApiOperation({ summary: 'Folders of a mailbox, with unread counters' })
  folders(
    @CurrentPrincipal() principal: MailPrincipal,
    @Query() query: MailboxIdQueryDto,
  ): Promise<Folder[]> {
    return this.webmail.listFolders(principal, query.mailboxId);
  }

  @Get('emails')
  @ApiOperation({ summary: 'Paginated, thread-collapsible message list with search' })
  emails(
    @CurrentPrincipal() principal: MailPrincipal,
    @Query() query: EmailQueryDto,
  ): Promise<EmailList> {
    return this.webmail.listEmails(principal, query.mailboxId, {
      folderId: query.folderId,
      text: query.text,
      page: query.page,
      limit: query.limit,
      collapseThreads: query.collapseThreads,
    });
  }

  @Get('emails/:id')
  @ApiOperation({ summary: 'Full message with decoded bodies and attachment metadata' })
  email(
    @CurrentPrincipal() principal: MailPrincipal,
    @Param('id') id: string,
    @Query() query: MailboxIdQueryDto,
  ): Promise<EmailDetail> {
    return this.webmail.getEmail(principal, query.mailboxId, id);
  }

  @Patch('emails/:id')
  @ApiOperation({ summary: 'Set flags or move a message to another folder' })
  update(
    @CurrentPrincipal() principal: MailPrincipal,
    @Param('id') id: string,
    @Query() query: MailboxIdQueryDto,
    @Body() body: UpdateEmailDto,
  ): Promise<{ ok: true }> {
    return this.webmail.updateEmail(principal, query.mailboxId, id, body);
  }

  @Delete('emails/:id')
  @ApiOperation({ summary: 'Permanently delete a message' })
  destroy(
    @CurrentPrincipal() principal: MailPrincipal,
    @Param('id') id: string,
    @Query() query: MailboxIdQueryDto,
  ): Promise<{ ok: true }> {
    return this.webmail.destroyEmail(principal, query.mailboxId, id);
  }

  @Post('attachments')
  @ApiOperation({ summary: 'Upload attachment bytes, returning a blob reference' })
  async upload(
    @CurrentPrincipal() principal: MailPrincipal,
    @Query() query: AttachmentUploadQueryDto,
    @Body() body: Buffer,
  ): Promise<UploadBlobResponse> {
    return this.webmail.uploadAttachment(
      principal,
      query.mailboxId,
      query.name,
      query.type,
      Buffer.isBuffer(body) ? body : Buffer.from(String(body)),
    );
  }

  @Get('blobs/:blobId')
  @ApiOperation({ summary: 'Stream an attachment from the mail server' })
  async blob(
    @CurrentPrincipal() principal: MailPrincipal,
    @Param('blobId') blobId: string,
    @Query() query: BlobQueryDto,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const blob = await this.webmail.downloadBlob(
      principal,
      query.mailboxId,
      blobId,
      query.name ?? 'attachment',
      query.type ?? 'application/octet-stream',
    );

    await reply
      .header('content-type', blob.type)
      .header('content-disposition', `attachment; filename="${blob.name.replace(/["\\]/g, '_')}"`)
      .header('cache-control', 'private, max-age=0')
      .send(blob.body);
  }
}
