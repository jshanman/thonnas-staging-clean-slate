/**
 * Pages Module
 * 
 * Top-level application pages (main, welcome, dashboard, etc.)
 * 
 * This is a module like auth and users, with its own route initializer.
 * It has a legitimate dependency on auth module - pages need authentication.
 */

console.log('[PagesModule] Pages module index.ts imported');

// Routes are now defined in app.startup.ts following Angular 17+ best practices
// No route initializer needed - using standard loadChildren pattern

// Export page components if needed elsewhere
export { MainPageComponent } from './main-page/main-page.component';
export { WelcomeComponent } from './welcome/welcome.component';
export { DashboardComponent } from './dashboard/dashboard.component';


