---
name: template-or-storyline
description: Decide whether a proposed change belongs in the template, in a storyline, or as a template extension point plus a storyline implementation (TRD 3.1), and log the decision in docs/decisions.md. Use before adding any feature, adapter, channel or config.
---

# Template or storyline

Apply the rules in `docs/TRD.md` section 3.1 to the proposed change:

1. Needed by a second storyline, or touches trust, protocols, the payment interface or the agent runtime: **template**.
2. Data, copy, persona, tool configuration or a provider choice: **storyline**.
3. A new capability: the template gets an **extension point** (interface + placeholder); the implementation lives in
   the storyline until a second storyline needs it, then moves to the template.

Check first whether the extension point already exists (agent registry, payment adapter interface, MCP tool registry
in `apps/mcp`, channels, `docs/extensions/`).

## Output

- Answer: `template`, `storyline`, or `extension point + storyline implementation`.
- One paragraph of reasoning.
- Append one line to `docs/decisions.md`: `- <YYYY-MM-DD>: <change>; placement: <answer>; reason: <short>.`

## Worked examples

- Paytm for kirana: the payment adapter interface exists (`payment` in the manifest), and only kirana needs Paytm.
  Answer: storyline implementation of the existing adapter interface; move to the template when a second storyline
  uses it. The interface itself stays untouched.
- Hindi voice: voice is a new capability. Answer: extension point (the `voice` channel in the agent registry and
  `docs/extensions/voice-livekit.md`) plus storyline config for language, voice and persona. The agent runtime and
  its policy caps are unchanged.
- Change the agent's persona: persona is copy. Answer: storyline (`brand.persona` in `storyline.json`); no template
  change.
