import { isPublicAddress, pinnedLookup, validateWebhookUrl } from './webhook-url-guard';
import type { ResolvedAddress } from './webhook-url-guard';

const PUBLIC: ResolvedAddress[] = [{ address: '93.184.216.34', family: 4 }];
const resolver = (addresses: ResolvedAddress[]) => async (): Promise<ResolvedAddress[]> => addresses;

const production = { allowPrivateTargets: false };
const testOnly = { allowPrivateTargets: true };

describe('validateWebhookUrl (gate A: outbound webhook SSRF)', () => {
  it('accepts a public HTTPS destination and returns the pinned addresses', async () => {
    const target = await validateWebhookUrl(
      'https://hooks.example.com/inbound',
      production,
      resolver(PUBLIC),
    );

    expect(target.hostname).toBe('hooks.example.com');
    expect(target.addresses).toEqual(PUBLIC);
  });

  it('rejects plain http in production', async () => {
    await expect(
      validateWebhookUrl('http://hooks.example.com/inbound', production, resolver(PUBLIC)),
    ).rejects.toThrow(/https is required/);
  });

  it.each([
    'https://127.0.0.1/hook',
    'https://10.1.2.3/hook',
    'https://172.16.9.9/hook',
    'https://192.168.1.10/hook',
    'https://169.254.169.254/latest/meta-data',
    'https://0.0.0.0/hook',
    'https://100.64.0.1/hook',
    'https://224.0.0.1/hook',
    'https://[::1]/hook',
    'https://[fe80::1]/hook',
    'https://[fc00::1]/hook',
    'https://[::ffff:127.0.0.1]/hook',
    'https://[::ffff:169.254.169.254]/hook',
  ])('rejects the non-public literal %s', async (url) => {
    await expect(validateWebhookUrl(url, production, resolver(PUBLIC))).rejects.toThrow(
      /non-public address/,
    );
  });

  it('rejects a hostname that resolves to a private address', async () => {
    await expect(
      validateWebhookUrl(
        'https://internal.example.com/hook',
        production,
        resolver([{ address: '10.0.0.5', family: 4 }]),
      ),
    ).rejects.toThrow(/non-public address/);
  });

  it('rejects a hostname when any resolved address is private', async () => {
    await expect(
      validateWebhookUrl(
        'https://dual.example.com/hook',
        production,
        resolver([
          { address: '93.184.216.34', family: 4 },
          { address: 'fd00::1', family: 6 },
        ]),
      ),
    ).rejects.toThrow(/non-public address/);
  });

  it('rejects URLs with embedded credentials', async () => {
    await expect(
      validateWebhookUrl('https://user:pass@hooks.example.com/hook', production, resolver(PUBLIC)),
    ).rejects.toThrow(/credentials/);
  });

  it('rejects unsupported protocols', async () => {
    await expect(
      validateWebhookUrl('ftp://hooks.example.com/hook', production, resolver(PUBLIC)),
    ).rejects.toThrow(/only http\(s\)/);
  });

  it('rejects a destination that cannot be resolved', async () => {
    await expect(
      validateWebhookUrl('https://missing.example.com/hook', production, async () => {
        throw new Error('ENOTFOUND');
      }),
    ).rejects.toThrow(/cannot resolve/);
  });

  it('allows a loopback http receiver only under the explicit test policy', async () => {
    const target = await validateWebhookUrl('http://127.0.0.1:45871/hook', testOnly);
    expect(target.addresses).toEqual([{ address: '127.0.0.1', family: 4 }]);

    await expect(
      validateWebhookUrl('http://127.0.0.1:45871/hook', production),
    ).rejects.toThrow(/https is required/);
  });
});

describe('isPublicAddress', () => {
  it.each(['93.184.216.34', '8.8.8.8', '2606:2800:220:1:248:1893:25c8:1946'])(
    'accepts %s',
    (address) => {
      expect(isPublicAddress(address)).toBe(true);
    },
  );

  it.each([
    '127.0.0.1',
    '10.0.0.1',
    '172.31.255.255',
    '192.168.0.1',
    '169.254.169.254',
    '0.0.0.0',
    '255.255.255.255',
    '::',
    '::1',
    'fe80::1',
    'fd12:3456::1',
    'ff02::1',
    '2001:db8::1',
    'not-an-ip',
  ])('rejects %s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});

describe('pinnedLookup', () => {
  it('returns the validated address instead of resolving again', () => {
    const lookup = pinnedLookup(PUBLIC);
    const callback = jest.fn();

    lookup('hooks.example.com', {}, callback);

    expect(callback).toHaveBeenCalledWith(null, '93.184.216.34', 4);
  });

  it('fails closed when no address matches the requested family', () => {
    const lookup = pinnedLookup(PUBLIC);
    const callback = jest.fn();

    lookup('hooks.example.com', { family: 6 }, callback);

    // Falls back to the validated IPv4 address rather than an unchecked lookup.
    expect(callback).toHaveBeenCalledWith(null, '93.184.216.34', 4);
  });
});
