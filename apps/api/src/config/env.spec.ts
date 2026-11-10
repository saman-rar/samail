import { EnvValidationError, loadConfig, parseCorsOrigins } from './env';

const baseEnv = {
  DATABASE_URL: 'postgresql://mailstack:mailstack@localhost:5432/mailstack?schema=public',
  REDIS_URL: 'redis://localhost:6379',
  STALWART_ADMIN_PASSWORD: 'super-secret-password',
  STALWART_WEBHOOK_SECRET: '0123456789abcdef',
  JWT_SECRET: 'x'.repeat(32),
  ENCRYPTION_KEY: 'a'.repeat(64),
};

describe('loadConfig', () => {
  it('applies development defaults for optional values', () => {
    const config = loadConfig({ ...baseEnv });

    expect(config.nodeEnv).toBe('development');
    expect(config.isProduction).toBe(false);
    expect(config.port).toBe(4000);
    expect(config.corsOrigins).toEqual(['http://localhost:3000']);
    expect(config.appBaseUrl).toBe('http://localhost:4000');
    expect(config.stalwart.baseUrl).toBe('http://localhost:8080');
    expect(config.stalwart.adminUser).toBe('admin');
    expect(config.logLevel).toBe('info');
  });

  it('normalises the encryption key to lower case', () => {
    const config = loadConfig({ ...baseEnv, ENCRYPTION_KEY: 'AB'.repeat(32) });
    expect(config.encryptionKey).toBe('ab'.repeat(32));
  });

  it('splits multiple CORS origins and drops empty entries', () => {
    const config = loadConfig({
      ...baseEnv,
      CORS_ORIGINS: 'https://mail.example.com, https://app.example.com ,',
    });
    expect(config.corsOrigins).toEqual(['https://mail.example.com', 'https://app.example.com']);
  });

  it('rejects a short JWT secret with a readable message', () => {
    let caught: unknown;
    try {
      loadConfig({ ...baseEnv, JWT_SECRET: 'too-short' });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(EnvValidationError);
    expect((caught as EnvValidationError).issues.join(' ')).toContain('JWT_SECRET');
  });

  it('rejects a database URL that is not postgres', () => {
    expect(() => loadConfig({ ...baseEnv, DATABASE_URL: 'mysql://localhost/db' })).toThrow(
      EnvValidationError,
    );
  });

  it('rejects a malformed encryption key', () => {
    expect(() => loadConfig({ ...baseEnv, ENCRYPTION_KEY: 'not-hex' })).toThrow(EnvValidationError);
  });
});

describe('parseCorsOrigins', () => {
  it('returns an empty list for an empty value', () => {
    expect(parseCorsOrigins('')).toEqual([]);
  });
});
