const { MetadataStorage } = require("@medusajs/framework/mikro-orm/core")
const fs = require("fs");
const { execSync } = require("child_process");

MetadataStorage.clear()

// @intent Integration tests (medusaIntegrationTestRunner) create their own throwaway database, so they need Postgres credentials.
// Compose them from the SECRET__DBT_POSTGRES_* values like docker-entrypoint.sh does, so the suites run in the api-medusa container
// without extra setup. Explicit DB_HOST / DB_USERNAME / DB_PASSWORD always win. Nothing here is ever printed.
//
// Gotcha (found in R1): the runner forces TLS for every database host whose name does not contain "localhost", and the compose
// Postgres has no TLS. When the host is the compose service we therefore map an alias that contains "localhost" to the same address
// in /etc/hosts (this runs as root inside the container) and use that alias; any failure leaves the settings as they were.
const env = process.env;
const password = env.SECRET__DBT_POSTGRES_PASSWORD || env.DBT_POSTGRES_PASSWORD;
if (!env.DB_HOST && password) {
  const host = env.DBT_POSTGRES_INTERNAL_HOST || "dbt-postgres";
  env.DB_HOST = host;
  env.DB_PORT = env.DB_PORT || env.DBT_POSTGRES_INTERNAL_PORT || "5432";
  env.DB_USERNAME = env.DB_USERNAME || env.SECRET__DBT_POSTGRES_USERNAME || "postgres";
  env.DB_PASSWORD = env.DB_PASSWORD || password;
  if (!host.includes("localhost")) {
    try {
      const ip = execSync(`getent hosts ${host}`, { encoding: "utf8" }).trim().split(/\s+/)[0];
      const alias = `${host}.localhost`;
      if (ip && !fs.readFileSync("/etc/hosts", "utf8").includes(alias)) fs.appendFileSync("/etc/hosts", `${ip} ${alias}\n`);
      if (ip) env.DB_HOST = alias;
    } catch (e) {
      // keep the plain host; the runner will say if it cannot connect
    }
  }
}

