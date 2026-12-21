# Catalog UI states (Phase 7 / 8)

Shopper Angular and Flutter UIs are **not** in Phase 2. This spec is the contract those phases must implement. The API already returns empty pages (HTTP 200) and 404/400 JSON.

Shared API:

- List/search: `GET /store/ecommerce/products?channel={web|ios|android}&q=&page=&limit=`
- Detail: `GET /store/ecommerce/products/:id?channel=`

Retry means re-issue the same request (user control). Do not invent a separate retry endpoint.

## Product list (AC-1.3, AC-1.5, AC-1.6)

| State | When | UI |
|-------|------|----|
| Loading | Request in flight | Skeleton or spinner; previous items may stay dimmed |
| Empty | HTTP 200, `items: []`, `total: 0`, no `q` | Empty catalog copy + no error |
| Error | Network / 5xx / timeout | Error copy + **Retry** |
| Ready | HTTP 200 with items | Name, image, starting price; pagination from `page` / `limit` / `total` |

## Search (AC-2.2, AC-2.4)

| State | When | UI |
|-------|------|----|
| Loading | Search request in flight | Loading on the results region |
| Empty | HTTP 200, `items: []` for the current `q` | No-matches copy (not an error) |
| Error | Request failed | Error copy + **Retry** |
| Ready | Hits returned | Same card layout as list; paginate like list (AC-2.3) |

## Product detail (AC-3.5)

| State | When | UI |
|-------|------|----|
| Loading | Detail request in flight | Skeleton |
| Error | HTTP 404, network, 5xx | Product unavailable / could not load + **Retry** (404 may omit retry or retry once) |
| Ready | HTTP 200 | Name, description, media, type, SKUs with price and payment kind |

Channel is required. If the UI has no channel, do not call the API until one is known (`web` on Angular, `ios`/`android` on Flutter).

