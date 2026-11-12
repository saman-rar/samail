import { Inject, Injectable, Logger } from '@nestjs/common';

import { APP_CONFIG } from '../config/config.constants';
import type { AppConfig } from '../config/env';
import { StalwartError } from './stalwart.errors';
import type {
  StalwartAccount,
  StalwartDkimSignature,
  StalwartDomain,
  StalwartSetResponse,
} from './stalwart.types';

const JMAP_USING = ['urn:ietf:params:jmap:core', 'urn:stalwart:jmap'] as const;
const REQUEST_TIMEOUT_MS = 15_000;

type MethodCall = [name: string, args: Record<string, unknown>, tag: string];

interface JmapEnvelope {
  methodResponses?: Array<[string, Record<string, unknown>]>;
  type?: string;
  description?: string;
}

/**
 * Typed wrapper over Stalwart's JMAP management API.
 *
 * Everything (domains, accounts, configuration) is exposed as `x:<Object>/set`
 * under the `urn:stalwart:jmap` capability; authentication is HTTP Basic with
 * the administrator account created during bootstrap.
 */
export interface StalwartAliasInput {
  name: string;
  domainId: string;
}

/** Stalwart encodes `List<EmailAlias>` as an object keyed by stringified index. */
function encodeAliases(aliases: StalwartAliasInput[]): Record<string, Record<string, unknown>> {
  return Object.fromEntries(
    aliases.map((alias, index) => [
      String(index),
      { enable: true, name: alias.name, domainId: alias.domainId },
    ]),
  );
}

@Injectable()
export class StalwartClient {
  private readonly logger = new Logger(StalwartClient.name);
  private readonly baseUrl: string;
  private readonly authorization: string;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.baseUrl = config.stalwart.baseUrl.replace(/\/+$/, '');
    this.authorization = `Basic ${Buffer.from(
      `${config.stalwart.adminUser}:${config.stalwart.adminPassword}`,
    ).toString('base64')}`;
  }

  /** Liveness probe used by the domain/mailbox flows before mutating state. */
  async ping(): Promise<boolean> {
    try {
      const response = await fetch(`${this.baseUrl}/healthz/ready`, {
        signal: AbortSignal.timeout(5_000),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  async createDomain(name: string): Promise<string> {
    const args = await this.call('x:Domain/set', { create: { new: { name } } });
    const created = this.readCreated(args, 'Domain');
    return created.id;
  }

  async getDomain(id: string): Promise<StalwartDomain | null> {
    const args = await this.call('x:Domain/get', { ids: [id] });
    const list = (args.list as StalwartDomain[] | undefined) ?? [];
    const domain = list.find((item) => item.id === id);
    return domain ?? null;
  }

  async listDomains(): Promise<StalwartDomain[]> {
    const args = await this.call('x:Domain/get', { ids: null });
    return (args.list as StalwartDomain[] | undefined) ?? [];
  }

  /**
   * Deletes a domain and the DKIM signatures linked to it.
   * Stalwart refuses to delete a domain while `DkimSignature` objects still
   * reference it (`objectIsLinked`), and automatic DKIM management always
   * creates at least one.
   */
  async deleteDomain(id: string): Promise<void> {
    const signatures = await this.listDkimSignatures();
    const linked = signatures.filter((signature) => signature.domainId === id);

    if (linked.length > 0) {
      const sigArgs = await this.call('x:DkimSignature/set', {
        destroy: linked.map((signature) => signature.id),
      });
      this.assertNoFailures(sigArgs, 'DkimSignature');
    }

    const args = await this.call('x:Domain/set', { destroy: [id] });
    this.assertNoFailures(args, 'Domain');
  }

  async listDkimSignatures(): Promise<StalwartDkimSignature[]> {
    const args = await this.call('x:DkimSignature/get', { ids: null });
    return (args.list as StalwartDkimSignature[] | undefined) ?? [];
  }

  async createAccount(input: {
    name: string;
    domainId: string;
    password: string;
    description?: string;
    quotaBytes?: number;
    aliases?: StalwartAliasInput[];
  }): Promise<StalwartAccount> {
    const account: Record<string, unknown> = {
      '@type': 'User',
      name: input.name,
      domainId: input.domainId,
      roles: { '@type': 'User' },
      credentials: {
        '0': {
          '@type': 'Password',
          secret: input.password,
          allowedIps: {},
          expiresAt: null,
        },
      },
      ...(input.description ? { description: input.description } : {}),
      ...(input.quotaBytes ? { quotas: { maxDiskQuota: input.quotaBytes } } : {}),
      ...(input.aliases && input.aliases.length > 0
        ? { aliases: encodeAliases(input.aliases) }
        : {}),
    };

    const args = await this.call('x:Account/set', { create: { new: account } });
    const created = this.readCreated(args, 'Account');

    const stored = await this.getAccount(created.id);
    if (!stored) {
      throw new StalwartError(
        'invalidResponse',
        'Stalwart created the account but did not return it',
      );
    }
    return stored;
  }

  async getAccount(id: string): Promise<StalwartAccount | null> {
    const args = await this.call('x:Account/get', { ids: [id] });
    const list = (args.list as StalwartAccount[] | undefined) ?? [];
    return list.find((item) => item.id === id) ?? null;
  }

  /**
   * Looks an account up by local part + domain. Used to make account creation
   * idempotent when a create request times out after the server applied it.
   */
  async findAccountByName(domainId: string, name: string): Promise<StalwartAccount | null> {
    const args = await this.call('x:Account/get', { ids: null });
    const list = (args.list as StalwartAccount[] | undefined) ?? [];
    return (
      list.find(
        (item) => item.domainId === domainId && item.name.toLowerCase() === name.toLowerCase(),
      ) ?? null
    );
  }

  async updateAccount(
    id: string,
    patch: {
      description?: string | null;
      quotaBytes?: number;
      password?: string;
    },
  ): Promise<void> {
    const update: Record<string, unknown> = {};
    if (patch.description !== undefined) update.description = patch.description;
    if (patch.quotaBytes !== undefined) update.quotas = { maxDiskQuota: patch.quotaBytes };
    if (patch.password !== undefined) {
      update.credentials = {
        '0': {
          '@type': 'Password',
          secret: patch.password,
          allowedIps: {},
          expiresAt: null,
        },
      };
    }

    if (Object.keys(update).length === 0) return;

    const args = await this.call('x:Account/set', { update: { [id]: update } });
    this.assertNoFailures(args, 'Account');
  }

  /** Replaces the account's alias list (Stalwart treats `aliases` as a full list). */
  async updateAccountAliases(accountId: string, aliases: StalwartAliasInput[]): Promise<void> {
    const args = await this.call('x:Account/set', {
      update: { [accountId]: { aliases: encodeAliases(aliases) } },
    });
    this.assertNoFailures(args, 'Account');
  }

  async deleteAccount(id: string): Promise<void> {
    const args = await this.call('x:Account/set', { destroy: [id] });
    this.assertNoFailures(args, 'Account');
  }
  private readCreated(args: Record<string, unknown>, label: string): { id: string } {
    this.assertNoFailures(args, label, { onlyCreated: true });
    const created = (args.created as Record<string, { id: string }> | undefined)?.new;
    if (!created?.id) {
      throw new StalwartError('invalidResponse', `Stalwart did not return the created ${label}`);
    }
    return created;
  }

  private assertNoFailures(
    args: Record<string, unknown>,
    label: string,
    options: { onlyCreated?: boolean } = {},
  ): void {
    const response = args as StalwartSetResponse;
    const failures = options.onlyCreated
      ? response.notCreated
      : { ...response.notCreated, ...response.notUpdated, ...response.notDestroyed };

    const first = failures ? Object.values(failures)[0] : undefined;
    if (first) {
      throw new StalwartError(
        options.onlyCreated ? 'notCreated' : 'notUpdated',
        first.description ?? `Stalwart rejected the ${label} change`,
        { stalwartType: first.type, properties: first.properties },
      );
    }
  }

  private async call(
    method: string,
    args: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const methodCalls: MethodCall[] = [[method, args, '0']];

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/jmap/`, {
        method: 'POST',
        headers: {
          authorization: this.authorization,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({ using: [...JMAP_USING], methodCalls }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new StalwartError('network', 'Could not reach the Stalwart management API', {
        cause: error,
      });
    }

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      this.logger.warn(`Stalwart ${method} failed with HTTP ${response.status}`);
      throw new StalwartError(
        'http',
        `Stalwart responded with HTTP ${response.status}${
          response.status === 401 ? ' (check STALWART_ADMIN_USER / STALWART_ADMIN_PASSWORD)' : ''
        }`,
        { cause: body.slice(0, 500) },
      );
    }

    let envelope: JmapEnvelope;
    try {
      envelope = (await response.json()) as JmapEnvelope;
    } catch (error) {
      throw new StalwartError('invalidResponse', 'Stalwart returned a non-JSON response', {
        cause: error,
      });
    }

    const [entry] = envelope.methodResponses ?? [];
    if (!entry) {
      throw new StalwartError('invalidResponse', 'Stalwart returned no method responses', {
        cause: envelope,
      });
    }

    const [name, payload] = entry;
    if (name === 'error') {
      throw new StalwartError(
        (payload.type as StalwartError['kind']) ?? 'unknown',
        (payload.description as string) ?? 'Stalwart returned an error',
        { stalwartType: payload.type as string },
      );
    }

    return payload;
  }
}
