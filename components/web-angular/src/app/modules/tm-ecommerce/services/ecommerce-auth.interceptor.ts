import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';

import { EcommerceConfig } from './ecommerce-config';
import { EcommerceSession } from './ecommerce-session';

// @intent Attach Bearer only to the ecommerce Medusa origin from thonnas-config.
export const ecommerceAuthInterceptor: HttpInterceptorFn = (req, next) => {
  const session = inject(EcommerceSession);
  const base = inject(EcommerceConfig).apiBaseUrl();
  const token = session.bearer();
  if (!token || !req.url.startsWith(base)) {
    return next(req);
  }
  return next(
    req.clone({
      setHeaders: { Authorization: `Bearer ${token}` }
    })
  );
};

