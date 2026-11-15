// Prints a fresh Ed25519 signing key for the storefront's Web Bot Auth directory.
//   node scripts/gen-wba-key.mjs >> .env.local
import { generateKeyPairSync } from "node:crypto"

const { privateKey } = generateKeyPairSync("ed25519")
const der = privateKey.export({ format: "der", type: "pkcs8" })
console.log(`AGENT_WBA_SIGNING_KEY=${der.toString("base64url")}`)
