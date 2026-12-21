/**
 * Global UI State
 * 
 * Manages application-wide UI concerns.
 * Module-specific state (auth, user, etc.) should be managed within their respective modules.
 */
export interface UiState {
  loading: boolean;
  sidebarOpen: boolean;
  theme: 'light' | 'dark';
}


