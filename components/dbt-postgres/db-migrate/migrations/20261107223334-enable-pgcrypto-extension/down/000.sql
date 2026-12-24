-- @intent Postgres migration template (down)

-- @intent Reverse the pgcrypto enablement from up/000.sql
DROP EXTENSION IF EXISTS pgcrypto;

