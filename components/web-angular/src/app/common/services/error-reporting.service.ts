import { Injectable } from '@angular/core';

/**
 * Client error reporting hook. With marketplace reporting modules removed,
 * submissions are intentionally no-ops so HTTP and UI flows stay intact.
 */
@Injectable({
  providedIn: 'root'
})
export class ErrorReportingService {
  reportError(_error: Error, _context?: Record<string, unknown>): void {
    // Deliberately empty — restore a reporting integration via a module if needed.
  }
}

