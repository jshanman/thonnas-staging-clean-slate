import { TestBed } from '@angular/core/testing';
import { WindowLocationService } from './window-location.service';

describe('WindowLocationService', () => {
  let service: WindowLocationService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(WindowLocationService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('should have reload method', () => {
    expect(service.reload).toBeDefined();
  });

  it('should have setHref method', () => {
    expect(service.setHref).toBeDefined();
  });

  it('should have getHref method', () => {
    expect(service.getHref).toBeDefined();
  });

  it('should have assign method', () => {
    expect(service.assign).toBeDefined();
  });

  it('should have replace method', () => {
    expect(service.replace).toBeDefined();
  });

  // Note: Actual window.location manipulation is not tested in unit tests
  // to avoid page reloads. These behaviors are tested in E2E tests.
});



