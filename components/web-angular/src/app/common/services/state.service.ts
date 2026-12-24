import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { UiState } from './state.models';

/**
 * StateService - Global UI State Management
 * 
 * Manages application-wide UI concerns only.
 * Module-specific state (auth, user, etc.) is managed within respective modules:
 * - Auth state → AuthService
 * - User state → UserService
 */
@Injectable({
  providedIn: 'root'
})
export class StateService {
  private uiStateSubject = new BehaviorSubject<UiState>({
    loading: false,
    sidebarOpen: false,
    theme: 'light'
  });

  public uiState$ = this.uiStateSubject.asObservable();

  // UI state actions
  setLoading(loading: boolean): void {
    const currentState = this.uiStateSubject.value;
    this.uiStateSubject.next({ ...currentState, loading });
  }

  toggleSidebar(): void {
    const currentState = this.uiStateSubject.value;
    this.uiStateSubject.next({
      ...currentState,
      sidebarOpen: !currentState.sidebarOpen
    });
  }

  setTheme(theme: 'light' | 'dark'): void {
    const currentState = this.uiStateSubject.value;
    this.uiStateSubject.next({ ...currentState, theme });
  }
}




