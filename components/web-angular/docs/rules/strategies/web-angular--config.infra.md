# Strategy Implementation: config.infra

**Component/Module:** web-angular  
**Strategy:** `config.infra`  
**Category:** config  
**Purpose:** Infrastructure endpoint definitions and URL derivations

---

## Shared Strategy Reference

This strategy implements the cross-component **thonnas-infra** system. For full documentation on:
- Endpoint structure (internal/external)
- The `{{url ...}}` Handlebars helper
- Environment overrides
- Module inheritance

**See:** [config.thonnas-infra](../../../../architecture-thonnas/docs/rules/strategies/config.thonnas-infra.md)

---

## web-angular Specific Implementation

### Component-Level Infra

```json
// components/web-angular/thonnas-infra.json
{
  "endpoints": {
    "internal": {
      "default": {
        "protocol": "http",
        "host": "web-angular",
        "port": 80
      }
    },
    "external": {
      "default": {
        "protocol": "https",
        "host": "app.example.com",
        "port": 443
      }
    }
  },
  "derivations": {
    "WEB_ANGULAR_PUBLIC_ORIGIN": {
      "source": "{{url endpoints.external.default}}",
      "description": "Public origin URL."
    }
  },
  "environments": {
    "development": {
      "external": {
        "default": {
          "protocol": "http",
          "host": "localhost",
          "port": 4200
        }
      }
    },
    "local": {
      "external": {
        "default": {
          "protocol": "http",
          "host": "localhost",
          "port": 4200
        }
      }
    }
  }
}
```

### Module-Level Infra

Module infra files inherit endpoints from the component:

```json
// src/app/modules/tm-auth/thonnas-infra.json
{
  "derivations": {
    "TM_AUTH_OAUTH_CALLBACK_URL": {
      "source": "{{url endpoints.external.default}}/auth/callback",
      "description": "OAuth callback URL."
    }
  }
}
```

### Key Points for web-angular

1. **External endpoints must use localhost** for development/local environments (browser can't resolve Docker hostnames)
2. **Port 4200** is the default Angular dev server port
3. **CORS origins** derive from external endpoints

---

## Related Strategies

- [config.env](./web-angular--config.env.md) - Environment configuration
- [config.generator](./web-angular--config.generator.md) - Module config generator
- [config.thonnas-infra](../../../../architecture-thonnas/docs/rules/strategies/config.thonnas-infra.md) - Shared strategy

---

