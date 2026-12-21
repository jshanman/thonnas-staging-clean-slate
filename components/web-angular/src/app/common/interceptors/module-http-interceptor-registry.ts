import { HttpEvent, HttpHandlerFn, HttpInterceptorFn, HttpRequest } from '@angular/common/http';
import { Observable } from 'rxjs';

interface ModuleHttpInterceptorRegistration {
  id: string;
  interceptor: HttpInterceptorFn;
}

// @intent Let modules register HTTP interceptors without shell imports.
export class ModuleHttpInterceptorRegistryService {
  private static readonly interceptors = new Map<string, HttpInterceptorFn>();

  static registerInterceptor(registration: ModuleHttpInterceptorRegistration): void {
    if (this.interceptors.has(registration.id)) {
      return;
    }

    this.interceptors.set(registration.id, registration.interceptor);
  }

  static getInterceptors(): readonly HttpInterceptorFn[] {
    return Array.from(this.interceptors.values());
  }

  static clearForTests(): void {
    this.interceptors.clear();
  }
}

// @intent Run module-owned HTTP interceptors through shell-owned HTTP wiring.
export const moduleHttpInterceptorBridge: HttpInterceptorFn = (req, next) => {
  const interceptors = ModuleHttpInterceptorRegistryService.getInterceptors();

  return interceptors.reduceRight<HttpHandlerFn>(
    (chain, interceptor) => {
      return (request: HttpRequest<unknown>): Observable<HttpEvent<unknown>> => interceptor(request, chain);
    },
    next
  )(req);
};

