import { dkimPublicKeyOf, dkimSelectorOf, mxHostOf, parseZoneFile } from './zone-file.parser';

const ZONE = [
  'v1-ed25519-20261110._domainkey.example.com. IN TXT "v=DKIM1; k=ed25519; h=sha256; p=abc123="',
  'example.com. IN TXT "v=spf1 mx -all"',
  'example.com. IN MX 10 mail.example.com.',
  '_dmarc.example.com. IN TXT "v=DMARC1; p=reject; rua=mailto:postmaster@example.com"',
  '_imaps._tcp.example.com. IN SRV 0 1 993 mail.example.com.',
  'example.com. IN TXT "google-site-verification=xyz"',
  '; a comment',
].join('\n');

describe('parseZoneFile', () => {
  it('extracts the four mail records from a Stalwart zone file', () => {
    const records = parseZoneFile(ZONE, 'example.com');

    expect(records.map((record) => record.type).sort()).toEqual(['DKIM', 'DMARC', 'MX', 'SPF']);
    expect(records.find((record) => record.type === 'SPF')?.value).toBe('v=spf1 mx -all');
    expect(records.find((record) => record.type === 'MX')?.value).toBe('10 mail.example.com.');
  });

  it('ignores SRV, unrelated TXT records and comments', () => {
    const records = parseZoneFile(ZONE, 'example.com');
    expect(records.some((record) => record.name.includes('_imaps'))).toBe(false);
    expect(records.some((record) => record.value.includes('google-site-verification'))).toBe(false);
  });

  it('normalises a trailing dot and case in the domain argument', () => {
    const records = parseZoneFile(ZONE, 'Example.COM.');
    expect(records).toHaveLength(4);
  });

  it('joins chunked TXT strings', () => {
    const chunked = 'example.com. IN TXT "v=spf1" " mx" " -all"';
    const [record] = parseZoneFile(chunked, 'example.com');
    expect(record?.value).toBe('v=spf1 mx -all');
  });

  it('returns nothing for an empty zone', () => {
    expect(parseZoneFile('', 'example.com')).toEqual([]);
  });
});

describe('DKIM helpers', () => {
  const dkim = {
    type: 'DKIM' as const,
    name: 's1._domainkey.example.com',
    value: 'v=DKIM1; k=rsa; p=MIIBIjANBg',
  };

  it('reads the selector from the record name', () => {
    expect(dkimSelectorOf(dkim)).toBe('s1');
  });

  it('reads the public key from the record value', () => {
    expect(dkimPublicKeyOf(dkim)).toBe('MIIBIjANBg');
  });

  it('returns null for non-DKIM records', () => {
    expect(dkimSelectorOf({ type: 'SPF', name: 'example.com', value: 'v=spf1 -all' })).toBeNull();
  });
});

describe('mxHostOf', () => {
  it('drops the priority and trailing dot', () => {
    expect(mxHostOf('10 mail.example.com.')).toBe('mail.example.com');
  });

  it('handles a bare hostname', () => {
    expect(mxHostOf('mail.example.com')).toBe('mail.example.com');
  });
});
