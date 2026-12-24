import { Test, TestingModule } from '@nestjs/testing';
import { MikroORM } from '@mikro-orm/core';
import { MongoConnection } from '@mikro-orm/mongodb';
import { NestThonnasHealthAdapter } from './nest-thonnas-health.adapter';
import { HealthService } from './health.service';

describe('HealthService', () => {
  let service: HealthService;
  let orm: jest.Mocked<MikroORM>;

  beforeEach(async () => {
    const mockPing = jest.fn();
    const mockOrm = {
      em: {
        getConnection: jest.fn().mockReturnValue({
          isConnected: jest.fn().mockResolvedValue(true),
          getDb: jest.fn().mockReturnValue({
            admin: jest.fn().mockReturnValue({
              ping: mockPing,
            }),
          }),
        }),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        HealthService,
        NestThonnasHealthAdapter,
        {
          provide: MikroORM,
          useValue: mockOrm,
        },
      ],
    }).compile();

    service = module.get<HealthService>(HealthService);
    await service.onModuleInit();
    orm = module.get(MikroORM);

    const connection = orm.em.getConnection() as unknown as MongoConnection;
    (connection.getDb().admin().ping as jest.Mock) = mockPing;
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getHealth', () => {
    it('should return healthy status when database is healthy', async () => {
      const connection = orm.em.getConnection() as unknown as MongoConnection;
      (connection.getDb().admin().ping as jest.Mock).mockResolvedValue({});

      const result = await service.getHealth();

      expect(result.status).toBe('ok');
      expect(result.releaseMark).toBe('feat001-r3');
      expect(result.services.database).toBe('healthy');
      expect(result).toHaveProperty('timestamp');
      expect(result).toHaveProperty('uptime');
      expect(result).toHaveProperty('system');
    });

    it('should return error status when database is unhealthy', async () => {
      const connection = orm.em.getConnection() as unknown as MongoConnection;
      (connection.getDb().admin().ping as jest.Mock).mockRejectedValue(new Error('Database connection failed'));

      const result = await service.getHealth();

      expect(result.status).toBe('error');
      expect(result.services.database).toBe('unhealthy');
    });

    it('should return error status when database is not connected', async () => {
      const connection = orm.em.getConnection();
      (connection.isConnected as jest.Mock).mockResolvedValue(false);

      const result = await service.getHealth();

      expect(result.status).toBe('error');
      expect(result.services.database).toBe('unhealthy');
    });

    it('should include system information', async () => {
      const connection = orm.em.getConnection() as unknown as MongoConnection;
      (connection.getDb().admin().ping as jest.Mock).mockResolvedValue({});

      const result = await service.getHealth();

      expect(result.system).toBeDefined();
      expect(result.system.memory).toBeDefined();
      expect(result.system.memory.used).toBeGreaterThanOrEqual(0);
      expect(result.system.memory.total).toBeGreaterThanOrEqual(0);
      expect(result.system.memory.percentage).toBeGreaterThanOrEqual(0);
      expect(result.system.cpu).toBeDefined();
      expect(result.system.cpu.usage).toBeGreaterThanOrEqual(0);
    });
  });
});


