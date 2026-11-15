import { ServerOptions, cli } from "@livekit/agents"
import { fileURLToPath } from "node:url"

// The worker registers with LiveKit (LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET) and runs ./agent.ts per room.
cli.runApp(
  new ServerOptions({
    agent: fileURLToPath(new URL("./agent.ts", import.meta.url)),
    port: Number(process.env.VOICE_WORKER_PORT ?? 8081),
  }),
)
