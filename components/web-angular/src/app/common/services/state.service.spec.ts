import { TestBed } from '@angular/core/testing';
import { StateService } from './state.service';

/**
 * StateService Tests - Global UI State Management
 * 
 * Tests only UI state management.
 * Auth and user state is tested in their respective module services:
 * - Auth state → AuthService tests
 * - User state → UserService tests
 */
describe('StateService', () => {
  let service: StateService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [StateService],
    });
    service = TestBed.inject(StateService);
  });

  describe('initialization', () => {
    it('should create with initial UI state', (done) => {
      service.uiState$.subscribe((state) => {
        expect(state.loading).toBe(false);
        expect(state.sidebarOpen).toBe(false);
        expect(state.theme).toBe('light');
        done();
      });
    });
  });

  describe('setLoading', () => {
    it('should set loading to true', (done) => {
      service.setLoading(true);

      service.uiState$.subscribe((state) => {
        expect(state.loading).toBe(true);
        done();
      });
    });

    it('should set loading to false', (done) => {
      service.setLoading(true);
      service.setLoading(false);

      service.uiState$.subscribe((state) => {
        expect(state.loading).toBe(false);
        done();
      });
    });
  });

  describe('sidebar management', () => {
    it('should toggle sidebar open', (done) => {
      service.toggleSidebar();

      service.uiState$.subscribe((state) => {
        expect(state.sidebarOpen).toBe(true);
        done();
      });
    });

    it('should toggle sidebar closed', (done) => {
      service.toggleSidebar();
      service.toggleSidebar();

      service.uiState$.subscribe((state) => {
        expect(state.sidebarOpen).toBe(false);
        done();
      });
    });
  });

  describe('theme management', () => {
    it('should set theme to dark', (done) => {
      service.setTheme('dark');

      service.uiState$.subscribe((state) => {
        expect(state.theme).toBe('dark');
        done();
      });
    });

    it('should set theme to light', (done) => {
      service.setTheme('dark');
      service.setTheme('light');

      service.uiState$.subscribe((state) => {
        expect(state.theme).toBe('light');
        done();
      });
    });
  });

  describe('UI state transitions', () => {
    it('should handle multiple UI state changes', (done) => {
      const states: any[] = [];

      service.uiState$.subscribe((state) => {
        states.push({ ...state });
      });

      service.setLoading(true);
      service.toggleSidebar();
      service.setTheme('dark');
      service.setLoading(false);

      const finalState = states[states.length - 1];
      expect(finalState.loading).toBe(false);
      expect(finalState.sidebarOpen).toBe(true);
      expect(finalState.theme).toBe('dark');

      done();
    });
  });
});



