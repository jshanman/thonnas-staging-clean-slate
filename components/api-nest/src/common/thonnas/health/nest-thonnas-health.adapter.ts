import { Injectable } from '@nestjs/common';
import type {
  HealthCheckFn,
  HealthCheckResult,
  HealthCheckSnapshot,
  ThonnasHealth,
} from '@thonnas/contracts';

const DEFAULT_HEALTH_TIMEOUT_MS = 5000;

type ProbeSpec = { fn: HealthCheckFn; timeoutMs: number };

async function runWithTimeout(fn: HealthCheckFn, timeoutMs: number): Promise<HealthCheckResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`timeout after ${timeoutMs}ms`)),
        timeoutMs,
      );
    });
    return await Promise.race([fn(), timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

// @intent Aggregate portable health probes; tm-* modules register checks via addHealthCheck at bootstrap
@Injectable()
export class NestThonnasHealthAdapter implements ThonnasHealth {
  private readonly probes = new Map<string, ProbeSpec>();

  addHealthCheck(checkId: string, check: HealthCheckFn, timeoutMs = DEFAULT_HEALTH_TIMEOUT_MS): void {
    this.probes.set(checkId, { fn: check, timeoutMs });
  }

  removeHealthCheck(checkId: string): void {
    this.probes.delete(checkId);
  }

  async runAllChecks(): Promise<Record<string, HealthCheckSnapshot>> {
    const entries = [...this.probes.entries()];
    const snapshots = await Promise.all(
      entries.map(async ([id, spec]) => {
        const snap = await this.runOne(id, spec.fn, spec.timeoutMs);
        return [id, snap] as const;
      }),
    );
    return Object.fromEntries(snapshots);
  }

  private async runOne(
    checkId: string,
    fn: HealthCheckFn,
    timeoutMs: number,
  ): Promise<HealthCheckSnapshot> {
    const started = Date.now();
    try {
      const result = await runWithTimeout(fn, timeoutMs);
      const wall = Date.now() - started;
      return {
        checkId,
        status: result.status,
        message: result.message,
        latencyMs: result.latencyMs ?? wall,
        details: result.details,
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return {
        checkId,
        status: 'unhealthy',
        message: msg,
        latencyMs: Date.now() - started,
      };
    }
  }
}

