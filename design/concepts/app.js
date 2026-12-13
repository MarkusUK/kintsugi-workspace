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
  review:'M12 2l9 4v6q-1 7-9 10-8-3-9-10V6zM8 12l3 3 5-6',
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
  terminal:'M4 5l7 7-7 7m9 0h8', code:'M7 7l-5 5 5 5m10-10 5 5-5 5M14 4l-4 16'
}
const icon = name => `<svg class="ico" aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[name]}"/></svg>`
const btn = (action,label,cls='',title='') => `<button type="button" class="${cls}" data-action="${action}" ${title?`title="${escapeText(title)}" aria-label="${escapeText(title)}"`:''}>${label}</button>`
const tool = (action,symbol,title) => btn(action,icon(symbol),'tool',title)
const logo = `<div class="logo"><svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="21" fill="currentColor"/><path d="M12 5l6 12 6 4-3 9 9 13M24 21l9-6 9 2M33 15l-1-12M21 30l-10-2-8 5" stroke="var(--bg)" stroke-width="2.3" fill="none"/></svg>Kintsugi</div>`
const studies = [
  ['Kin','Overview','金','grid','See all three sessions, pending decisions and recent work.'],
  ['Washi','Journal','和紙','book','Read through the day and filter the log by agent.'],
  ['Ai','Studio','藍','desk','Work in three panes or expand one for a closer look.'],
  ['Shu','Board','朱','board','Track work from the queue to completion.'],
  ['Matcha','Focus','抹茶','focus','Follow one conversation alongside its project notes.']
]
const agents = [
  ['Antigravity','Frontend','Running layout tests','terminal','18m'],
  ['Codex 1','Implementation','Adding bilingual stories','code','12m'],
  ['Codex 2','Reviewer','Reviewing Shrine sprites','review','4m']
]
const projects = ['Yokai Quest','Kintsugi Log','Kotoba']
const notes = ['One writer per checkout. Reviewers use a read-only snapshot.','Keep original artwork local. Only optimised sprites belong in the app.','Keep Japanese titles intact when copying between panes.']
const tasks = [
  ['Document the sprite pipeline',1,0,'Document the export sizes and naming rules for new Shrine artwork.'],
  ['Test offline startup',0,0,'Verify that the camp opens without the activity service.'],
  ['Check Shrine layout',0,1,'Test alignment on three small-screen profiles.'],
  ['Add bilingual stories',1,1,'Add English and Japanese stories for all 50 companions.'],
  ['Review Shrine sprites',2,2,'Share two new sprites with Codex 2 for this review only.'],
  ['Choose a fallback',1,2,'Use the English story when a Japanese translation is missing?'],
  ['Verify companion bundles',1,3,'Both scrolls passed. All 50 companions are present.'],
  ['Fix camp spacing',0,3,'Restored the fifth slot on narrow screens.']
]
const logs = [
  ['19:54',2,'Requested access to two Shrine sprites',0,4],
  ['19:52',1,'Verified all 50 companion bundles',0,6],
  ['19:48',0,'Adjusted spacing in the camp layout',0,7],
  ['18:32',1,'Added repository filters to the activity feed',1],
  ['17:15',2,'Reviewed Japanese reading hints',2],
  ['16:40',0,'Restored keyboard navigation in settings',1]
]
// Only explicit study controls change the theme. Page links keep it in the URL.
const startPages=['gallery','dashboard','activity','workspace','board','focus']
const branches=['fix/qa-feedback-19','main','feat/reading-hints']
const memory=notes.map((body,i)=>({body,project:0,author:agents[[2,0,1][i]][0],date:'12 Dec',pinned:i===0}))
memory.push(
  {body:'Keep summaries local. Never include raw transcripts.',project:1,author:'Codex 1',date:'11 Dec',pinned:true},
  {body:'Show reading hints only after the learner tries a card.',project:2,author:'Codex 2',date:'10 Dec',pinned:true}
)
const reviewIds=[4,5]
let concept=1, page='dashboard', selected=1, zoom=-1, filter=-1
let repo=0, reviewId=4, activityRepo=-1, compact=false, illustrated=true
const projectNotes=p=>memory.filter(m=>m.project===p).sort((a,b)=>Number(b.pinned)-Number(a.pinned))
const messages=[[],[],[]], drafts=['','','']
const readingPositions=new Map()
function rememberPanes(){
  document.querySelectorAll('.transcript[data-agent]').forEach(el=>{
    const atEnd=el.scrollHeight-el.clientHeight-el.scrollTop<2
    readingPositions.set(el.dataset.agent,{
      top:atEnd?null:el.scrollTop,
      expanded:el.querySelector('details')?.open,
      count:messages[el.dataset.agent].length
    })
  })
}
function restorePanes(){
  document.querySelectorAll('.transcript[data-agent]').forEach(el=>{
    const saved=readingPositions.get(el.dataset.agent)
    const details=el.querySelector('details')
    if(details&&saved)details.open=saved.expanded
    const count=messages[el.dataset.agent].length
    if(saved&&saved.count===count&&saved.top!==null)el.scrollTop=saved.top
    else if(count)el.scrollTop=el.scrollHeight
  })
}
const pending=()=>tasks.filter(t=>t[2]===2).length
const state=i=>i===2?(tasks[4][2]===2?'Waiting':'Ready'):'Working'
const status=i=>`<span class="status ${state(i)==='Waiting'?'wait':''}"><i></i>${state(i)}</span>`
const badge=i=>`<span class="badge a${i}">${icon(agents[i][3])}</span>`
const count=()=>pending()?`<em>${pending()}</em>`:''
const navItems=[
  ['dashboard','grid','Dashboard'],['workspace','desk','Workspace'],
  ['board','board','Task board'],['reviews','review','Reviews'],
  ['activity','log','Activity'],['memory','book','Memory']
]
const kinNav=[...navItems,['repositories','folder','Repositories'],['settings','settings','Settings']]
const nav = mini => (concept===1?kinNav:navItems).map(([key,symbol,name])=>{
  const active=key===(page==='focus'?'workspace':page)
  return btn('page:'+key,icon(symbol)+(mini?'':name+(key==='reviews'?count():'')),active?'current':'',mini?name:'')
}).join('')
const projectLinks=()=>projects.map((p,i)=>btn('project:'+i,icon('folder')+p,'folder'+(page==='project'&&i===repo?' current':''))).join('')
const head = (label,end='') => `<div class="heading"><h2>${label}</h2>${end}</div>`
const project = () => btn('project:0',icon('folder')+'Yokai Quest','plain')
const masthead = () => `<header>${logo}<nav>${nav(false)}</nav><div class="row">${tool('search','search','Search sample data')}${btn('page:reviews',icon('bell')+count(),'plain','Pending decisions')}${tool('menu','menu','Menu')}</div></header>`
const hero = (artwork,title,sub,kicker) => `<div class="hero"><div class="picture">${artwork}</div><div class="intro"><small>${kicker}</small><h1>${title}</h1><div>${sub}</div></div></div>`
function session(i,compact=false) {
  if(concept===1)return kinSession(i,compact)
  const [name,role,task,,time]=agents[i]
  return btn('focus:'+i,`${badge(i)}<span><strong>${name}</strong><span class="muted">${role}</span></span>${status(i)}
    ${compact?'':`<span class="task">${i===2&&state(i)==='Ready'?'Decision received':task}</span>
      <span class="meta">${icon('folder')}Yokai Quest <span>${icon('clock')}${time}</span>${icon('arrow')}</span>`}`,
    compact?'mini'+(page==='focus'&&selected===i?' current':''):'session a'+i)
}
const activity = (limit=logs.length,projectId=-1) => concept===1&&!prefs.log?'<p class="muted">Kintsugi Log offline · Sessions remain available</p>':logs.map(([time,i,text,p,,sid],j)=>(filter!==-1&&i!==filter)||(projectId!==-1&&p!==projectId)?'':btn('log:'+j,`<time>${time}</time>${badge(i)}<b>${sid==null?agents[i][0]:html(nameOf(sid))}</b><span>${escapeText(text)}</span><span class="repo">${projects[p]}</span>${icon('next')}`,'entry')).filter(Boolean).slice(0,limit).join('')
const decisions = () => tasks.map(([title,i,lane],j)=>lane===2?btn('task:'+j,`<span><small>${agents[i][0]} · ${j===4?'Access':'Decision'}</small><strong>${title}</strong></span>${icon('next')}`,'decision'):'').join('')||`<p>${icon('check')} All caught up.</p>`
function kinShell(body){
  return `<div class="overview"><aside>${logo}${demoTag}<nav aria-label="Main">${nav(false)}</nav>
    <div class="scope quick"><small>Projects</small>${tool('discover','plus','Add project')}</div>${projectLinks()}
    <div class="waves">${art.waves}</div><div class="profile"><span>M</span>Markus
    ${tool('search','search','Search sample data')}${tool('reset','reset','Reset demo')}</div></aside>
    <div class="content"><div class="mobile">${masthead()}</div>${body}</div></div>`
}
function dashboard(){
  return `${pageHeading('Good evening, Markus<span>.</span>','3 connected agents &nbsp; · &nbsp; '+pending()+' pending decision'+(pending()===1?'':'s'),'Saturday &nbsp; / &nbsp; 12 December 2026')}
    ${head('Agent sessions',btn(concept===1?'openDesk:0':'page:workspace','Open workspace '+icon('right'),'cta'))}
    <div class="sessions">${agents.map((_,i)=>session(i)).join('')}</div>
    <div class="lower"><section>${head('Recent activity',btn('page:activity','View log '+icon('right'),'link'))}${activity(4)}</section>
    <section>${head('Needs you '+count())}${decisions()}</section></div>`
}
const filters=()=>`<div class="filters">${['All agents',...agents.map(a=>a[0])].map((name,i)=>btn('filter:'+(i-1),name,filter===i-1?'current':'')).join('')}</div>`
function pageHeading(title,subtitle,kicker='Yokai Quest') {
  const artByTheme=[null,art.kin,art.paper,art.kin,art.shu,art.garden]
  return hero(illustrated?artByTheme[concept]:'',title,subtitle,kicker)
}
function projectPicker(active,all=false) {
  return `<select aria-label="Filter by project" id="projectPicker">${all?`<option value="-1">All projects</option>`:''}${projects.map((p,i)=>`<option value="${i}" ${i===active?'selected':''}>${p}</option>`).join('')}</select>`
}
function journal() {
  const entries=activity(logs.length,activityRepo)
  return `${pageHeading('Activity journal','Saturday, 12 December 2026','記録 &nbsp; / &nbsp; Kintsugi Log')}
    <div class="journal"><section>${head('Today',filters())}
    <div class="scope">${projectPicker(activityRepo,true)}<span class="muted">${prefs.log?'Sample sync · 19:54':'Log offline'}</span></div>
    ${entries||'<p class="empty">No activity for this combination. Try another agent or project.</p>'}</section>
    <aside>${head('In session')}${agents.map((_,i)=>session(i,true)).join('')}${head('Needs you '+count())}${decisions()}</aside></div>`
}
function sampleText(i){
  return [
    `<pre><span>PS</span> C:\\GitHub\\yokai-quest &gt; pnpm test camp\n<b> PASS </b> src/camp/geometry.test.ts    <b>✓</b> 5 slots visible\n<b> PASS </b> src/camp/assets.test.ts      <b>✓</b> 50 sprites\n<span> RUNS </span> src/camp/layout.test.ts      ▋</pre>`,
    `<div class="bubble">Check both scrolls and add the bilingual stories.</div>
    <small>Codex 1 &nbsp; · &nbsp; 19:52</small><p>All 50 companions passed the bundle checks. I’m adding the Japanese text alongside the English stories.</p>
    <details><summary>2 checks passed</summary><pre>Scroll I     25 / 25   bundled\nScroll II    25 / 25   on demand</pre></details>${tasks[5][2]===2?btn('task:5','Choose a fallback '+icon('right'),'link'):''}`,
    `<div class="bubble">Review the Shrine artwork against the working tree.</div><small>Codex 2 &nbsp; · &nbsp; 19:54</small>
    <p>The branch tip leaves out two new sprites. I need a read-only copy to check their alignment.</p>
    ${tasks[4][2]===2?`<div class="notice">2 new files · awaiting access ${btn('task:4','Inspect access','cta')}</div>`:`<p>${tasks[4][4]}</p>`}`
  ][i]
}
function pane(i){
  const [name,role]=agents[i]
  const body=sampleText(i)
  return `<article class="pane a${i}">${i===0&&page==='workspace'?`<div class="tide">${art.waves.replaceAll("shells","tide-pattern")}</div>`:""}<div class="paneTop">${badge(i)}<strong>${name}</strong><span class="muted">${role}</span>${status(i)}${page==='workspace'?tool('zoom:'+i,zoom===i?'small':'expand',zoom===i?'Restore all panes':'Maximise '+name):''}</div>
    <div class="transcript" data-agent="${i}">${body}${messages[i].map(m=>`<div class="bubble">${escapeText(m)}</div><small>Demo · saved locally in this tab</small>`).join('')}</div>
    <form data-chat="${i}"><input aria-label="Draft for ${name}" data-draft="${i}" placeholder="${i?'Message '+name:'Simulate terminal input'}…" value="${escapeText(drafts[i])}"><button class="cta" aria-label="Add sample message">${icon('send')}</button></form></article>`
}
function studio() {
  return `<div class="work">
    <div class="heading">${concept===3?tool('menu','menu','Menu'):''}<h1>Workspace</h1>${project()}<span class="muted">${icon('branch')} fix/qa-feedback-19</span>${btn('page:reviews',icon('review')+' Decisions '+count(),'plain')}</div>
    <div class="panes ${zoom===-1?'':'solo'}">${zoom===-1?[0,1,2].map(pane).join(''):pane(zoom)}</div>
    <footer>${icon('terminal')} 1 terminal &nbsp; / &nbsp; 2 chats <span>Sample sessions · Offline</span></footer></div>`
}
function board() {
  return `${pageHeading('Task board','Yokai Quest &nbsp; / &nbsp; fix/qa-feedback-19','進捗 &nbsp; / &nbsp; Project progress')}
    <div class="heading">${filters()}${btn('add',icon('plus')+' New task','cta')}</div>
    <div class="board">${['Queued','Working','Needs you','Done'].map((name,lane)=>{
      const cards=tasks.map(([title,i,state,desc],j)=>state===lane&&(filter===-1||i===filter)?btn('task:'+j,
        `<small>YQ–${84+j}</small><strong>${escapeText(title)}</strong><span>${escapeText(lane===3&&tasks[j][4]?tasks[j][4]:desc)}</span><span class="row">${badge(i)}${agents[i][0]} ${icon('arrow')}</span>`,'ticket'):'').filter(Boolean)
      return `<section>${head(name+` <em>${cards.length}</em>`)}${cards.join('')||'<p>No tasks here.</p>'}</section>`
    }).join('')}</div>`
}
function focusView(){
  return `<div class="focus"><aside>${concept===5&&illustrated?`<div class="garden">${art.garden}</div>`:''}
    ${head('Sessions')}${agents.map((_,i)=>session(i,true)).join('')}
    ${head('Project memory',btn('page:memory','View all','link'))}
    ${projectNotes(0).slice(0,3).map(m=>`<p>${icon('pin')} ${escapeText(m.body)}</p>`).join('')}</aside>
    <section>${head(['Layout tests','Bilingual stories','Shrine review'][selected],btn('page:workspace',icon('desk')+'All panes','plain'))}${pane(selected)}</section>
    <aside>${head('Needs you '+count())}${decisions()}</aside></div>`
}
function projectPage(){
  const active=repo===0
  return `${pageHeading(projects[repo],`${icon('branch')} ${branches[repo]} &nbsp; · &nbsp; ${active||desks.has(repo)?'3 sessions':'No running sessions'}`,'Project')}
    ${concept===1?repoActions(repo):''}
    ${active?head('Agent sessions',concept===1?'':btn('page:workspace','Open workspace '+icon('right'),'cta'))+`<div class="sessions">${agents.map((_,i)=>session(i)).join('')}</div>`:''}
    <div class="lower"><section>${head('Project activity',btn('history:'+repo,'View log '+icon('right'),'link'))}${activity(6,repo)}</section>
    <section>${head('Project memory',btn('memory:'+repo,'All notes','link'))}${projectNotes(repo).slice(0,3).map(noteCard).join('')}</section></div>`
}
function noteCard(m){
  const id=memory.indexOf(m)
  return `<article class="note"><div class="row"><small>${m.pinned?'Pinned':'Note'}</small>${tool('pin:'+id,'pin',m.pinned?'Unpin note':'Pin note')}</div>
    <p>${escapeText(m.body)}</p><div class="scope"><span class="muted">${m.author} · ${m.date}</span>${btn('edit:'+id,'Edit','link')}</div></article>`
}
function memoryPage(){
  return `${pageHeading('Project memory','Decisions and conventions saved for this project.','記憶 &nbsp; / &nbsp; Notes')}
    <div class="heading">${projectPicker(repo)}${btn('note',icon('plus')+' New note','cta')}</div>
    ${concept===1?memorySources():''}
    <div class="notes">${projectNotes(repo).map(noteCard).join('')}</div>`
}
function editNote(id){
  const existing=memory[id]
  show(existing?'Edit note':'New note',`<form id="note" data-id="${id}">
  <label>${projects[repo]}<textarea required maxlength="600" name="body" rows="5" placeholder="Record a decision…">${escapeText(existing?.body||'')}</textarea></label>
    <div class="actions">${btn('close','Cancel','plain')}<button class="cta">Save note</button></div></form>`)
}
function reviews(){
  const [title,agent,lane,description,outcome]=tasks[reviewId]
  const access=reviewId===4
  const list=reviewIds.map(j=>{
    const [label,i,state,,answer]=tasks[j]
    return btn('review:'+j,`<span><small>${agents[i][0]} · ${state===2?'Pending':answer}</small><strong>${label}</strong></span>${icon('next')}`,'decision'+(reviewId===j?' current':''))
  }).join('')
  return `${pageHeading('Reviews',`${pending()} pending &nbsp; · &nbsp; ${reviewIds.length-pending()} resolved`,'Yokai Quest &nbsp; / &nbsp; Inbox')}
    <div class="inbox"><section>${head('Requests')}${list}</section>
    <section class="sheet"><small>${agents[agent][0]} &nbsp; / &nbsp; ${access?'File access':'Translation decision'}</small>
    ${head(title)}<p>${description}</p>
    <dl><dt>Project</dt><dd>Yokai Quest</dd><dt>Branch</dt><dd>${branches[0]}</dd>
      ${access?`<dt>Base revision</dt><dd>main · 756808f</dd><dt>Access</dt><dd>Read-only copy for this request</dd>
      <dt>New files</dt><dd><code>assets/shrine/kitsune.webp<br>assets/shrine/tanuki.webp</code></dd><dt>Excluded</dt><dd>Original artwork and chat history</dd>`:
      `<dt>Applies to</dt><dd>Missing Japanese stories in both scrolls</dd><dt>Proposed text</dt><dd>Display the English version until the translation is ready.</dd>`}
    </dl>
    <div class="actions">${btn((concept===1?'original:':'focus:')+agent,'Open session','link')}${lane===2?btn('task:'+reviewId,'Review decision '+icon('right'),'cta'):`<strong>${icon('check')} ${outcome}</strong>`}</div></section></div>`
}
function gallery(){
  return `<div class="gallery"><small>金継ぎ &nbsp; / &nbsp; Kintsugi</small><h1>Five ways to work</h1><div>${studies.map(([name,label,jp,,desc],i)=>btn('view:'+(i+1),`<img src="${name}.jpg" alt=""><strong>0${i+1} &nbsp; ${name} · ${label}</strong><span>${desc}</span>`,'preview')).join('')}</div></div>`
}
const screens={settings:()=>settingsScreen(),repositories:()=>registry(),gallery,dashboard,activity:journal,workspace:studio,board,focus:focusView,reviews,memory:memoryPage,project:projectPage}
function layout(){
  if(concept===1&&page==='workspace')return workspace()
  const body=concept===1&&page==='board'?issueBoard():screens[page]()
  if(!concept)return body
  if(concept===1)return kinShell(body)
  if(concept===3&&page==='workspace')return `<div class="studio"><aside>${logo}${nav(true)}</aside>${body}</div>`
  return masthead()+(page==='focus'?body:`<div class="page">${body}</div>`)
}
function render() {
  rememberPanes()
  rememberSessions()
  document.body.className=`v${concept} screen-${page}${compact?' compact':''}${illustrated?'':' simple'}`
  $('#switcher').innerHTML=btn('view:0',icon('grid')+'<span>Compare</span>',concept===0?'chosen':'','Compare all designs')+
    studies.map(([name,,jp],i)=>btn('view:'+(i+1),`<b>${i+1}</b>${name}<span> ${jp}</span>`,concept===i+1?'chosen':'',`${name} · ${jp}`)).join('')+
    `<div>Offline demo ${tool('reset','reset','Reset sample data')}</div>`
  $('#stage').innerHTML=layout()
  document.querySelectorAll('nav .current, #switcher .chosen').forEach(el=>el.setAttribute('aria-current','page'))
  document.title=`Kintsugi · ${concept?studies[concept-1][0]+' / '+(kinNav.find(item=>item[0]===page)?.[2]|| (page==='project'?projects[repo]:'Focus')):'Compare designs'}`
  restorePanes()
  restoreSessions()
  $('.category .current')?.scrollIntoView({block:'nearest',inline:'nearest'})
}
function route(){
  const [theme,key,id,focusSlot]=location.hash.slice(1).split('/')
  concept=/^[0-5]$/.test(theme)?Number(theme):1
  page=concept&&Object.hasOwn(screens,key)&&key!=='gallery'?key:startPages[concept]
  const value=Number(id)
  repo=projects[value]?value:0
  activityRepo=page==='activity'&&projects[value]?value:-1
  if(page==='focus')selected=agents[value]?value:1
  if(page==='reviews')reviewId=reviewIds.includes(value)?value:reviewIds.find(j=>tasks[j][2]===2)??4
  filter=zoom=-1
  if(concept===1){
    if(page==='board')boardRepo=repo
    if(page==='settings')settingsTab=categories[value]||'General'
    if(page==='workspace'){
      activeProject=repo
      if(/^[0-2]$/.test(focusSlot))zoom=Number(focusSlot)
    }else immersive=false
  }
  modal.close()
  render()
  window.scrollTo(0,0)
}
function go(dest){
  modal.close()
  if(location.hash==='#'+dest)route()
  else location.hash=dest
}
const navigate=path=>go(concept+'/'+path)
function show(title,body) {
  modal.classList.toggle('drawer',concept===1&&page==='workspace'&&['Messages','Message','New message','Reply','Preview delivery','Working changes'].includes(title))
  modal.innerHTML=`${head(`<span id="title">${escapeText(title)}</span>`,tool('close','close','Close'))}${body}`
  if(!modal.open)modal.showModal()
  const first=modal.querySelector('input:not([type=checkbox]), textarea, .decline') || modal.querySelector('button')
  first.focus()
}
let timer
function notify(text) {
  clearTimeout(timer)
  $('#toast').textContent=text
  timer=setTimeout(()=>$('#toast').textContent='',3500)
}
function detail(j) {
  const [title,i,lane,description,result]=tasks[j]
  const access=j===4
  const files=access?`<pre>main · 756808f\nassets/shrine/kitsune.webp\nassets/shrine/tanuki.webp</pre><p>Read-only snapshot. Original artwork and chat history stay private.</p>`:''
  const actions=lane===2?`${btn('decline:'+j,'Decline','plain decline')}${btn('allow:'+j,access?'Allow once':'Use English','cta')}`:
    lane===3?'':btn('advance:'+j,lane===0?'Start task':'Mark done','cta')
  show(title,`<small>Yokai Quest · ${agents[i][0]}</small><p>${escapeText(description)}</p>${files}${result?`<p>${result}</p>`:''}
    <div class="actions">${btn((concept===1?'original:':'focus:')+i,'Open session','link')}${actions}</div><p class="muted">Simulation only. No files or messages are sent.</p>`)
}
function search(q='') {
  const results=[...(concept===1?issues.map((i,id)=>[projects[i.project]+' '+labelOf(i)+' '+i.title,'findIssue:'+id]):[]),...projects.map((p,i)=>[p,'project:'+i]),...agents.map((a,i)=>[a[0],'focus:'+i]),...tasks.flatMap((t,j)=>concept===1&&!reviewIds.includes(j)?[]:[[t[0],'task:'+j]]),...logs.map((l,j)=>[l[2],'log:'+j])]
  $('#results').innerHTML=results.filter(([s])=>s.toLowerCase().includes(q.toLowerCase())).map(([s,a])=>btn(a,escapeText(s)+icon('next'),'entryLink')).join('')||'<p>No matching results</p>'
}
function act(action){
  const [type,param]=action.split(':'), n=Number(param)
  if(type==='view')return go(n)
  if(concept===1){
    if(type==='settings')return navigate('settings')
    if(type==='focus')return navigate('workspace/0/'+n)
    if(type==='page'&&param==='workspace')return openDesk(page==='project'?repo:activeProject)
    if(type==='page'&&param==='board')return navigate('board/'+(page==='project'?repo:page==='workspace'?activeProject:boardRepo))
    if(type==='page'&&param==='memory')return navigate('memory/'+(page==='project'?repo:activeProject))
    if(projectAction(type,param)!==false||workspaceAction(type,param)!==false)return
  }
  if(type==='page')return navigate(param)
  if(['project','focus','memory'].includes(type))return navigate(type+'/'+n)
  if(type==='history')return navigate('activity/'+n)
  if(type==='review')return navigate('reviews/'+n)
  if(type==='close')return modal.open?modal.close():render()
  if(type==='menu')return show('Kintsugi',`<nav>${nav(false)}${projectLinks()}</nav>`)
  if(type==='settings')return show('Preferences',`<p>Display options for this preview.</p>
    <label class="option"><input type="checkbox" id="illustrated" ${illustrated?'checked':''}> Landscape headers</label>
    <label class="option"><input type="checkbox" id="compact" ${compact?'checked':''}> Compact activity rows</label>
    <div class="actions">${btn('close','Done','cta')}</div>`)
  if(type==='note'||type==='edit')return editNote(n)
  if(type==='pin')memory[n].pinned=!memory[n].pinned
  if(type==='reset')return show('Reset demo?',`<p>Restore the original tasks, decisions, notes, chats and preferences in this preview.</p><div class="actions">${btn('close','Cancel','plain')}${btn('reload','Reset','cta')}</div>`)
  if(type==='reload')return location.reload()

  if(type==='task')return detail(n)
  if(type==='findIssue')return issueDetail(n)
  if(type==='search'){show('Search',`<input id="query" aria-label="Search projects, agents and tasks" placeholder="Projects, agents and tasks…"><div id="results"></div>`);$('#query').focus();return search()}

  if(type==='log'){
    const [time,i,label,p,t,sid]=logs[n]
    return show(label,`<small>${projects[p]} · ${time}</small><p>${sid==null?agents[i][0]+' · '+agents[i][1]:html(nameOf(sid))}</p>${t!=null?btn('task:'+t,'Inspect task','cta'):btn('project:'+p,'Project history','link')}`)
  }
  if(type==='add')return show('New task',`<form id="new"><label>Task<input required maxlength="100" name="task" pattern=".*\\S.*"></label><label>Assign to<select name="agent">${agents.map(([name],i)=>`<option value="${i}">${name}</option>`).join('')}</select></label><button class="cta">Add to queue</button></form>`)
  if(type==='filter')filter=n
  if(type==='zoom')zoom=zoom===n?-1:n
  if(['allow','decline','advance'].includes(type)){
    const t=tasks[n]
    t[2]=t[2]===0?1:3
    t[4]=type==='decline'?'Declined':type==='allow'?(n===4?'Access allowed once':'English fallback selected'):t[2]===1?'Started':'Completed'
    logs.unshift(['Now',t[1],t[4]+' · '+t[0],0,n])
    modal.close()
    notify('Demo · '+t[4])
  }
  render()
  document.querySelector(`[data-action="${action}"]`)?.focus({preventScroll:true})
}
document.addEventListener('click',e=>{
  const button=e.target.closest('[data-action]')
  if(button)act(button.dataset.action)
})
document.addEventListener('input',e=>{
  if(e.target.id==='query')search(e.target.value)
  if(e.target.hasAttribute('data-draft'))drafts[e.target.dataset.draft]=e.target.value
})
document.addEventListener('change',e=>{
  if(e.target.id==='projectPicker'){
    if(page==='memory'||page==='board')return navigate(page+'/'+e.target.value)
    activityRepo=Number(e.target.value)
    history.replaceState(null,'','#'+concept+'/activity'+(activityRepo===-1?'':'/'+activityRepo))
    render()
    $('#projectPicker').focus()
  }
  if(e.target.id==='illustrated'||e.target.id==='compact'){
    illustrated=$('#illustrated').checked
    compact=$('#compact').checked
    render()
  }
})
document.addEventListener('submit',e=>{
  e.preventDefault()
  const form=e.target
  if(form.dataset.demo){
    const [type,id]=form.dataset.demo.split(':')
    return projectForm(type,Number(id),Object.fromEntries(new FormData(form)))
  }
  if(form.id==='note'){
    const body=form.elements.body.value.trim()
    if(!body)return form.elements.body.focus()
    const item=memory[Number(form.dataset.id)]
    const fields={body,author:'Markus',date:'Now'}
    if(item)Object.assign(item,fields)
    else memory.unshift({...fields,project:repo,pinned:false})
    modal.close()
    render()
    notify('Note saved for this preview')
    return
  }
  if(form.id==='new'){
    const data=new FormData(form)
    tasks.push([data.get('task').trim(),Number(data.get('agent')),0,'Added to the sample board.'])
    modal.close()
    filter=-1
    render()
    notify('Task queued')
  }else{
    const i=form.dataset.chat
    if(!drafts[i].trim())return
    messages[i].push(drafts[i])
    drafts[i]=''
    render()
    document.querySelector(`[data-draft="${i}"]`).focus()
    notify('Demo only · No message or command sent')
  }
})
document.addEventListener('keydown',e=>{
  if(concept===1){
    if(modal.open||page!=='workspace')return
    if(e.key==='Escape'&&zoom!==-1)return act('max:'+zoom)
    if(e.key==='Escape'&&immersive)return act('immerse')
    if(e.altKey&&e.shiftKey&&e.code==='KeyI'){e.preventDefault();act('immerse')}
    return
  }
  if(e.key==='Escape'&&!modal.open&&zoom!==-1)return act('zoom:'+zoom)
  if(modal.open||e.altKey||e.ctrlKey||e.metaKey||e.target.matches('input,select,textarea'))return
  if(/^[0-5]$/.test(e.key))act('view:'+e.key)

})
window.addEventListener('hashchange',route)
document.addEventListener('DOMContentLoaded',route)
