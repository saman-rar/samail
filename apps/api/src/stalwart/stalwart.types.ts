/** Subset of the Stalwart JMAP object shapes that this application manages. */

export interface StalwartDomain {
  id: string;
  name: string;
  dnsZoneFile?: string;
}

export interface StalwartAccount {
  id: string;
  name: string;
  emailAddress: string;
  domainId: string;
  description?: string | null;
  quotas?: { maxDiskQuota?: number };
}

export interface StalwartDkimSignature {
  id: string;
  domainId: string;
  selector: string;
  publicKey?: string;
}

export interface StalwartSetResponse {
  accountId?: string;
  created?: Record<string, { id: string }>;
  updated?: Record<string, unknown>;
  destroyed?: string[];
  notCreated?: Record<string, StalwartSetError>;
  notUpdated?: Record<string, StalwartSetError>;
  notDestroyed?: Record<string, StalwartSetError>;
  notFound?: string[];
  list?: unknown[];
}

export interface StalwartSetError {
  type?: string;
  description?: string;
  properties?: string[];
}
