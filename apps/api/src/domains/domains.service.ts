import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type {
  DnsRecord as ContractDnsRecord,
  DnsRecordStatus,
  Domain as ContractDomain,
  DomainStatus,
  VerifyDomainResponse,
} from '@mailstack/contracts';
import type { DnsRecordCheck, Domain } from '@prisma/client';

import type { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { generatePassword } from '../common/password-generator';
import { EncryptionService } from '../common/security/encryption.service';
import { APP_CONFIG } from '../config/config.constants';
import type { AppConfig } from '../config/env';
import { ProjectsService } from '../projects/projects.service';
import { PrismaService } from '../prisma/prisma.service';
import { StalwartClient } from '../stalwart/stalwart.client';
import { stalwartException } from '../stalwart/stalwart-error.mapper';
import { DnsResolver } from './dns.resolver';
import type { CreateDomainDto } from './domains.dto';
import {
  dkimPublicKeyOf,
  dkimSelectorOf,
  mxHostOf,
  parseZoneFile,
  type ParsedDnsRecord,
} from './zone-file.parser';

type DomainWithRecords = Domain & {
  records: DnsRecordCheck[];
  _count?: { mailboxes: number };
};

const CORE_RECORD_TYPES = ['MX', 'SPF', 'DKIM', 'DMARC'] as const;
const SERVICE_ACCOUNT_LOCAL_PART = 'noreply';
const DEFAULT_MAILBOX_QUOTA_BYTES = 1024 * 1024 * 1024;

@Injectable()
export class DomainsService {
  private readonly logger = new Logger(DomainsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly stalwart: StalwartClient,
    private readonly dns: DnsResolver,
    private readonly encryption: EncryptionService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async list(actor: AuthenticatedUser, projectId: string): Promise<ContractDomain[]> {
    await this.projects.assertRole(actor, projectId, ['OWNER', 'ADMIN', 'MEMBER']);

    const domains = await this.prisma.domain.findMany({
      where: { projectId },
      orderBy: { createdAt: 'asc' },
      include: { records: true, _count: { select: { mailboxes: true } } },
    });

    return domains.map((domain) => toContract(domain));
  }

  async get(actor: AuthenticatedUser, domainId: string): Promise<ContractDomain> {
    const domain = await this.requireDomain(domainId);
    await this.projects.assertRole(actor, domain.projectId, ['OWNER', 'ADMIN', 'MEMBER']);
    return toContract(domain);
  }

  async create(actor: AuthenticatedUser, input: CreateDomainDto): Promise<ContractDomain> {
    await this.projects.assertRole(actor, input.projectId, ['OWNER', 'ADMIN']);

    const name = normalizeDomain(input.name);
    const existing = await this.prisma.domain.findUnique({ where: { name } });
    if (existing) {
      throw new ConflictException('That domain is already registered');
    }

    let stalwartDomainId: string;
    try {
      stalwartDomainId = await this.stalwart.createDomain(name);
    } catch (error) {
      throw stalwartException(error, 'Could not create the domain in Stalwart');
    }

    try {
      const zoneFile = await this.readZoneFileWithDkim(stalwartDomainId);
      const records = parseZoneFile(zoneFile, name);

      const servicePassword = generatePassword(28);
      const serviceAccount = await this.ensureServiceAccount(
        stalwartDomainId,
        servicePassword,
        name,
      );

      const dkim = records.find((record) => record.type === 'DKIM');

      const created = await this.prisma.domain.create({
        data: {
          projectId: input.projectId,
          name,
          stalwartDomainId,
          stalwartServiceAccountId: serviceAccount.id,
          serviceAccountEmail: serviceAccount.emailAddress,
          serviceAccountPassword: this.encryption.encrypt(servicePassword),
          dkimSelector: dkim ? (dkimSelectorOf(dkim) ?? 'default') : 'default',
          dkimPublicKey: dkim ? dkimPublicKeyOf(dkim) : null,
          records: {
            create: withPtrRecord(records, this.config.mailHostname).map((record) => ({
              type: record.type,
              name: record.name,
              expectedValue: record.value,
            })),
          },
        },
        include: { records: true, _count: { select: { mailboxes: true } } },
      });

      return toContract(created);
    } catch (error) {
      this.logger.error(
        `Provisioning ${name} failed after the Stalwart domain was created: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      // Never leave a half-provisioned domain behind in the mail server.
      await this.rollbackDomain(stalwartDomainId);
      throw stalwartException(error, 'Could not finish provisioning the domain');
    }
  }

  async verify(actor: AuthenticatedUser, domainId: string): Promise<VerifyDomainResponse> {
    const domain = await this.requireDomain(domainId);
    await this.projects.assertRole(actor, domain.projectId, ['OWNER', 'ADMIN', 'MEMBER']);

    if (domain.stalwartDomainId) {
      try {
        const zoneFile = await this.readZoneFile(domain.stalwartDomainId);
        const parsed = withPtrRecord(
          parseZoneFile(zoneFile, domain.name),
          this.config.mailHostname,
        );
        await this.syncRecords(domain.id, parsed);
        const dkim = parsed.find((record) => record.type === 'DKIM');
        await this.prisma.domain.update({
          where: { id: domain.id },
          data: {
            dkimSelector: dkim
              ? (dkimSelectorOf(dkim) ?? domain.dkimSelector)
              : domain.dkimSelector,
            dkimPublicKey: dkim ? dkimPublicKeyOf(dkim) : domain.dkimPublicKey,
          },
        });
      } catch (error) {
        // Stalwart being unavailable must not block a DNS-only verification.
        this.logger.warn(
          `Could not refresh the zone file for ${domain.name}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    const records = await this.prisma.dnsRecordCheck.findMany({ where: { domainId: domain.id } });
    const checkedAt = new Date();

    const results = await Promise.all(
      records.map(async (record) => ({
        record,
        result: await this.checkRecord(record),
      })),
    );

    await this.prisma.$transaction(
      results.map(({ record, result }) =>
        this.prisma.dnsRecordCheck.update({
          where: { id: record.id },
          data: {
            status: result.status,
            actualValue: result.actualValue,
            lastCheckedAt: checkedAt,
          },
        }),
      ),
    );

    const core = results.filter(({ record }) =>
      (CORE_RECORD_TYPES as readonly string[]).includes(record.type),
    );
    const status: DomainStatus = core.every(({ result }) => result.status === 'PASS')
      ? 'VERIFIED'
      : 'FAILED';

    const updated = await this.prisma.domain.update({
      where: { id: domain.id },
      data: { status, lastVerifiedAt: checkedAt },
      include: { records: true, _count: { select: { mailboxes: true } } },
    });

    return {
      status,
      records: updated.records.slice().sort(byRecordOrder).map(toContractRecord),
      verifiedAt: checkedAt.toISOString(),
    };
  }

  async remove(actor: AuthenticatedUser, domainId: string): Promise<{ ok: true }> {
    const domain = await this.requireDomain(domainId);
    await this.projects.assertRole(actor, domain.projectId, ['OWNER', 'ADMIN']);

    const dependentMailboxes = await this.prisma.mailbox.count({ where: { domainId } });
    if (dependentMailboxes > 0) {
      throw new BadRequestException('Delete the mailboxes of this domain first');
    }

    if (domain.stalwartDomainId) {
      try {
        if (domain.stalwartServiceAccountId) {
          await this.stalwart.deleteAccount(domain.stalwartServiceAccountId);
        }
        await this.stalwart.deleteDomain(domain.stalwartDomainId);
      } catch (error) {
        throw stalwartException(error, 'Could not delete the domain from Stalwart');
      }
    }

    await this.prisma.domain.delete({ where: { id: domainId } });
    return { ok: true };
  }

  private async readZoneFile(stalwartDomainId: string): Promise<string> {
    const domain = await this.stalwart.getDomain(stalwartDomainId);
    if (!domain) {
      throw new NotFoundException('Domain no longer exists in Stalwart');
    }
    return domain.dnsZoneFile ?? '';
  }

  /**
   * Creates the hidden sending account, tolerating a transient failure right
   * after the domain was created (Stalwart occasionally answers slowly while it
   * provisions DKIM keys). Creation is not idempotent, so a retry first checks
   * whether the first attempt actually landed.
   */
  private async ensureServiceAccount(
    stalwartDomainId: string,
    password: string,
    domainName: string,
  ): Promise<{ id: string; emailAddress: string }> {
    const create = () =>
      this.stalwart.createAccount({
        name: SERVICE_ACCOUNT_LOCAL_PART,
        domainId: stalwartDomainId,
        password,
        description: 'Mailstack service account (automated sending)',
        quotaBytes: DEFAULT_MAILBOX_QUOTA_BYTES,
      });

    try {
      return await create();
    } catch (firstError) {
      this.logger.warn(
        `Creating the sending account for ${domainName} failed once, retrying: ${
          firstError instanceof Error ? firstError.message : String(firstError)
        }`,
      );

      const existing = await this.stalwart
        .findAccountByName(stalwartDomainId, SERVICE_ACCOUNT_LOCAL_PART)
        .catch(() => null);
      if (existing) {
        return { id: existing.id, emailAddress: existing.emailAddress };
      }

      await new Promise((resolve) => setTimeout(resolve, 500));
      return create();
    }
  }

  /**
   * Stalwart generates the DKIM key pair shortly after the domain is created, so
   * the zone file can be missing the `_domainkey` record on the first read.
   */
  private async readZoneFileWithDkim(stalwartDomainId: string): Promise<string> {
    let zoneFile = '';

    for (let attempt = 0; attempt < 10; attempt += 1) {
      zoneFile = await this.readZoneFile(stalwartDomainId);
      if (zoneFile.includes('_domainkey')) return zoneFile;
      await new Promise((resolve) => setTimeout(resolve, 400));
    }

    this.logger.warn(`Zone file for ${stalwartDomainId} has no DKIM record yet`);
    return zoneFile;
  }

  private async syncRecords(domainId: string, records: ParsedDnsRecord[]): Promise<void> {
    for (const record of records) {
      await this.prisma.dnsRecordCheck.upsert({
        where: {
          domainId_type_name: { domainId, type: record.type, name: record.name },
        },
        create: {
          domainId,
          type: record.type,
          name: record.name,
          expectedValue: record.value,
        },
        update: { expectedValue: record.value },
      });
    }
  }

  private async checkRecord(
    record: DnsRecordCheck,
  ): Promise<{ status: DnsRecordStatus; actualValue: string | null }> {
    switch (record.type) {
      case 'MX': {
        const found = await this.dns.mx(record.name);
        const expectedHost = mxHostOf(record.expectedValue);
        const pass = found.some(
          (entry) => entry.exchange.replace(/\.$/, '').toLowerCase() === expectedHost,
        );
        return {
          status: pass ? 'PASS' : 'FAIL',
          actualValue: found.length
            ? found.map((entry) => `${entry.priority} ${entry.exchange}`).join('; ')
            : null,
        };
      }

      case 'SPF':
      case 'DKIM':
      case 'DMARC': {
        const found = await this.dns.txt(record.name);
        const expected = normalizeTxt(record.expectedValue);
        const pass = found.some((value) => normalizeTxt(value) === expected);
        return {
          status: pass ? 'PASS' : 'FAIL',
          actualValue: found.length ? found.join(' | ') : null,
        };
      }

      case 'PTR': {
        const addresses = await this.dns.ipv4(this.config.mailHostname);
        if (addresses.length === 0) {
          return { status: 'FAIL', actualValue: null };
        }

        const names: string[] = [];
        for (const address of addresses.slice(0, 3)) {
          names.push(...(await this.dns.ptr(address)));
        }

        const pass = names.some(
          (name) => name.replace(/\.$/, '').toLowerCase() === this.config.mailHostname,
        );
        return { status: pass ? 'PASS' : 'FAIL', actualValue: names.join('; ') || null };
      }

      default:
        return { status: 'PENDING', actualValue: null };
    }
  }

  private async requireDomain(domainId: string): Promise<DomainWithRecords> {
    const domain = await this.prisma.domain.findUnique({
      where: { id: domainId },
      include: { records: true, _count: { select: { mailboxes: true } } },
    });
    if (!domain) {
      throw new NotFoundException('Domain not found');
    }
    return domain;
  }

  private async rollbackDomain(stalwartDomainId: string): Promise<void> {
    try {
      await this.stalwart.deleteDomain(stalwartDomainId);
    } catch (error) {
      this.logger.error(
        `Failed to roll back Stalwart domain ${stalwartDomainId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}

function normalizeDomain(value: string): string {
  return value.trim().replace(/\.$/, '').toLowerCase();
}

function normalizeTxt(value: string): string {
  return value.replace(/^"|"$/g, '').replace(/\s+/g, ' ').trim();
}

function withPtrRecord(records: ParsedDnsRecord[], mailHostname: string): ParsedDnsRecord[] {
  const withoutPtr = records.filter((record) => record.type !== 'PTR');
  return [...withoutPtr, { type: 'PTR' as const, name: mailHostname, value: mailHostname }];
}

const RECORD_ORDER: Record<string, number> = { MX: 0, SPF: 1, DKIM: 2, DMARC: 3, PTR: 4 };

function byRecordOrder(a: DnsRecordCheck, b: DnsRecordCheck): number {
  return (RECORD_ORDER[a.type] ?? 99) - (RECORD_ORDER[b.type] ?? 99);
}

function toContractRecord(record: DnsRecordCheck): ContractDnsRecord {
  return {
    id: record.id,
    type: record.type,
    name: record.name,
    expectedValue: record.expectedValue,
    status: record.status,
    actualValue: record.actualValue,
    lastCheckedAt: record.lastCheckedAt ? record.lastCheckedAt.toISOString() : null,
  };
}

function toContract(domain: DomainWithRecords): ContractDomain {
  return {
    id: domain.id,
    projectId: domain.projectId,
    name: domain.name,
    status: domain.status,
    dkimSelector: domain.dkimSelector,
    serviceAccountEmail: domain.serviceAccountEmail,
    lastVerifiedAt: domain.lastVerifiedAt ? domain.lastVerifiedAt.toISOString() : null,
    createdAt: domain.createdAt.toISOString(),
    updatedAt: domain.updatedAt.toISOString(),
    records: domain.records.slice().sort(byRecordOrder).map(toContractRecord),
    mailboxCount: domain._count?.mailboxes,
  };
}
