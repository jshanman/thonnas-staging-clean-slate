import { describe, expect, it, jest } from '@jest/globals';
import {
  CertificateGenerationError,
  HostedZoneLookupError,
  ensureCertificate,
  ensureHostedZone,
  generateSelfSignedCertificate,
  type CertificateGenerator,
} from './lookups';

const commandName = (command: unknown): string => (command as { constructor: { name: string } }).constructor.name;

describe('ensureHostedZone', () => {
  it('reuses an existing zone and strips the /hostedzone/ prefix', async () => {
    const send = jest.fn(async (command: unknown) => {
      expect(commandName(command)).toBe('ListHostedZonesByNameCommand');
      return { HostedZones: [{ Id: '/hostedzone/ZEXIST', Name: 'example.com.' }] };
    });
    expect(await ensureHostedZone({ send }, 'example.com')).toBe('ZEXIST');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('creates the zone when none matches (a different domain is not a match)', async () => {
    const send = jest.fn(async (command: unknown) => {
      if (commandName(command) === 'ListHostedZonesByNameCommand') {
        return { HostedZones: [{ Id: '/hostedzone/ZOTHER', Name: 'other.com.' }] };
      }
      return { HostedZone: { Id: '/hostedzone/ZNEW' } };
    });
    expect(await ensureHostedZone({ send }, 'example.com')).toBe('ZNEW');
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('names the zone lookup when it fails', async () => {
    const send = async () => {
      throw new Error('connection refused');
    };
    await expect(ensureHostedZone({ send }, 'example.com')).rejects.toThrow(HostedZoneLookupError);
    await expect(ensureHostedZone({ send }, 'example.com')).rejects.toThrow(/Hosted-zone lookup for "example\.com".*connection refused/);
  });
});

describe('ensureCertificate', () => {
  const material = { certificate: Buffer.from('CERT'), privateKey: Buffer.from('KEY') };

  it('reuses an existing ISSUED certificate for the domain without generating one', async () => {
    const generate = jest.fn<CertificateGenerator>(() => material);
    const send = jest.fn(async (command: unknown) => {
      if (commandName(command) === 'ListCertificatesCommand') {
        return { CertificateSummaryList: [{ DomainName: '*.example.com', CertificateArn: 'arn:cert/1' }] };
      }
      return { Certificate: { Status: 'ISSUED' } };
    });
    expect(await ensureCertificate({ send }, '*.example.com', generate)).toEqual({ arn: 'arn:cert/1', status: 'ISSUED' });
    expect(generate).not.toHaveBeenCalled();
  });

  it('imports a generated certificate when only non-issued ones exist', async () => {
    const generate = jest.fn<CertificateGenerator>(() => material);
    const send = jest.fn(async (command: unknown) => {
      const name = commandName(command);
      if (name === 'ListCertificatesCommand') {
        return { CertificateSummaryList: [{ DomainName: '*.example.com', CertificateArn: 'arn:cert/pending' }] };
      }
      if (name === 'ImportCertificateCommand') return { CertificateArn: 'arn:cert/imported' };
      const arn = (command as { input: { CertificateArn: string } }).input.CertificateArn;
      return { Certificate: { Status: arn === 'arn:cert/imported' ? 'ISSUED' : 'PENDING_VALIDATION' } };
    });
    expect(await ensureCertificate({ send }, '*.example.com', generate)).toEqual({ arn: 'arn:cert/imported', status: 'ISSUED' });
    expect(generate).toHaveBeenCalledWith('*.example.com');
    const importCall = send.mock.calls.find((c) => commandName(c[0]) === 'ImportCertificateCommand');
    expect((importCall?.[0] as { input: { Certificate: Buffer } }).input.Certificate.toString()).toBe('CERT');
  });

  it('imports a certificate when none exists, and reports the status the emulator returns', async () => {
    const send = async (command: unknown) => {
      const name = commandName(command);
      if (name === 'ListCertificatesCommand') return { CertificateSummaryList: [] };
      if (name === 'ImportCertificateCommand') return { CertificateArn: 'arn:cert/new' };
      return { Certificate: { Status: 'FAILED' } };
    };
    expect(await ensureCertificate({ send }, '*.example.com', () => material)).toEqual({ arn: 'arn:cert/new', status: 'FAILED' });
  });
});

describe('generateSelfSignedCertificate', () => {
  it('produces a PEM certificate and key for the domain (needs openssl)', () => {
    let material;
    try {
      material = generateSelfSignedCertificate('*.example.com');
    } catch (error) {
      // openssl is not installed here: the failure must be the clear, specific one.
      expect(error).toBeInstanceOf(CertificateGenerationError);
      expect((error as Error).message).toMatch(/Install openssl/);
      return;
    }
    expect(material.certificate.toString()).toContain('BEGIN CERTIFICATE');
    expect(material.privateKey.toString()).toMatch(/BEGIN (RSA )?PRIVATE KEY/);
  });
});

