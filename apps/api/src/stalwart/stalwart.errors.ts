export type StalwartErrorKind =
  | 'http'
  | 'network'
  | 'invalidResponse'
  | 'notCreated'
  | 'notUpdated'
  | 'notDestroyed'
  | 'notFound'
  | 'unknown';

/** Normalised failure from the Stalwart management API. */
export class StalwartError extends Error {
  readonly kind: StalwartErrorKind;
  readonly stalwartType?: string;
  readonly properties: readonly string[];

  constructor(
    kind: StalwartErrorKind,
    message: string,
    options: { stalwartType?: string; properties?: readonly string[]; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = 'StalwartError';
    this.kind = kind;
    this.stalwartType = options.stalwartType;
    this.properties = options.properties ?? [];
  }
}

export function isStalwartError(error: unknown): error is StalwartError {
  return error instanceof StalwartError;
}
