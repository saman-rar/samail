import { Injectable, NotFoundException } from '@nestjs/common';
import type { ApiKey, ApiKeyScope, CreatedApiKey } from '@mailstack/contracts';
import type { ApiKey as ApiKeyRecord } from '@prisma/client';

import type { AuthenticatedUser } from '../common/decorators/current-user.decorator';
import { ProjectsService } from '../projects/projects.service';
import { PrismaService } from '../prisma/prisma.service';
import { ApiKeyHasher } from './api-key.crypto';
import type { CreateApiKeyDto } from './api-keys.dto';

@Injectable()
export class ApiKeysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly hasher: ApiKeyHasher,
  ) {}

  async list(actor: AuthenticatedUser, projectId: string): Promise<ApiKey[]> {
    await this.projects.assertRole(actor, projectId, ['OWNER', 'ADMIN', 'MEMBER']);

    const keys = await this.prisma.apiKey.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
    });

    return keys.map(toContract);
  }

  async create(actor: AuthenticatedUser, input: CreateApiKeyDto): Promise<CreatedApiKey> {
    await this.projects.assertRole(actor, input.projectId, ['OWNER', 'ADMIN']);

    const generated = this.hasher.generate();
    const expiresAt = input.expiresInDays
      ? new Date(Date.now() + input.expiresInDays * 24 * 60 * 60 * 1000)
      : null;

    const record = await this.prisma.apiKey.create({
      data: {
        projectId: input.projectId,
        name: input.name,
        prefix: generated.prefix,
        keyHash: generated.keyHash,
        scopes: input.scopes,
        expiresAt,
      },
    });

    return { ...toContract(record), key: generated.key };
  }

  async revoke(actor: AuthenticatedUser, keyId: string): Promise<{ ok: true }> {
    const key = await this.prisma.apiKey.findUnique({ where: { id: keyId } });
    if (!key) {
      throw new NotFoundException('API key not found');
    }
    await this.projects.assertRole(actor, key.projectId, ['OWNER', 'ADMIN']);

    await this.prisma.apiKey.update({
      where: { id: keyId },
      data: { revokedAt: key.revokedAt ?? new Date() },
    });

    return { ok: true };
  }
}

function toContract(record: ApiKeyRecord): ApiKey {
  return {
    id: record.id,
    projectId: record.projectId,
    name: record.name,
    prefix: record.prefix,
    scopes: record.scopes as ApiKeyScope[],
    lastUsedAt: record.lastUsedAt ? record.lastUsedAt.toISOString() : null,
    expiresAt: record.expiresAt ? record.expiresAt.toISOString() : null,
    revokedAt: record.revokedAt ? record.revokedAt.toISOString() : null,
    createdAt: record.createdAt.toISOString(),
  };
}
