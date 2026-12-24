// @intent Create the Route 53 hosted zone and ACM certificate that hosted-zone lookups and the ALB need
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CreateHostedZoneCommand, ListHostedZonesByNameCommand } from '@aws-sdk/client-route-53';
import {
  DescribeCertificateCommand,
  ImportCertificateCommand,
  ListCertificatesCommand,
} from '@aws-sdk/client-acm';

interface Sender {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  send: (command: any) => Promise<any>;
}

export class HostedZoneLookupError extends Error {
  constructor(domain: string, cause: unknown) {
    super(
      `Hosted-zone lookup for "${domain}" failed against the emulator: ${cause instanceof Error ? cause.message : String(cause)}. ` +
        'infra-cdk looks up a Route 53 hosted zone (HostedZone.fromLookup) for the root domain; create the zone first or pre-supply the CDK context.',
    );
    this.name = 'HostedZoneLookupError';
  }
}

const withoutPrefix = (id: string): string => id.replace(/^\/hostedzone\//, '');

/** Return the id (without the /hostedzone/ prefix) of the zone for `domain`, creating it when absent. */
export async function ensureHostedZone(client: Sender, domain: string): Promise<string> {
  try {
    const listed = await client.send(new ListHostedZonesByNameCommand({ DNSName: domain, MaxItems: 5 }));
    const existing = (listed.HostedZones ?? []).find(
      (zone: { Name?: string; Id?: string }) => zone.Name === `${domain}.` && zone.Id,
    );
    if (existing?.Id) return withoutPrefix(existing.Id);
    const created = await client.send(
      new CreateHostedZoneCommand({ Name: domain, CallerReference: `infra-cdk-emulator-${Date.now()}` }),
    );
    const id = created.HostedZone?.Id as string | undefined;
    if (!id) throw new Error('CreateHostedZone returned no zone id');
    return withoutPrefix(id);
  } catch (error) {
    throw new HostedZoneLookupError(domain, error);
  }
}

export interface CertificateInfo {
  arn: string;
  status: string;
}

export interface CertificateMaterial {
  certificate: Buffer;
  privateKey: Buffer;
}

export type CertificateGenerator = (domain: string) => CertificateMaterial;

export class CertificateGenerationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CertificateGenerationError';
  }
}

// @intent Make a throwaway self-signed certificate with openssl; the emulator treats imported certs as issued
export const generateSelfSignedCertificate: CertificateGenerator = (domain) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'infra-cdk-emulator-cert-'));
  try {
    const keyFile = path.join(dir, 'key.pem');
    const certFile = path.join(dir, 'cert.pem');
    try {
      execFileSync(
        'openssl',
        [
          'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
          '-keyout', keyFile, '-out', certFile, '-days', '30',
          '-subj', `/CN=${domain}`, '-addext', `subjectAltName=DNS:${domain}`,
        ],
        { stdio: 'pipe' },
      );
    } catch (error) {
      throw new CertificateGenerationError(
        `Could not generate a self-signed certificate for ${domain} with openssl (${error instanceof Error ? error.message : String(error)}). ` +
          'Install openssl; the emulator never issues DNS-validated certificates, so an imported one is used instead.',
      );
    }
    return { certificate: fs.readFileSync(certFile), privateKey: fs.readFileSync(keyFile) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

/**
 * Return an ISSUED certificate for `domainName`. The emulator never advances DNS-validated
 * certificates beyond PENDING_VALIDATION (and rejects .local domains), so an existing issued
 * certificate is reused and otherwise a self-signed one is imported, which ACM treats as issued.
 */
export async function ensureCertificate(
  client: Sender,
  domainName: string,
  generate: CertificateGenerator = generateSelfSignedCertificate,
): Promise<CertificateInfo> {
  const listed = await client.send(new ListCertificatesCommand({}));
  const candidates = (listed.CertificateSummaryList ?? []).filter(
    (c: { DomainName?: string; CertificateArn?: string }) => c.DomainName === domainName && c.CertificateArn,
  );
  for (const candidate of candidates) {
    const described = await client.send(new DescribeCertificateCommand({ CertificateArn: candidate.CertificateArn }));
    if (described.Certificate?.Status === 'ISSUED') return { arn: candidate.CertificateArn as string, status: 'ISSUED' };
  }

  const material = generate(domainName);
  const imported = await client.send(
    new ImportCertificateCommand({ Certificate: material.certificate, PrivateKey: material.privateKey }),
  );
  const arn = imported.CertificateArn as string | undefined;
  if (!arn) throw new Error('ImportCertificate returned no certificate ARN');
  const described = await client.send(new DescribeCertificateCommand({ CertificateArn: arn }));
  return { arn, status: (described.Certificate?.Status as string | undefined) ?? 'UNKNOWN' };
}

