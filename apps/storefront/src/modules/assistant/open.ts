export type OpenAssistant = { prompt?: string; product?: { handle: string; title: string } }
export const openAssistant = (detail: OpenAssistant = {}) =>
  window.dispatchEvent(new CustomEvent<OpenAssistant>("assistant:open", { detail }))
