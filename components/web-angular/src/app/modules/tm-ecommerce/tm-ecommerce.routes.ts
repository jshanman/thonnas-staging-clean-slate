import { Routes } from '@angular/router';

// @intent Declare module-owned storefront routes without shell references.
export const TM_ECOMMERCE_ROUTES: Routes = [
  {
    path: 'tm-ecommerce',
    loadComponent: () =>
      import('./example-ui/ecommerce-demo/product-list.component').then(
        (m) => m.ProductListComponent
      )
  },
  {
    path: 'tm-ecommerce/products/:id',
    loadComponent: () =>
      import('./example-ui/ecommerce-demo/product-detail.component').then(
        (m) => m.ProductDetailComponent
      )
  },
  {
    path: 'tm-ecommerce/cart',
    loadComponent: () =>
      import('./example-ui/ecommerce-demo/cart.component').then((m) => m.CartComponent)
  },
  {
    path: 'tm-ecommerce/checkout',
    loadComponent: () =>
      import('./example-ui/ecommerce-demo/checkout.component').then(
        (m) => m.CheckoutComponent
      )
  },
  {
    path: 'tm-ecommerce/confirmation',
    loadComponent: () =>
      import('./example-ui/ecommerce-demo/confirmation.component').then(
        (m) => m.ConfirmationComponent
      )
  }
];

