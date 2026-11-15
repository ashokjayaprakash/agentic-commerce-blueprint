import { Pool } from "pg"
import { AUTH_SCHEMA, getAuth } from "../lib/better-auth"

// Creates Better Auth's tables (separate from Medusa's) in the backend database.
// Run: pnpm exec medusa exec ./src/scripts/better-auth-migrate.ts
export default async function betterAuthMigrate() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  await pool.query(`CREATE SCHEMA IF NOT EXISTS ${AUTH_SCHEMA}`)
  await pool.end()
  const auth = await getAuth()
  const { getMigrations } = await import("better-auth/db/migration")
  const { toBeCreated, toBeAdded, runMigrations } = await getMigrations(auth.options)
  console.log(
    `better-auth: ${toBeCreated.length} tables to create, ${toBeAdded.length} to alter`
  )
  await runMigrations()
  console.log("better-auth: migrations done")
}
