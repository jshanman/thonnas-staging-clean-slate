import { Injectable, OnModuleInit } from '@nestjs/common';
import { MikroORM } from '@mikro-orm/core';
import { MongoConnection } from '@mikro-orm/mongodb';
import type { HealthCheckResult, HealthCheckSnapshot } from '@thonnas/contracts';
import { NestThonnasHealthAdapter } from './nest-thonnas-health.adapter';

/** Visible release probe — change this string to confirm a rolling release. */
export const NEST_RELEASE_MARK = 'feat001-r3';

export interface HealthResponse {
  status: 'ok' | 'error' | 'degraded';
  releaseMark: string;
  timestamp: string;
  uptime: number;
  /** Portable probe snapshots (core + optional module registrations) */
  checks: Record<string, HealthCheckSnapshot>;
  /** Legacy summary for the core database probe when present */
  services: {
    database: 'healthy' | 'unhealthy';
  };
  system: {
    memory: {
      used: number;
      total: number;
      percentage: number;
    };
    cpu: {
      usage: number;
    };
  };
}

// @intent Aggregate injectable ThonnasHealth probes plus legacy services summary for clients
@Injectable()
export class HealthService implements OnModuleInit {
  private readonly startTime = Date.now();

  constructor(
    private readonly orm: MikroORM,
    private readonly thonnasHealth: NestThonnasHealthAdapter,
  ) {}

  onModuleInit(): void {
    this.thonnasHealth.addHealthCheck('database', () => this.probeDatabase());
  }

  async getHealth(): Promise<HealthResponse> {
    const checks = await this.thonnasHealth.runAllChecks();
    const overallStatus = this.rollUp(checks);
    const systemInfo = this.getSystemInfo();

    return {
      status: overallStatus,
      releaseMark: NEST_RELEASE_MARK,
      timestamp: new Date().toISOString(),
      uptime: Date.now() - this.startTime,
      checks,
      services: {
        database: checks.database?.status === 'healthy' ? 'healthy' : 'unhealthy',
      },
      system: systemInfo,
    };
  }

  private rollUp(checks: Record<string, HealthCheckSnapshot>): 'ok' | 'error' | 'degraded' {
    const vals = Object.values(checks);
    if (vals.length === 0) {
      return 'ok';
    }
    if (vals.some((c) => c.status === 'unhealthy')) {
      return 'error';
    }
    if (vals.some((c) => c.status === 'degraded')) {
      return 'degraded';
    }
    return 'ok';
  }

  private async probeDatabase(): Promise<HealthCheckResult> {
    try {
      const connection = this.orm.em.getConnection() as MongoConnection;

      const isConnected = await connection.isConnected();
      if (!isConnected) {
        return { status: 'unhealthy', message: 'MongoDB connection not established' };
      }

      const db = connection.getDb();
      await db.admin().ping();

      return { status: 'healthy', details: { backend: 'mongodb' } };
    } catch (error) {
      console.error('Database health check failed:', error);
      const msg = error instanceof Error ? error.message : String(error);
      return { status: 'unhealthy', message: msg };
    }
  }

  private getSystemInfo() {
    const memUsage = process.memoryUsage();
    const totalMemory = memUsage.heapTotal + memUsage.external;
    const usedMemory = memUsage.heapUsed;
    const memoryPercentage = (usedMemory / totalMemory) * 100;

    return {
      memory: {
        used: Math.round(usedMemory / 1024 / 1024),
        total: Math.round(totalMemory / 1024 / 1024),
        percentage: Math.round(memoryPercentage),
      },
      cpu: {
        usage: Math.round(process.cpuUsage().user / 1000000),
      },
    };
  }
}


