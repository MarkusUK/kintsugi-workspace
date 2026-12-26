'use strict'
// Agent-to-agent messages and Kin MCP tools are owned by the host process so desktop,
// tray mode, and remote devices share the exact same inboxes and shared Memory.
const hasTools=(w,id)=>w.connected&&/^(codex(?: · .*)?|claude|agy)$/.test(w.providers[id])
kin.onToast?.(message=>{ if(message) toast(message) })
