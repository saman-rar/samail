import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Mailbox as ContractMailbox } from '@samail/contracts';
import type { Mailbox } from '@prisma/client';

import type { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { generatePassword } from '../common/password-generator';
import { EncryptionService } from '../common/security/encryption.service';
import { ProjectsService } from '../projects/projects.service';
import { PrismaService } from '../prisma/prisma.service';
import { StalwartClient } from '../stalwart/stalwart.client';
import type { StalwartAliasInput } from '../stalwart/stalwart.client';
import { stalwartException } from '../stalwart/stalwart-error.mapper';
import type { CreateMailboxDto, ResetMailboxPasswordDto, UpdateMailboxDto } from './mailboxes.dto';

const RESERVED_LOCAL_PARTS = new Set(['noreply', 'postmaster', 'abuse', 'hostmaster']);

@Injectable()
export class MailboxesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly stalwart: StalwartClient,
    private readonly encryption: EncryptionService,
  ) {}

  async list(actor: AuthenticatedUser, projectId: string): Promise<ContractMailbox[]> {
    await this.projects.assertRole(actor, projectId, ['OWNER', 'ADMIN', 'MEMBER']);

    const mailboxes = await this.prisma.mailbox.findMany({
      where: { projectId },
      orderBy: { createdAt: 'asc' },
    });

    return mailboxes.map(toContract);
  }

  async get(actor: AuthenticatedUser, mailboxId: string): Promise<ContractMailbox> {
    const mailbox = await this.requireMailbox(mailboxId);
    await this.projects.assertRole(actor, mailbox.projectId, ['OWNER', 'ADMIN', 'MEMBER']);
    return toContract(mailbox);
  }

  async create(actor: AuthenticatedUser, input: CreateMailboxDto): Promise<ContractMailbox> {
    await this.projects.assertRole(actor, input.projectId, ['OWNER', 'ADMIN']);

    if (RESERVED_LOCAL_PARTS.has(input.localPart)) {
      throw new ConflictException(`"${input.localPart}" is reserved for system use`);
    }

    const domain = await this.prisma.domain.findFirst({
      where: { id: input.domainId, projectId: input.projectId },
    });
    if (!domain) {
      throw new NotFoundException('Domain not found in this project');
    }
    if (!domain.stalwartDomainId) {
      throw new BadGatewayException('Domain is not provisioned in the mail server');
    }

    const email = `${input.localPart}@${domain.name}`;
    const existing = await this.prisma.mailbox.findUnique({ where: { email } });
    if (existing) {
      throw new ConflictException('A mailbox with that address already exists');
    }

    const aliasInputs = this.toAliasInputs(
      input.aliases,
      domain.stalwartDomainId,
      domain.name,
      email,
    );

    let accountId: string;
    let accountEmail = email;
    try {
      const account = await this.stalwart.createAccount({
        name: input.localPart,
        domainId: domain.stalwartDomainId,
        password: input.password,
        description: input.displayName,
        quotaBytes: input.quotaMb * 1024 * 1024,
        aliases: aliasInputs,
      });
      accountId = account.id;
      accountEmail = account.emailAddress;
    } catch (error) {
      throw stalwartException(error, 'Could not create the mailbox in Stalwart');
    }

    const mailbox = await this.prisma.mailbox.create({
      data: {
        projectId: input.projectId,
        domainId: input.domainId,
        localPart: input.localPart,
        email: accountEmail,
        displayName: input.displayName ?? null,
        aliases: (input.aliases ?? []).map((alias) => alias.toLowerCase()),
        stalwartAccountId: accountId,
        passwordEnc: this.encryption.encrypt(input.password),
        quotaMb: input.quotaMb,
      },
    });

    return toContract(mailbox);
  }

  async update(
    actor: AuthenticatedUser,
    mailboxId: string,
    input: UpdateMailboxDto,
  ): Promise<ContractMailbox> {
    const mailbox = await this.requireMailbox(mailboxId);
    await this.projects.assertRole(actor, mailbox.projectId, ['OWNER', 'ADMIN']);

    if (input.aliases !== undefined && mailbox.stalwartAccountId) {
      const domain = await this.prisma.domain.findUnique({ where: { id: mailbox.domainId } });
      if (!domain?.stalwartDomainId) {
        throw new BadGatewayException('Domain is not provisioned in the mail server');
      }

      const aliasInputs = this.toAliasInputs(
        input.aliases,
        domain.stalwartDomainId,
        domain.name,
        mailbox.email,
      );

      try {
        await this.stalwart.updateAccountAliases(mailbox.stalwartAccountId, aliasInputs);
      } catch (error) {
        throw stalwartException(error, 'Could not update the aliases in Stalwart');
      }
    }

    if (mailbox.stalwartAccountId) {
      const patch: { description?: string | null; quotaBytes?: number; password?: string } = {};

      if (input.displayName !== undefined) patch.description = input.displayName;
      if (input.quotaMb !== undefined) patch.quotaBytes = input.quotaMb * 1024 * 1024;

      if (input.isActive !== undefined && input.isActive !== mailbox.isActive) {
        // Stalwart accounts have no enable flag: disabling rotates the password to
        // an unknown value and re-enabling restores the stored one.
        patch.password = input.isActive
          ? this.encryption.decrypt(mailbox.passwordEnc)
          : generatePassword(28);
      }

      try {
        await this.stalwart.updateAccount(mailbox.stalwartAccountId, patch);
      } catch (error) {
        throw stalwartException(error, 'Could not update the mailbox in Stalwart');
      }
    }

    const updated = await this.prisma.mailbox.update({
      where: { id: mailboxId },
      data: {
        ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
        ...(input.quotaMb !== undefined ? { quotaMb: input.quotaMb } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.aliases !== undefined ? { aliases: input.aliases } : {}),
      },
    });

    return toContract(updated);
  }

  async resetPassword(
    actor: AuthenticatedUser,
    mailboxId: string,
    input: ResetMailboxPasswordDto,
  ): Promise<{ ok: true }> {
    const mailbox = await this.requireMailbox(mailboxId);
    await this.projects.assertRole(actor, mailbox.projectId, ['OWNER', 'ADMIN']);

    if (!mailbox.stalwartAccountId) {
      throw new BadGatewayException('Mailbox is not provisioned in the mail server');
    }

    try {
      await this.stalwart.updateAccount(mailbox.stalwartAccountId, { password: input.password });
    } catch (error) {
      throw stalwartException(error, 'Could not reset the mailbox password');
    }

    await this.prisma.mailbox.update({
      where: { id: mailboxId },
      data: {
        passwordEnc: this.encryption.encrypt(input.password),
        // Re-enabling a disabled mailbox relies on the stored password.
        isActive: true,
      },
    });

    return { ok: true };
  }

  async remove(actor: AuthenticatedUser, mailboxId: string): Promise<{ ok: true }> {
    const mailbox = await this.requireMailbox(mailboxId);
    await this.projects.assertRole(actor, mailbox.projectId, ['OWNER', 'ADMIN']);

    if (mailbox.stalwartAccountId) {
      try {
        await this.stalwart.deleteAccount(mailbox.stalwartAccountId);
      } catch (error) {
        throw stalwartException(error, 'Could not delete the mailbox from Stalwart');
      }
    }

    await this.prisma.mailbox.delete({ where: { id: mailboxId } });
    return { ok: true };
  }

  private async requireMailbox(mailboxId: string): Promise<Mailbox> {
    const mailbox = await this.prisma.mailbox.findUnique({ where: { id: mailboxId } });
    if (!mailbox) {
      throw new NotFoundException('Mailbox not found');
    }
    return mailbox;
  }

  /**
   * Aliases must live on the mailbox's own domain, and Stalwart wants the local
   * part plus the domain id (it stores them as `EmailAlias` list entries).
   */
  private toAliasInputs(
    aliases: string[] | undefined,
    stalwartDomainId: string,
    domainName: string,
    mailboxEmail: string,
  ): StalwartAliasInput[] {
    if (!aliases || aliases.length === 0) return [];

    const result: StalwartAliasInput[] = [];
    const seen = new Set<string>();

    for (const raw of aliases) {
      const address = raw.trim().toLowerCase();
      const [localPart, aliasDomain] = address.split('@');

      if (!localPart || aliasDomain !== domainName) {
        throw new BadRequestException(`Alias ${raw} must be an address on ${domainName}`);
      }
      if (address === mailboxEmail.toLowerCase()) {
        throw new BadRequestException('An alias cannot be the mailbox address itself');
      }
      if (seen.has(address)) continue;

      seen.add(address);
      result.push({ name: localPart, domainId: stalwartDomainId });
    }

    return result;
  }
}

function toContract(mailbox: Mailbox): ContractMailbox {
  return {
    id: mailbox.id,
    projectId: mailbox.projectId,
    domainId: mailbox.domainId,
    email: mailbox.email,
    localPart: mailbox.localPart,
    displayName: mailbox.displayName,
    aliases: mailbox.aliases,
    quotaMb: mailbox.quotaMb,
    isActive: mailbox.isActive,
    createdAt: mailbox.createdAt.toISOString(),
    updatedAt: mailbox.updatedAt.toISOString(),
  };
}
