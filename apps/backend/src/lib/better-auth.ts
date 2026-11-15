import { Pool } from "pg"

// Better Auth is ESM-only and the backend compiles to CommonJS, so it can only
// be loaded with a dynamic import() (a static import fails with TS1479).
export const PUBLIC_ORIGIN = process.env.PUBLIC_ORIGIN ?? "http://localhost:8000"
export const OAUTH_BASE_PATH = "/oauth"
export const AUTH_SCHEMA = "better_auth"
export const OAUTH_SCOPES = [
  "openid",
  "catalog.read",
  "cart.write",
  "checkout.complete",
  "profile.read",
  "offline_access",
]

async function createAuth() {
  const { betterAuth } = await import("better-auth")
  const { jwt } = await import("better-auth/plugins")
  const { oauthProvider } = await import("@better-auth/oauth-provider")

  return betterAuth({
    baseURL: PUBLIC_ORIGIN,
    basePath: OAUTH_BASE_PATH,
    secret: process.env.BETTER_AUTH_SECRET,
    trustedOrigins: [PUBLIC_ORIGIN],
    // Medusa already owns a "user" table in the public schema, so Better Auth
    // gets its own Postgres schema (created by the migration script).
    database: new Pool({
      connectionString: process.env.DATABASE_URL,
      options: `-c search_path=${AUTH_SCHEMA}`,
    }),
    emailAndPassword: { enabled: true },
    plugins: [
      jwt(),
      oauthProvider({
        loginPage: "/oauth-ui/sign-in",
        consentPage: "/oauth-ui/consent",
        scopes: OAUTH_SCOPES,
        grantTypes: ["authorization_code", "refresh_token"],
      }),
    ],
  })
}

export type BlueprintAuth = Awaited<ReturnType<typeof createAuth>>

let authPromise: Promise<BlueprintAuth> | undefined

export function getAuth(): Promise<BlueprintAuth> {
  authPromise ??= createAuth()
  return authPromise
}
