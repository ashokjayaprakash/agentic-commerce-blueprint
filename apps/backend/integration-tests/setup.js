/**
 * Global jest setup for integration and unit suites.
 *
 * Runs before each test module is imported, which matters for the Medusa
 * integration runner: medusaIntegrationTestRunner reads DB_HOST/DB_PORT/
 * DB_USERNAME/DB_PASSWORD at module-import time, before a spec body can set
 * them. Derive the DB_* variables from the app's DATABASE_URL so suites run
 * with the repo's .env as-is. Values are never printed.
 */
const { MetadataStorage } = require("@medusajs/framework/mikro-orm/core")
const fs = require("fs")
const path = require("path")

MetadataStorage.clear()

if (!process.env.DB_HOST) {
  const envPath = path.join(__dirname, "..", ".env")
  if (fs.existsSync(envPath)) {
    const line = fs
      .readFileSync(envPath, "utf8")
      .split(/\r?\n/)
      .find((entry) => /^DATABASE_URL="?postgres/.test(entry))
    if (line) {
      const url = new URL(line.slice("DATABASE_URL=".length).replace(/^"|"$/g, ""))
      process.env.DB_USERNAME = decodeURIComponent(url.username)
      process.env.DB_PASSWORD = decodeURIComponent(url.password)
      process.env.DB_HOST = url.hostname
      process.env.DB_PORT = url.port || "5432"
    }
  }
}
