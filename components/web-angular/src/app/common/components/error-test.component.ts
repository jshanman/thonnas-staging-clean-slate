import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';

/**
 * Error Test Component
 * 
 * This component is used ONLY for E2E testing of error reporting.
 * It provides buttons to trigger different types of errors programmatically.
 * 
 * DO NOT use in production - this is a test utility component.
 */
@Component({
  selector: 'app-error-test',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="error-test-page">
      <h1>Error Reporting Test Page</h1>
      <p>This page is for testing error reporting functionality</p>
      
      <div class="test-buttons">
        <button (click)="triggerJavaScriptError()" data-testid="trigger-js-error">
          Trigger JavaScript Error
        </button>
        
        <button (click)="triggerTypeError()" data-testid="trigger-type-error">
          Trigger TypeError
        </button>
        
        <button (click)="triggerSensitiveDataError()" data-testid="trigger-sensitive-error">
          Trigger Sensitive Data Error
        </button>
        
        <button (click)="triggerNetworkError()" data-testid="trigger-network-error">
          Trigger Network Error
        </button>
      </div>
    </div>
  `,
  styles: [`
    .error-test-page {
      padding: 2rem;
      max-width: 800px;
      margin: 0 auto;
    }
    
    h1 {
      color: #1f2937;
      margin-bottom: 0.5rem;
    }
    
    p {
      color: #6b7280;
      margin-bottom: 2rem;
    }
    
    .test-buttons {
      display: flex;
      flex-direction: column;
      gap: 1rem;
      max-width: 400px;
    }
    
    button {
      padding: 1rem;
      background-color: #3b82f6;
      color: white;
      border: none;
      border-radius: 0.375rem;
      cursor: pointer;
      font-size: 1rem;
      font-weight: 500;
      transition: background-color 0.2s;
    }
    
    button:hover {
      background-color: #2563eb;
    }
  `]
})
export class ErrorTestComponent {
  triggerJavaScriptError(): void {
    throw new Error('Test error for E2E');
  }
  
  triggerTypeError(): void {
    // This will throw a TypeError
    const obj: any = null;
    obj.property; // Cannot read property of null
  }
  
  triggerSensitiveDataError(): void {
    throw new Error('Error with email user@example.com and password: secret123');
  }
  
  triggerNetworkError(): void {
    // This will trigger a network error through the HTTP interceptor
    throw new Error('Network request failed');
  }
}



