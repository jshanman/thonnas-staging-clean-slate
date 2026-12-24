## 0.1.33

- Fixed the publishable-key bypass for `/store/ecommerce/*`: `medusa-config.ts` loaded
  `src/skip-store-pk-for-ecommerce.ts` via a bare `require()` whose return value was discarded,
  which Medusa's build step silently tree-shook out of the compiled
  `.medusa/server/medusa-config.js` — so the monkeypatch that exempts the public ecommerce catalog
  from Medusa's default `x-publishable-api-key` requirement never actually ran, and every
  `/store/ecommerce/*` request (as documented in `docs/after-install.md`) failed with
  `Publishable API key required`. Replaced with a side-effect `import`, which has defined
  module-evaluation semantics and is never eliminated by the bundler.

