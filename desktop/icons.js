const $ = selector => document.querySelector(selector)
const modal = $('dialog')
const escapeText = s => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const icons = {
  mail:'M2 5h20v14H2zM2 6l10 8L22 6',
  settings:'M3 7h4m4 0h10M3 17h10m4 0h4M7 4h4v6H7zM13 14h4v6h-4z',
  grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  desk:'M2 4h20v16H2zM2 11h20m-10 0v9',
  folder:'M2 6V4h8l3 3h9v13H2z',
  log:'M3 12h4l3-8 4 16 3-8h4',
  book:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  right:'M5 12h14m-6-6 6 6-6 6', arrow:'M5 19 19 5M6 5h13v13',
  next:'M9 6l6 6-6 6', close:'M5 5l14 14M5 19 19 5', plus:'M4 12h16M12 4v16',
  expand:'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6',
  small:'M9 3v6H3m12-6v6h6M9 21v-6H3m12 6v-6h6',
  clock:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2',
  branch:'M6 3v13m3 3a3 3 0 1 1-6 0 3 3 0 1 1 6 0M21 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0m-3 3q0 7-10 7',
  search:'M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0m-2 6 6 6',
  send:'M12 19V5m-6 6 6-6 6 6', check:'M4 12l5 5L20 6',
  board:'M3 4h18v16H3zM9 4v16M15 4v16', reset:'M3 11a9 9 0 1 1 2 7M3 4v7h7',
  menu:'M3 6h18M3 12h18M3 18h18', pin:'M8 3h8l-1 7 4 4v1H5v-1l4-4zM12 15v7',
  focus:'M12 2a10 10 0 1 1 0 20 10 10 0 1 1 0-20M12 8a4 4 0 1 1 0 8 4 4 0 1 1 0-8',
  bell:'M3 17h18q-2-3-2-7a7 7 0 0 0-14 0q0 4-2 7m7 3q2 3 4 0',
  alert:'M12 3 2 20h20zM12 9v5m0 3.5h.01',
  terminal:'M4 5l7 7-7 7m9 0h8', code:'M7 7l-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
  mic:'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3M5 11a7 7 0 0 0 14 0M12 18v3m-4 0h8',
  power:'M12 3v8M18.36 6.64a9 9 0 1 1-12.73 0',
  image:'M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6M9 9.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0',
  more:'M6 12a1 1 0 1 0-.01 0M12 12a1 1 0 1 0-.01 0M18 12a1 1 0 1 0-.01 0',
  copy:'M9 9h11v11H9zM5 15H4V4h11v1'
}
const icon = name => `<svg class="ico" aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[name]}"/></svg>`
const btn = (action,label,cls='',title='') => `<button type="button" class="${cls}" data-action="${action}" ${title?`title="${escapeText(title)}" aria-label="${escapeText(title)}"`:''}>${label}</button>`
const tool = (action,symbol,title) => btn(action,icon(symbol),'tool',title)
const logo = `<div class="logo"><svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="21" fill="currentColor"/><path d="M12 5l6 12 6 4-3 9 9 13M24 21l9-6 9 2M33 15l-1-12M21 30l-10-2-8 5" stroke="var(--bg)" stroke-width="2.3" fill="none"/></svg>Kintsugi</div>`
