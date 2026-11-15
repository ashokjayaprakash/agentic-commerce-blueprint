import { defineAgent, llm, voice, type JobContext } from "@livekit/agents"
import { RoomEvent } from "@livekit/rtc-node"
import { z } from "zod"
import { config, reply, storyline } from "./config.js"
import {
  Counter,
  newState,
  type KcState,
  type LineArg,
  type Match,
  type ToolEvent,
  type RestockRun,
  type ToolName,
} from "./counter.js"
import { buildModels } from "./models.js"
import { toDisplay } from "./display.js"
import { matchPhrase, type PhraseAction } from "./phrases.js"

const TOPIC_EVENTS = "kc.events"
const TOPIC_UI = "kc.ui"

const money = (minor: number, currency: string) =>
  new Intl.NumberFormat(storyline.region.locale, {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(minor / 100)

const instructions = `${storyline.brand.persona}

Tools: for any item the shopper names or asks about, call check_stock first (never guess stock or price).
- resolution "ok": check_stock has already added it to the bill (added_to_bill: true). Do not call update_cart for it; just say the item and the bill total.
- not_found present (e.g. ["sunrise"]): we do not carry that brand. Say so ("Sunrise illa") and offer the matches with prices; add nothing until the shopper picks one (then accept_offer).
- resolution "choice": read out the options in the order returned (they are numbered 1, 2, 3 on screen), short name and price, and ask which one. Do not add anything yet.
- resolution "out": say it is not available and offer the substitute with its price. Do not add anything yet.
- When an offer is open (a substitute or a choice) and the shopper agrees or picks one, call accept_offer (which = "substitute", or the option number 1-3). One sentence can do both: "okay, then Chakra Gold tea" means accept_offer and check_stock for the tea.
- resolution "none": say "Sorry, puriyala. Item name sollunga."
The shopper may speak Tamil script: always pass the item to check_stock in English letters as in the catalog (for example "Aashirvaad atta 5 kg").
qty is the number of items asked for (1 if not said), never a weight or size.
Say the bill total only as the latest bill_total from a tool result; never add prices up yourself. Use only variant_id values returned by tools. Quote prices only from tool results. Never say an item was added unless a tool result says so. Keep the reply to one or two short sentences.`

const lineSchema = z.object({
  variant_id: z.string(),
  quantity: z.number().int().min(0),
})

const buildTools = (
  counter: Counter,
  acceptOffer: (which: string) => Promise<unknown>,
  showBill: () => Promise<unknown>,
): llm.ToolContextLike<KcState> => {
  const run = (name: ToolName) => async (args: Record<string, unknown>) =>
    counter.invoke(name, args)
  return {
    check_stock: llm.tool({
      description:
        "Look up an item the shopper named: ok (in stock), choice (pick one of up to 3), or out (with a substitute).",
      parameters: z.object({
        item: z.string(),
        qty: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe(
            "How many packs the shopper wants (1 unless they say a count like 'two'). Never the size: for '5 kg' atta the qty is 1.",
          ),
      }),
      execute: run("check_stock"),
    }),
    create_cart: llm.tool({
      description: "Start the bill, optionally with first lines.",
      parameters: z.object({ items: z.array(lineSchema).optional() }),
      execute: run("create_cart"),
    }),
    update_cart: llm.tool({
      description:
        "Add, change or remove bill lines: sets each variant's quantity (0 removes it). Creates the bill if none.",
      parameters: z.object({ items: z.array(lineSchema) }),
      execute: run("update_cart"),
    }),
    get_cart: llm.tool({
      description: "Show the bill and its total.",
      execute: run("get_cart"),
    }),
    show_bill_qr: llm.tool({
      description:
        "The shopper asked for the bill: show the UPI QR for the bill total on the counter. The customer pays on their phone; nobody else confirms.",
      execute: async () => showBill(),
    }),
    log_lost_sale: llm.tool({
      description:
        "Record a sale lost because the item was out of stock. check_stock already does this for out items.",
      parameters: z.object({
        variant_id: z.string(),
        text: z.string(),
        qty: z.number().int().min(1),
        substitute_variant_id: z.string().optional(),
      }),
      execute: run("log_lost_sale"),
    }),
    get_forecast: llm.tool({
      description:
        "Days of stock left and sales trend, for one variant or the store.",
      parameters: z.object({ variant_id: z.string().optional() }),
      execute: run("get_forecast"),
    }),
    accept_offer: llm.tool({
      description:
        "Add the open offer to the bill: the substitute offered for an out-of-stock item, or option 1-3 of a choice.",
      parameters: z.object({
        which: z.string().describe('"substitute", or the option number "1", "2" or "3"'),
      }),
      execute: async ({ which }) => acceptOffer(which),
    }),
    approve_restock: llm.tool({
      description:
        "Approve the proposed restock order when the owner says yes (Aamaa); pass what they said.",
      parameters: z.object({ utterance: z.string().optional() }),
      execute: run("approve_restock"),
    }),
  }
}

/** The persona and tools, with the phrase matcher run before the LLM sees a voice turn. */
class CounterAgent extends voice.Agent<KcState> {
  constructor(
    tools: llm.ToolContextLike<KcState>,
    private readonly handlePhrase: (text: string) => Promise<boolean>,
    private readonly onSpoken: (text: string) => void,
  ) {
    super({ instructions, tools })
  }

  /** Speak as usual, and hand the full reply text on as soon as it is generated (before it finishes playing). */
  override async ttsNode(
    text: ReadableStream<string> | AsyncIterable<string>,
    modelSettings: voice.ModelSettings,
  ) {
    const source =
      text instanceof ReadableStream
        ? text
        : new ReadableStream<string>({
            async start(out) {
              for await (const chunk of text) out.enqueue(chunk)
              out.close()
            },
          })
    let reply = ""
    const tap = new TransformStream<string, string>({
      transform: (chunk, out) => {
        reply += chunk
        out.enqueue(chunk)
      },
      flush: () => this.onSpoken(reply),
    })
    return voice.Agent.default.ttsNode(this, source.pipeThrough(tap), modelSettings)
  }

  override async onUserTurnCompleted(
    _chatCtx: llm.ChatContext,
    newMessage: llm.ChatMessage,
  ) {
    const said = (newMessage.textContent ?? "").trim()
    // The Gemma clip is transcribed after the release; a commit before it lands is an empty turn.
    if (!said) throw new voice.StopResponse()
    if (await this.handlePhrase(said)) throw new voice.StopResponse()
  }
}

export default defineAgent({
  entry: async (ctx: JobContext) => {
    await ctx.connect()
    const room = ctx.room
    const state = newState()
    const encoder = new TextEncoder()
    const publishData = (topic: string, payload: unknown) =>
      room.localParticipant?.publishData(
        encoder.encode(JSON.stringify(payload)),
        { topic, reliable: true },
      )
    const counter = new Counter(
      state,
      (event: ToolEvent) => void publishData(TOPIC_EVENTS, event),
    )

    const models = buildModels()
    let handlePhrase: (text: string) => Promise<boolean> = async () => false
    let acceptOffer: (which: string) => Promise<unknown> = async () => ({ error: "no offer" })
    /** Bill by voice: the page closes the bill into a checkout and shows the UPI QR (phrase "bill pannu" or the model). */
    const showBill = async () => {
      await counter.invoke("get_cart", {})
      const n = state.cartView?.lines.length ?? 0
      if (n) void publishData(TOPIC_EVENTS, { type: "checkout", total: state.cartView?.total ?? 0 })
      return n ? { qr_shown: true, items: n, bill_total: counter.billTotal() } : { error: "The bill is empty." }
    }
    const agent = new CounterAgent(
      buildTools(counter, (which) => acceptOffer(which), () => showBill()),
      (text) => handlePhrase(text),
      (text) => {
        // Screen text: the reply romanised to Tanglish for the page; the voice keeps the Tamil script.
        const original = text.trim()
        if (original)
          void toDisplay(original).then((shown) =>
            publishData(TOPIC_EVENTS, { type: "display", original, text: shown }),
          )
      },
    )
    const session = new voice.AgentSession<KcState>({
      stt: models.stt,
      llm: models.llm,
      tts: models.tts,
      userData: state,
      // Sarvam: its VAD signals (flush_signal on the STT) end the shopper's turn, so the mic stays open and the
      // conversation is hands-free. The local Gemma STT has no such signal and is typed-only.
      turnHandling: {
        turnDetection: models.tts ? "stt" : "manual",
        // A counter has pauses and the agent's own voice in the room: wait before replying and only stop talking
        // for real speech (storyline voice.turn).
        endpointing: { minDelay: storyline.voice.turn.endpointingMs },
        interruption: { minDuration: storyline.voice.turn.interruptMinMs, minWords: storyline.voice.turn.interruptMinWords },
      },
    })

    const remember = async (role: "user" | "system", text: string) => {
      const chatCtx = agent.chatCtx.copy()
      chatCtx.addMessage({ role, content: text })
      await agent.updateChatCtx(chatCtx)
    }

    const addLine = async (match: Match) => {
      const have =
        state.cartView?.lines.find((l) => l.variant_id === match.variant_id)
          ?.quantity ?? 0
      const items: LineArg[] = [
        { variant_id: match.variant_id, quantity: have + state.lastQty },
      ]
      return counter.invoke("update_cart", { items })
    }

    acceptOffer = async (which: string) => {
      const n = Number(which)
      const match = Number.isInteger(n) && n >= 1 ? state.choice?.[n - 1] : state.substitute
      if (!match) return { error: "No open offer to accept." }
      state.substitute = undefined
      state.choice = undefined
      await addLine(match)
      return { added: match.short ?? match.title, bill_total: counter.billTotal() }
    }

    /** Publish the active run on kc.events so the page can show it. */
    let lastRun: RestockRun | undefined
    const publishRestock = async (runId = lastRun?.run_id) => {
      if (!runId) return
      lastRun = await counter.get_restock(runId)
      void publishData(TOPIC_EVENTS, { type: "restock", run: lastRun })
      return lastRun
    }

    /** Poll a started run; at awaiting_approval publish it and read the summary out. */
    const watchRestock = async (runId: string) => {
      for (let i = 0; i < 100 && state.restock?.runId === runId; i++) {
        await new Promise((r) => setTimeout(r, 1500))
        const run = await publishRestock(runId).catch(() => undefined)
        if (!run || state.restock?.runId !== runId) return
        if (run.status === "awaiting_approval") {
          state.restock.awaiting = true
          if (run.summary_speech) session.say(run.summary_speech)
          return
        }
        if (run.status === "placed" || run.status === "cancelled") {
          state.restock = undefined // placed from the page's button, cancelled or failed
          return
        }
      }
    }

    /** Run a matched phrase through the tools and reply from the result. */
    const act = async (
      action: PhraseAction,
      said: string,
    ): Promise<string> => {
      const total = () =>
        state.cartView
          ? money(state.cartView.total, state.cartView.currency)
          : ""
      switch (action.kind) {
        case "bill": {
          await showBill()
          const n = state.cartView?.lines.length ?? 0
          return n ? reply("bill", { n, total: total() }) : reply("billEmpty")
        }
        case "remove": {
          const last = state.cartView?.lines.at(-1)
          if (!last) return reply("billEmpty")
          await counter.invoke("update_cart", {
            items: [{ variant_id: last.variant_id, quantity: 0 }],
          })
          return reply("removed", { item: last.title, total: total() })
        }
        case "approve": {
          const done = (await counter.invoke("approve_restock", {
            utterance: said,
          })) as {
            error?: string
            total?: number
            purchase_orders?: unknown[]
          }
          if (done.error) return reply("approveFailed", { error: done.error })
          void publishRestock()
          return reply("approved", { n: done.purchase_orders?.length ?? 0, total: Math.round(done.total ?? 0) })
        }
        case "decline":
          state.substitute = undefined
          state.choice = undefined
          return reply("declined")
        case "accept":
        case "pick":
          state.substitute = undefined
          state.choice = undefined
          await addLine(action.match)
          return reply("added", { item: action.match.short ?? action.match.title, total: total() })
      }
    }

    /** Phrase matching before the LLM (K7). True when the utterance was handled and replied to. */
    handlePhrase = async (text: string): Promise<boolean> => {
      const action = matchPhrase(text, state)
      if (!action) return false
      session.say(await act(action, text))
      return true
    }

    await session.start({
      agent,
      room,
      inputOptions: {
        textInputCallback: async (sess, ev) => {
          sess.interrupt()
          if (await handlePhrase(ev.text)) return
          sess.generateReply({ userInput: ev.text })
        },
      },
      // Show reply text at once, not paced to the speech, so the screen does not lag behind.
      outputOptions: { audioEnabled: !!models.tts, syncTranscription: false },
    })

    // Tell the page who speaks: with Bulbul on the session it must keep its browser voice silent.
    if (models.tts) publishData(TOPIC_EVENTS, { type: "stage", stage: config.stage })
    // Also as a lasting attribute, so a page that subscribes late still sees the stage.
    await room.localParticipant?.setAttributes({ "kc.stage": config.stage }).catch(() => undefined)

    // The conversation opens with the greeting from the storyline.
    if (models.tts) session.say(storyline.voice.greeting)

    // Page controls on kc.ui: end of the conversation, restock and payment notes go into the chat context.
    room.on(RoomEvent.DataReceived, (payload, _participant, _kind, topic) => {
      if (topic !== TOPIC_UI) return
      let msg: { type?: string; action?: string; text?: string; run_id?: string }
      try {
        msg = JSON.parse(new TextDecoder().decode(payload)) as typeof msg
      } catch {
        return
      }
      if (msg.type !== "ui" || !msg.action) return
      if (msg.action === "restock_started" && msg.run_id) {
        state.restock = { runId: msg.run_id, awaiting: false }
        void watchRestock(msg.run_id)
      } else if (msg.action === "restock_placed") state.restock = undefined
      else if (msg.action === "end") {
        // End of the conversation: say goodbye, then tell the page it can switch the mic off and disconnect.
        void (async () => {
          if (models.tts) {
            session.interrupt()
            await session.say(storyline.voice.goodbye).waitForPlayout().catch(() => undefined)
          }
          publishData(TOPIC_EVENTS, { type: "ended" })
        })()
      } else if (msg.action === "paid" || msg.action === "new_bill") {
        // The checkout was completed (or abandoned) from the page: the next item starts a fresh bill.
        state.cart = state.cartView = state.checkout = undefined
        state.substitute = state.choice = undefined
        if (msg.action === "new_bill") state.restock = undefined
        void remember("system", msg.text ?? `Owner action: ${msg.action}`)
      } else void remember("system", msg.text ?? `Owner action: ${msg.action}`)
    })
  },
})
