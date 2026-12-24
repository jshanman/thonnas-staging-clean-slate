import { Test, TestingModule } from '@nestjs/testing';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';

describe('HealthController', () => {
  let controller: HealthController;
  let healthService: jest.Mocked<HealthService>;

  beforeEach(async () => {
    const mockHealthService = {
      getHealth: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        {
          provide: HealthService,
          useValue: mockHealthService,
        },
      ],
    }).compile();

    controller = module.get<HealthController>(HealthController);
    healthService = module.get(HealthService);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('getHealth', () => {
    it('should return healthy status', async () => {
      const mockHealthStatus = {
        releaseMark: 'test-release',
        status: 'ok' as const,
        timestamp: '2025-01-01T00:00:00.000Z',
        uptime: 1000,
        checks: {
          database: { checkId: 'database', status: 'healthy' as const, latencyMs: 1 },
        },
        system: {
          memory: { used: 100, total: 200, percentage: 50 },
          cpu: { usage: 10 },
        },
        services: {
          database: 'healthy' as const,
        },
      };

      healthService.getHealth.mockResolvedValue(mockHealthStatus);

      const result = await controller.getHealth();

      expect(result).toEqual(mockHealthStatus);
      expect(result.status).toBe('ok');
      expect(result.services.database).toBe('healthy');
      expect(healthService.getHealth).toHaveBeenCalled();
    });

    it('should return error status when database is unhealthy', async () => {
      const mockHealthStatus = {
        releaseMark: 'test-release',
        status: 'error' as const,
        timestamp: '2025-01-01T00:00:00.000Z',
        uptime: 1000,
        checks: {
          database: { checkId: 'database', status: 'unhealthy' as const, latencyMs: 1 },
        },
        system: {
          memory: { used: 100, total: 200, percentage: 50 },
          cpu: { usage: 10 },
        },
        services: {
          database: 'unhealthy' as const,
        },
      };

      healthService.getHealth.mockResolvedValue(mockHealthStatus);

      const result = await controller.getHealth();

      expect(result).toEqual(mockHealthStatus);
      expect(result.status).toBe('error');
      expect(result.services.database).toBe('unhealthy');
      expect(healthService.getHealth).toHaveBeenCalled();
    });

    it('should include timestamp in response', async () => {
      const now = '2025-01-01T00:00:00.000Z';
      const mockHealthStatus = {
        releaseMark: 'test-release',
        status: 'ok' as const,
        timestamp: now,
        uptime: 1000,
        checks: {
          database: { checkId: 'database', status: 'healthy' as const, latencyMs: 1 },
        },
        system: {
          memory: { used: 100, total: 200, percentage: 50 },
          cpu: { usage: 10 },
        },
        services: {
          database: 'healthy' as const,
        },
      };

      healthService.getHealth.mockResolvedValue(mockHealthStatus);

      const result = await controller.getHealth();

      expect(result.timestamp).toBeDefined();
      expect(result.timestamp).toEqual(now);
    });

    it('should call healthService.getHealth()', async () => {
      const mockHealthStatus = {
        releaseMark: 'test-release',
        status: 'ok' as const,
        timestamp: '2025-01-01T00:00:00.000Z',
        uptime: 1000,
        checks: {
          database: { checkId: 'database', status: 'healthy' as const, latencyMs: 1 },
        },
        system: {
          memory: { used: 100, total: 200, percentage: 50 },
          cpu: { usage: 10 },
        },
        services: {
          database: 'healthy' as const,
        },
      };

      healthService.getHealth.mockResolvedValue(mockHealthStatus);

      await controller.getHealth();

      expect(healthService.getHealth).toHaveBeenCalledTimes(1);
    });
  });
});

