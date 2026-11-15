# Voice channel (LiveKit)

Purpose: let shoppers talk to the store agent by voice (e.g. Hindi for a kirana storyline).

Template extension point: the `voice` channel in the agent registry (`agents/*.json`) and the existing agent runtime
(same tools and policy caps as web chat; voice is only a transport).

Storyline implements: a LiveKit room/worker that does speech-to-text, calls the agent runtime, and speaks the reply;
language, voice and persona tone come from `storyline.json`.

Open questions:
- LiveKit Agents: Python or Node SDK? (Node keeps one language; Python has the more mature plugin set.)
- STT/TTS providers for Hindi and other Indian languages; local vs hosted.
- How a voice session authenticates as the shopper (first-party-key vs signed-in session).
- Confirming payments by voice: spoken confirmation vs sending a card/link to the screen.
- Latency budget for tool calls during a turn.
