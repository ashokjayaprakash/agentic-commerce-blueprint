import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { getAuth, PUBLIC_ORIGIN } from "./better-auth"
import { registerPublicClient, withInternalScopes } from "./poppy/ba-bridge"
import { loadClient } from "./poppy/clients"
import { PoppyHttpError } from "./poppy/session"
import { respondError, revokeEndpoint, tokenEndpoint } from "./poppy/token-endpoint"

async function readBody(req: MedusaRequest): Promise<Buffer | undefined> {
  if (req.method === "GET" || req.method === "HEAD") {
    return undefined
  }
  // A body parser that already ran leaves the stream drained; re-serialize it.
  if (req.readableEnded && req.body !== undefined) {
    if (typeof req.body === "string") {
      return Buffer.from(req.body)
    }
    const form = req.headers["content-type"]?.includes("application/x-www-form-urlencoded")
    return Buffer.from(
      form
        ? new URLSearchParams(req.body as Record<string, string>).toString()
        : JSON.stringify(req.body)
    )
  }
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(Buffer.from(chunk))
  }
  return chunks.length ? Buffer.concat(chunks) : undefined
}

// Poppy facade routes (AS-8), matched before anything reaches Better Auth.
const FACADE: Record<string, typeof tokenEndpoint> = {
  "/oauth/token": tokenEndpoint,
  "/oauth/revoke": revokeEndpoint,
}

// AS-8: register the requesting Poppy client with Better Auth (public PKCE client)
// and add the scopes BA needs for a refresh token and the user id (R4).
async function prepareAuthorize(originalUrl: string): Promise<string> {
  const [path, search = ""] = originalUrl.split("?")
  const clientId = new URLSearchParams(search).get("client_id")
  if (!clientId) return originalUrl
  try {
    await registerPublicClient(await loadClient(clientId))
  } catch {
    return originalUrl // BA answers invalid_client
  }
  const params = new URLSearchParams(withInternalScopes(search))
  // Every agent sign-in shows the sign-in and consent pages, even with a browser session: each run starts from scratch.
  if (!params.has("prompt")) params.set("prompt", "login consent")
  return `${path}?${params}`
}

// Mounted on /oauth with bodyParser disabled: /oauth/token and /oauth/revoke go
// to the Poppy facade; everything else becomes a Web Request for Better Auth
// and its Response is written back. Never calls next().
export async function oauthHandler(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction
) {
  try {
    const path = req.originalUrl.split("?")[0].replace(/\/$/, "")
    const facade = req.method === "POST" ? FACADE[path] : undefined
    if (facade) {
      const raw = await readBody(req)
      try {
        const body = await facade(req, new URLSearchParams(raw ? raw.toString() : ""))
        res.setHeader("Cache-Control", "no-store")
        res.setHeader("Pragma", "no-cache")
        res.status(200).json(body)
      } catch (error) {
        if (!(error instanceof PoppyHttpError)) throw error
        respondError(res, error)
      }
      return
    }
    const auth = await getAuth()
    let url = req.originalUrl
    if (req.method === "GET" && path === "/oauth/oauth2/authorize") {
      url = await prepareAuthorize(url)
    }
    const headers = new Headers()
    for (const [name, value] of Object.entries(req.headers)) {
      if (Array.isArray(value)) {
        value.forEach((v) => headers.append(name, v))
      } else if (value !== undefined) {
        headers.set(name, value)
      }
    }
    const body = await readBody(req)
    const request = new Request(new URL(url, PUBLIC_ORIGIN), {
      method: req.method,
      headers,
      body: body ? new Uint8Array(body) : undefined,
    })
    const response = await auth.handler(request)

    res.status(response.status)
    const cookies = response.headers.getSetCookie()
    response.headers.forEach((value, name) => {
      if (name.toLowerCase() !== "set-cookie") {
        res.setHeader(name, value)
      }
    })
    if (cookies.length) {
      res.setHeader("set-cookie", cookies)
    }
    res.end(Buffer.from(await response.arrayBuffer()))
  } catch (error) {
    next(error)
  }
}
