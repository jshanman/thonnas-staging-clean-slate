import { TestBed } from '@angular/core/testing';
import { ConfigService } from './config.service';

describe('ConfigService', () => {
  let service: ConfigService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [ConfigService]
    });
    service = TestBed.inject(ConfigService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  describe('config property', () => {
    it('should expose environment configuration', () => {
      expect(service.config).toBeDefined();
      expect(service.config.type).toBeDefined();
      expect(service.config.ecommerce?.apiBaseUrl).toBeDefined();
    });

    it('should provide access to core app config', () => {
      expect(service.config.version).toBe('dev');
      expect(service.config.production).toBe(false);
      expect(service.config.ecommerce?.apiBaseUrl).toContain('localhost:9000');
    });

    it('should provide access to module-specific config', () => {
      expect(service.config.ecommerce).toBeDefined();
      expect(service.config.ecommerce.host).toBeDefined();
      expect(service.config.ecommerce.channel).toBe('web');
    });

    it('should allow type-safe access', () => {
      const apiUrl: string = service.config.ecommerce?.apiBaseUrl || '';
      const isDebug: boolean = service.config.enableDebugTools;

      expect(apiUrl).toBeDefined();
      expect(isDebug).toBeDefined();
    });
  });
});

