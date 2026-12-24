import {
  DeleteParametersCommand,
  GetParameterCommand,
  GetParametersByPathCommand,
  PutParameterCommand,
  SSMClient,
} from '@aws-sdk/client-ssm';
import type { ReleaseReceipt } from './receipt';
import { sanitizeDeploySlug } from '../cdk/env-profiles';
import {
  ReceiptAlreadyExistsError,
  receiptParameterPath,
  receiptParameterPrefix,
  type ReceiptStore,
} from './receipt-store';

// @intent Persist receipts in SSM; PutParameter creates the key (no apply stack)

export interface SsmReceiptStoreOptions {
  project: string;
  env: string;
  /** Deploy slug whose receipts this store reads and writes; omit for the unslugged env. */
  deploySlug?: string;
  region: string;
  client?: SSMClient;
}

function parseReceipt(value: string | undefined, name: string): ReleaseReceipt {
  if (!value) {
    throw new Error(`SSM parameter ${name} has an empty receipt`);
  }
  const parsed = JSON.parse(value) as ReleaseReceipt;
  if (parsed.schemaVersion !== 1 || typeof parsed.releaseId !== 'string') {
    throw new Error(`SSM parameter ${name} is not a v1 release receipt`);
  }
  return parsed;
}

export class SsmReceiptStore implements ReceiptStore {
  private readonly project: string;
  private readonly env: string;
  private readonly deploySlug?: string;
  private readonly client: SSMClient;

  constructor(options: SsmReceiptStoreOptions) {
    this.project = options.project;
    this.env = options.env;
    this.deploySlug = options.deploySlug;
    this.client = options.client ?? new SSMClient({ region: options.region });
  }

  async put(receipt: ReleaseReceipt, overwrite = false): Promise<ReleaseReceipt> {
    const name = receiptParameterPath(this.project, this.env, receipt.releaseId, this.deploySlug);
    try {
      await this.client.send(
        new PutParameterCommand({
          Name: name,
          Type: 'String',
          Value: JSON.stringify(receipt),
          Overwrite: overwrite,
        }),
      );
    } catch (error) {
      const nameOf =
        error && typeof error === 'object' && 'name' in error ? String((error as { name?: unknown }).name) : '';
      if (nameOf === 'ParameterAlreadyExists') {
        throw new ReceiptAlreadyExistsError(receipt.releaseId);
      }
      throw error;
    }
    return receipt;
  }

  async get(releaseId: string): Promise<ReleaseReceipt | undefined> {
    const name = receiptParameterPath(this.project, this.env, releaseId, this.deploySlug);
    try {
      const result = await this.client.send(new GetParameterCommand({ Name: name }));
      return parseReceipt(result.Parameter?.Value, name);
    } catch (error) {
      const nameOf =
        error && typeof error === 'object' && 'name' in error ? String((error as { name?: unknown }).name) : '';
      if (nameOf === 'ParameterNotFound') {
        return undefined;
      }
      throw error;
    }
  }

  async list(): Promise<ReleaseReceipt[]> {
    const prefix = receiptParameterPrefix(this.project, this.env, this.deploySlug);
    const receipts: ReleaseReceipt[] = [];
    let nextToken: string | undefined;
    do {
      const page = await this.client.send(
        new GetParametersByPathCommand({
          Path: prefix,
          Recursive: false,
          NextToken: nextToken,
        }),
      );
      for (const parameter of page.Parameters ?? []) {
        if (!parameter.Name || !parameter.Value) continue;
        receipts.push(parseReceipt(parameter.Value, parameter.Name));
      }
      nextToken = page.NextToken;
    } while (nextToken);
    return receipts.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async supersede(releaseId: string): Promise<void> {
    const current = await this.get(releaseId);
    if (!current) {
      throw new Error(`Unknown release id ${releaseId}`);
    }
    await this.put({ ...current, status: 'superseded' }, true);
  }

  // @intent Receipts of a destroyed slugged deployment point at generations that no longer exist. Only a slugged store
  // may clear itself: the unslugged path is the env's own history, and its listing would also be the parent of every slug.
  async deleteAll(): Promise<number> {
    if (!sanitizeDeploySlug(this.deploySlug)) {
      throw new Error('Refusing to delete release receipts without a deploy slug: the unslugged receipts are the history of the env itself.');
    }
    const prefix = receiptParameterPrefix(this.project, this.env, this.deploySlug);
    const names: string[] = [];
    let nextToken: string | undefined;
    do {
      const page = await this.client.send(new GetParametersByPathCommand({ Path: prefix, Recursive: false, NextToken: nextToken }));
      for (const parameter of page.Parameters ?? []) {
        if (parameter.Name?.startsWith(prefix)) names.push(parameter.Name);
      }
      nextToken = page.NextToken;
    } while (nextToken);
    // DeleteParameters takes at most 10 names a call
    for (let at = 0; at < names.length; at += 10) {
      await this.client.send(new DeleteParametersCommand({ Names: names.slice(at, at + 10) }));
    }
    return names.length;
  }
}



