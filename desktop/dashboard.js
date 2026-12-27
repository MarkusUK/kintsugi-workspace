'use strict'
const h = value => escapeText(String(value ?? ''))
const pages = {
  dashboard:['grid','Dashboard'], workspace:['desk','Workspace'], activity:['log','Activity'],
  repositories:['folder','Repositories'], board:['board','Task board'],
  memory:['book','Memory'], settings:['settings','Settings']
}
const features = {}
const labels = { codex:'Codex', claude:'Claude', antigravity:'Antigravity', gemini:'Gemini', other:'Other' }
const label = a => Object.hasOwn(labels,a) ? labels[a] : a
const day = stamp => new Date(stamp).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'})
const clock = stamp => new Date(stamp).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',hour12:false})
const today = () => day(Date.now())
const keyOf = r => r.repoPath ? r.repoPath.replaceAll('/','\\').replace(/\\+$/,'').toLowerCase() : 'repo:'+String(r.repo||r.name).toLowerCase()
const option = (value, text, selected) => `<option value="${h(value)}" ${value===selected?'selected':''}>${h(text)}</option>`
const titleRow = (name, actions='') => `<div class="heading"><h2>${name}</h2><div class="row">${actions}</div></div>`
const button = (type,text,symbol,cls='plain') => btn(type,(symbol?icon(symbol):'')+text,cls)
const projectName = dir => dir.split(/[\\/]/).filter(Boolean).pop() || dir
let logRepos=[], appVersion=''
let data={entries:[],repos:[]}, page='dashboard', selected='', agent='', query='', expanded=false, pinned=false
let online=false, errorMessage='', updated, refreshing=false, again=false, saving=false
let showEmpty=true, showAllProjects=false, repoQuery='', repoFilter='all', settingsTab='', toastTimer, syncTimer, fingerprint=''
const PROJECT_LIMIT=5
const openIds = new Set()
const repo = () => data.repos.find(r=>keyOf(r)===selected)
const visibleRepos = () => data.repos.filter(r=>r.count || r.added || isProjectPinned(r) || workspaceFor(r.repoPath) || showEmpty || keyOf(r)===selected)
function orderedRepos(){
  const repos=[...visibleRepos()]
  const seen=new Set(repos.map(r=>keyOf(r)))
  for(const w of teams.values()){
    if(w.kind==='terminal')continue
    const tp=teamProject(w)
    if(!tp)continue
    const key=keyOf(tp)
    if(!seen.has(key)){seen.add(key);repos.push({...tp,count:0})}
  }
  const pinnedKeys=pinnedProjectKeys()
  const pinOrder=r=>{
    const idx=pinnedKeys.indexOf(keyOf(r))
    return idx===-1?Number.MAX_SAFE_INTEGER:idx
  }
  const rank=r=>{
    const open=!!workspaceFor(r.repoPath)
    const pin=pinOrder(r)!==Number.MAX_SAFE_INTEGER
    if(open&&pin)return 0
    if(open)return 1
    if(pin)return 2
    return 3
  }
  return repos.map((r,i)=>({r,i,tier:rank(r),pin:pinOrder(r)}))
    .sort((a,b)=>a.tier-b.tier||a.pin-b.pin||a.i-b.i)
    .map(x=>x.r)
}
function toast(message){
  clearTimeout(toastTimer)
  $('#toast').textContent=message
  toastTimer=setTimeout(()=>$('#toast').textContent='',3800)
}
function show(title,body){
  modal.innerHTML=`${titleRow(`<span id="dialog-title">${h(title)}</span>`,tool('close','close','Close'))}${body}<p role="alert" id="formError"></p>`
  if(!modal.open) modal.showModal()
  modal.querySelector('input:not([type=hidden]),textarea,select')?.focus()
}
let confirmQueue=Promise.resolve()
function confirmDialog({title,detail='',path='',badge='',preview='',previewNote='',accept='Confirm',secondary='',secondaryTone='danger',cancel='Cancel',tone='cta',icon:symbol='alert',focusAccept=false}){
  const run=()=>new Promise(resolve=>{
    const box=$('#confirmDialog')
    const hasSecondary=!!secondary
    let settled=false
    const done=choice=>{
      if(settled)return
      settled=true
      box.oncancel=null
      box.onclick=null
      if(box.open)box.close()
      resolve(hasSecondary?choice:choice==='accept')
    }
    const danger=tone==='danger'
    const secClass=secondaryTone==='danger'?'dangerBtn':'plain'
    box.className='kinConfirm'+(danger?' dangerTone':'')
    box.innerHTML=`<div class="confirmHead">
      <span class="confirmIcon${danger?' dangerIcon':''}">${icon(icons[symbol]?symbol:'alert')}</span>
      <div class="confirmTitleWrap"><h2 id="confirm-title">${h(title)}</h2>${badge?`<span class="confirmBadge">${h(badge)}</span>`:''}</div>
      <button type="button" class="tool confirmDismiss" data-confirm="cancel" title="Close" aria-label="Close">${icon('close')}</button>
    </div>
    ${path?`<div class="confirmPath">${h(path)}</div>`:''}
    ${detail?`<p class="confirmDetail">${h(detail)}</p>`:''}
    ${preview?`<div class="confirmPreviewWrap"><pre class="confirmPreview">${h(preview)}</pre>${previewNote?`<div class="confirmPreviewNote">${h(previewNote)}</div>`:''}</div>`:''}
    <div class="actions confirmActions${hasSecondary?' hasSecondary':''}">
      <button type="button" class="plain confirmCancel" data-confirm="cancel">${h(cancel)}</button>
      ${hasSecondary?`<button type="button" class="${secClass}" data-confirm="secondary">${h(secondary)}</button>`:''}
      <button type="button" class="${danger?'dangerBtn':'cta'}" data-confirm="accept">${h(accept)}</button>
    </div>`
    box.onclick=event=>{
      const target=event.target.closest('[data-confirm]')
      if(!target)return
      event.stopPropagation()
      done(target.dataset.confirm)
    }
    box.oncancel=event=>{event.preventDefault();done('cancel')}
    if(!box.open)box.showModal()
    box.querySelector(focusAccept?'[data-confirm="accept"]':'[data-confirm="cancel"]')?.focus()
  })
  const next=confirmQueue.then(run,run)
  confirmQueue=next.catch(()=>{})
  return next
}
kin.onConfirm(options=>{
  confirmDialog(options).then(result=>{
    kin.confirmResult(options.key,result)
    if((result===false||result==='cancel')&&page==='workspace'&&team)focusPane(team.active)
  })
})
function report(error){
  const message=String(error.message||error).replace(/^Error invoking remote method '[^']+': Error: /,'')
  if(modal.open) $('#formError').textContent=message
  else toast(message)
}
function scheduleRefresh(){
  clearTimeout(syncTimer)
  syncTimer=setTimeout(refresh,250)
}
async function refresh(){
  if(refreshing){again=true;return}
  refreshing=true
  const previous=online
  try {
    const snapshot=await kin.list()
    const signature=snapshot.etag
      ? `${snapshot.etag}|${snapshot.managed}`
      : JSON.stringify([snapshot.entries,snapshot.repos,snapshot.settings,snapshot.scanStatus,snapshot.managed])
    online=true
    updated=new Date()
    errorMessage=''
    if(signature!==fingerprint||!previous){
      // Preserve individual checkouts even when an older Log server merged names.
      const index=new Map(snapshot.repos.map(r=>[keyOf(r),{...r,count:0}]))
      for(const entry of snapshot.entries){
        const key=keyOf(entry)
        if(!index.has(key))index.set(key,{name:entry.repo,repoPath:entry.repoPath,branch:entry.branch,count:0})
        index.get(key).count++
      }
      logRepos=[...index.values()]
      data={...snapshot,repos:withFolders(logRepos)}
      fingerprint=signature
      const tp=teamProject()
      if(selected&&!repo()&&page!=='project'&&!(tp&&selected===keyOf(tp)))selected=''
      if(previous&&((page==='settings'&&$('#settingsForm'))||page==='memory'))sidebar()
      else render()
    }else updateConnection()
  }catch(error){
    online=false
    errorMessage=String(error.message||error)
    if(previous||!$('aside nav'))render()
  }finally{
    refreshing=false
    if(again){again=false;scheduleRefresh()}
  }
}
async function change(action,payload,message){
  if(saving)return
  saving=true
  try{
    await kin.change(action,payload)
    modal.close()
    if(action==='settings')fingerprint=''
    await refresh()
    if(action==='settings')render() // Reflect normalized scan settings.
    toast(message)
  }finally{saving=false}
}
function logStatus(){
  return online?(data.managed?'Managed by Workspace':'Connected to an external Log service'):'Waiting for Log'
}
function updateConnection(){
  if($('#logStatus'))$('#logStatus').textContent=logStatus()
  if($('#logAddress'))$('#logAddress').textContent=data.address||''
  if($('#logFolder'))$('#logFolder').textContent=data.dataDir||''
  const node=$('#connection')
  if(!node)return
  node.classList.toggle('offline',!online)
  node.innerHTML=`<i></i> ${online?'Log connected':'Log offline'}`
  node.title=online?`${logStatus()}${updated?' · '+clock(updated):''}`:errorMessage||'Log offline'
}

function renderShortcuts(){
  const box=$('.shortcuts')
  if(!box)return
  const repos=orderedRepos()
  const total=repos.length
  const limited=!showAllProjects&&total>PROJECT_LIMIT
  const shortcuts=limited?repos.slice(0,PROJECT_LIMIT):repos
  const rows=shortcuts.map(r=>{
    const index=data.repos.indexOf(r)
    const key=keyOf(r)
    const isPinned=isProjectPinned(r)
    const duplicate=repos.some(other=>other!==r&&other.name===r.name)
    const parent=r.repoPath?.split(/[\\/]/).at(-2)||'History'
    const w=workspaceFor(r.repoPath)
    const openAction=index>=0?'repo:'+index:w?'resume:'+w.id:''
    const open=btn(openAction,icon('folder')+'<span>'+h(r.name+(duplicate?' · '+parent:''))+'</span>','projectName',r.repoPath||r.name)
    const pinBtn=btn('pinProject:'+encodeURIComponent(key),icon('pin'),'tool pinProject'+(isPinned?' isPinned':''),isPinned?'Unpin '+r.name:'Pin '+r.name)
    const count=w?.alive?.filter(Boolean).length||0
    const attn=w&&typeof isWorkspaceNeedingAttention==='function'&&isWorkspaceNeedingAttention(w)
    const working=!attn&&w&&isWorkspaceWorking(w)
    const status=count?' · '+count+' running terminal'+(count===1?'':'s')+(attn?' · Input needed':working?' · Working':''):''
    const title=(w?'Return to workspace for ':'Open workspace for ')+r.name+status
    const startAction=w?'resume:'+w.id:index>=0?'launch:'+index:''
    const start=r.repoPath&&startAction?btn(startAction,icon('desk'),'tool launchWorkspace'+(count?' liveWorkspace':'')+(attn?' needsAttention':working?' working':''),title):''
    return '<div class="shortcut'+(key===selected?' current':'')+(w?' openWorkspace':'')+(isPinned?' pinnedProject':'')+'">'+open+pinBtn+start+'</div>'
  }).join('')
  const toggle=total>PROJECT_LIMIT?btn('toggleProjects',showAllProjects?'Show less':'Show more ('+(total-PROJECT_LIMIT)+')','moreProjects'):''
  box.innerHTML=rows+toggle
}
function refreshWorkspaceIndicators(){
  renderShortcuts()
}
const shell=$('#shell')
shell.classList.toggle('collapsed',localStorage.getItem('kin.sidebarCollapsed')==='true')
function toggleSidebar(){
  const collapsed=shell.classList.toggle('collapsed')
  try{localStorage.setItem('kin.sidebarCollapsed',String(collapsed))}
  catch{toast('Could not save sidebar preference.')}
  sidebar()
  if(page==='workspace'&&team)focusPane(team.active)
  else $('aside [data-action=toggleSidebar]')?.focus({preventScroll:true})
}
function sidebar(){
  const collapsed=shell.classList.contains('collapsed')
  $('aside').innerHTML=`<div class="sidebarHead">${logo}${tool('toggleSidebar','menu',collapsed?'Show sidebar':'Collapse sidebar')}</div>
    <nav>${Object.entries(pages).map(([id,[symbol,name]])=>
    btn('page:'+id,icon(symbol)+'<span>'+name+'</span>',id===page?'current':'',collapsed?name:'')).join('')}</nav>
    <div class="projects"><small>Projects</small>
    ${tool('addProject','plus','Add local project')}</div>
    <div class="shortcuts"></div>
    <div class="sidebarFoot versionStrip">
      <div id="connection" class="status" role="status"></div>
      <div class="versionLabel"><b class="brandName">Kintsugi</b> <span>v${h(appVersion)}</span></div>
    </div>`
  updateConnection()
  renderShortcuts()
}
function hero(title,subtitle,kicker){
  return `<div class="hero"><div class="picture">${art.kin}</div><div class="intro"><small>${kicker}</small><h1>${title}</h1><p>${subtitle}</p></div></div>`
}
const badge = a => {
  const id=['antigravity','codex','gemini','claude'].indexOf(a)
  return `<span class="badge a${id}">${icon(['terminal','code','focus','book'][id]||'log')}</span>`
}
function dashboard(){
  const now=new Date()
  const greeting=now.getHours()<12?'morning':now.getHours()<18?'afternoon':'evening'
  const recent=data.entries.slice(0,6)
  const active=data.repos.filter(r=>r.count).length
  const byAgent=new Map()
  for(const e of data.entries)byAgent.set(e.agent,(byAgent.get(e.agent)||0)+1)
  const summaries=[['Activity today',data.entries.filter(e=>day(e.timestamp)===today()).length,'log','today'],
    ['Total entries',data.entries.length,'book','all'],['Repositories',data.repos.length,'folder','page:repositories']]
  return hero(`Good ${greeting}<span>.</span>`,`${active} project${active===1?'':'s'} with logged work · ${byAgent.size} agent${byAgent.size===1?'':'s'} in history`,
    now.toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric',year:'numeric'}))+
    titleRow('Overview',button('new','Log entry','plus')+
      `<div class="quickTermSplit">${button('quickTerminal:PowerShell','New terminal','terminal','quickTermCta')}${btn('quickTermMenu','▾','tool quickTermCaret','Choose terminal shell')}</div>`+
      button('addWorkspace','Open workspace','desk','cta'))+
    `<div class="metrics">${summaries.map(([name,n,s,a])=>btn(a,`${icon(s)}<span>${name}</span><b>${n}</b>${icon('arrow')}`)).join('')}</div>
    <div class="lower dashLower"><section class="dashCard">${titleRow('Recent activity',button('all','View log '+icon('right'),null,'link'))}
    ${recent.map(e=>btn('entry:'+data.entries.indexOf(e),`${badge(e.agent)}<span><strong>${h(e.title)}</strong><span class="muted">${h(e.repo)} · ${h(label(e.agent))} ${h(e.model)}</span></span><time>${day(e.timestamp)===today()?clock(e.timestamp):day(e.timestamp)}</time>${icon('next')}`,'entryLink')).join('')||emptyState()}</section>
    <div class="dashSide"><section class="dashCard">${titleRow('Workspaces')}${teams.size?[...teams.values()].map(w=>{
      const count=w.alive.filter(Boolean).length
      const isTerm=w.kind==='terminal'
      const title=isTerm?w.shellName:projectName(w.cwd)
      const attn=typeof isWorkspaceNeedingAttention==='function'&&isWorkspaceNeedingAttention(w)
      const working=!attn&&isWorkspaceWorking(w)
      return btn('resume:'+w.id,`<strong>${h(title)}${isTerm?' <span class="termTag">Terminal</span>':''}</strong><span class="repoStatus${count?' running':''}${attn?' needsAttention':working?' working':''}">${count} terminal${count===1?'':'s'} running${attn?' · Input needed':''}</span><span class="choicePath">${h(w.cwd)}</span>`,'hint'+(isTerm?' terminalHint':' liveHint'))
    }).join(''):(()=>{
      let saved=[]
      try{
        const raw=kinStore.get('kin.lastSession.v1')
        const parsed=Array.isArray(raw)?raw:JSON.parse(raw||'[]')
        if(Array.isArray(parsed))saved=parsed.filter(x=>x&&x.cwd&&Array.isArray(x.providers)&&x.providers.length)
      }catch{}
      const reopen=saved.length?`<div class="reopenCard"><div class="reopenInfo"><strong>Reopen last workspace${saved.length===1?'':'s'} (${saved.length})</strong><span class="muted">${h(saved.map(s=>`${projectName(s.cwd)} (${s.providers.length})`).join(' · '))}</span></div><div class="row">${button('reopenLast','Reopen with resume','reset','cta')}${btn('clearLastSession','Dismiss','link')}</div></div>`:''
      return reopen+btn('page:workspace','Choose a project to start a workspace.','hint')
    })()}</section>
    <section class="dashCard">${titleRow('By agent')}${[...byAgent].sort((a,b)=>b[1]-a[1]).map(([a,n])=>btn('agent:'+encodeURIComponent(a),`${badge(a)}<span>${h(label(a))}</span><em>${n}</em>`,'agentRow')).join('')||'<p class="muted">No logged agents yet.</p>'}</section></div></div>`
}
function emptyState(){
  if(!online)return '<p class="empty">No cached entries. Check the Log service or retry.</p>'
  return !data.entries.length?`<div class="empty">No entries yet. Run <code>klog</code> after your next task or record one here.${button('new','Log first entry','plus','link')}</div>`:
    `<div class="empty">No matching entries.${btn('all','Clear filters','link')}</div>`
}
let dayOnly=false
function activity(){
  const list=[...new Set(data.entries.map(e=>e.agent))]
  const picker=repo()
  const tp=teamProject()
  const workspaceOption=!picker&&tp&&selected===keyOf(tp)?option(selected,tp.repoPath,selected):''
  return titleRow('Activity journal',button('new','Log entry','plus','cta'))+
    `<div class="pageToolbar activityToolbar">
      <div class="controls activityControls">
        <div class="repoSearchWrap">${icon('search')}<input type="search" placeholder="Search work, branches, files…" aria-label="Search activity" value="${h(query)}"></div>
        <select id="repo" aria-label="Repository">${option('','All repositories')}${workspaceOption}${visibleRepos().map(r=>option(keyOf(r),r.name+(data.repos.some(o=>o!==r&&o.name===r.name)?' · '+r.repoPath:''),selected)).join('')}</select>
        <select id="agent" aria-label="Agent">${option('','All agents')}${list.map(a=>option(a,label(a),agent)).join('')}</select>
      </div>
      <div class="row filters repoFilterPills">${button('day','Today','clock',dayOnly?'current':'')}${button('pinned','Pinned','pin',pinned?'current':'')}${btn('expand',expanded?'Collapse all':'Expand all','plain')}${btn('all','Clear filters','link')}<span id="matches" class="repoSummary"></span></div>
    </div>
    ${picker?`<div class="scope projectSummaryBar"><div class="repoMetaGroup"><span class="repoCardIcon">${icon('folder')}</span><span class="repoCardPath">${h(picker.repoPath||picker.name)}</span>${picker.branch?`<span class="repoBranchPill">${icon('branch')}<span>${h(picker.branch)}</span></span>`:''}</div>${picker.repoPath?button('launch:'+data.repos.indexOf(picker),'Open workspace','desk','plain repoOpenBtn'):''}</div>`:''}
    <div id="timeline"></div>`
}
function detail(e,index=data.entries.indexOf(e)){
  const md=DOMPurify.sanitize(marked.parse(String(e.summary||'')),{ALLOWED_TAGS:['p','b','strong','i','em','ul','ol','li','pre','code','br','blockquote','h2','h3','h4','del'],ALLOWED_ATTR:[]})
  const list=(name,items)=>Array.isArray(items)&&items.length?`<details><summary>${name} · ${items.length}</summary><pre>${items.map(h).join('\n')}</pre></details>`:''
  return `<div class="detail"><div class="muted">${[e.model,e.branch,e.repoPath,e.source,e.durationSec!=null?e.durationSec+'s':''].filter(Boolean).map(h).join(' · ')}</div>
    <div class="markdown">${md}</div>${list('Changed files',e.filesChanged)}${list('Commands',e.commands)}${list('Tags',e.tags)}
    ${e.note?`<p class="notice">${h(e.note)}</p>`:''}
    <div class="row">${button('pin:'+index,e.pinned?'Unpin':'Pin','pin')}${button('note:'+index,'Note','book')}${btn('copy:'+index,'Copy summary')}${btn('remove:'+index,'Delete','danger')}</div></div>`
}
function timeline(){
  const target=$('#timeline')
  if(!target)return
  const idxMap=new Map(data.entries.map((e,i)=>[e,i]))
  const q=query.toLowerCase()
  const rows=data.entries.filter(e=>(!selected||keyOf(e)===selected)&&(!agent||e.agent===agent)&&(!pinned||e.pinned)&&
    (!dayOnly||day(e.timestamp)===today())&&(!q||[e.title,e.summary,e.repo,e.repoPath,e.branch,e.agent,e.model,e.note,e.tags,e.filesChanged,e.commands].join(' ').toLowerCase().includes(q)))
  let group=''
  $('#matches').textContent=rows.length+' entries'
  target.innerHTML=rows.map(e=>{
    const index=idxMap.get(e)
    const date=day(e.timestamp)
    const header=date===group?'':`<small>${date===today()?'Today':h(date)}</small>`
    group=date
    const open=expanded||openIds.has(e.id)
    return `${header}<article><button class="headingLine" aria-expanded="${open}" data-action="toggle:${index}">
      <time title="${h(e.timestamp)}">${clock(e.timestamp)}</time>${badge(e.agent)}<b>${h(label(e.agent))}</b><span class="muted">${h(e.repo)}</span>
      <strong>${e.pinned?icon('pin'):''} ${h(e.title)}</strong><span class="result ${e.status==='success'?'good':''}">${h(e.status)}</span>${icon('next')}</button>${open?detail(e,index):''}</article>`
  }).join('')||emptyState()
}
function filteredRepositories(){
  const q=repoQuery.trim().toLowerCase()
  return orderedRepos().filter(r=>{
    if(repoFilter==='running'&&!workspaceFor(r.repoPath))return false
    if(repoFilter==='pinned'&&!isProjectPinned(r))return false
    if(!q)return true
    return [r.name,r.repoPath,r.branch].join(' ').toLowerCase().includes(q)
  })
}
function renderRepoCards(){
  const repos=filteredRepositories()
  if(!repos.length){
    return `<div class="empty repoEmpty">${repoQuery||repoFilter!=='all'
      ? `No repositories match your current filter.${btn('repoReset','Reset filters','link')}`
      : `No repositories discovered yet. Add a folder or configure scan directories in Settings.`}</div>`
  }
  return repos.map(r=>{
    const index=data.repos.indexOf(r)
    const key=keyOf(r)
    const isPinned=isProjectPinned(r)
    const w=workspaceFor(r.repoPath)
    const count=w?.alive?.filter(Boolean).length||0
    const working=w&&isWorkspaceWorking(w)
    const status=w
      ? `<span class="repoStatus${count?' running':''}${working?' working':''}">${count?count+' terminal'+(count===1?'':'s')+' running':'Open · exited'}</span>`
      : ''
    const open=w
      ? btn('resume:'+w.id,icon('desk')+'Return to workspace','cta repoOpenBtn')
      : r.repoPath
        ? btn('launch:'+index,icon('desk')+'Open workspace','plain repoOpenBtn')
        : ''
    const pinBtn=btn('pinProject:'+encodeURIComponent(key),icon('pin'),'tool repoPinBtn'+(isPinned?' isPinned':''),isPinned?'Unpin '+r.name:'Pin '+r.name)
    const branchHtml=r.branch?`<span class="repoBranchPill">${icon('branch')}<span>${h(r.branch)}</span></span>`:''
    const entriesHtml=`<span class="repoEntriesPill">${r.count} entr${r.count===1?'y':'ies'}</span>`
    return `<article class="registry repoCard${w?' isRunning':''}${isPinned?' isPinned':''}">
      <div class="repoCardHead">
        <button type="button" class="repoCardMain" data-action="${index>=0?'repo:'+index:(w?'resume:'+w.id:'')}">
          <span class="repoCardIcon">${icon('folder')}</span>
          <span class="repoCardTitle">
            <strong>${h(r.name)}</strong>
            ${status}
          </span>
        </button>
        ${pinBtn}
      </div>
      <div class="repoCardPath" title="${h(r.repoPath||'History only')}">${h(r.repoPath||'History only')}</div>
      <div class="repoCardFoot">
        <div class="repoMetaGroup">${branchHtml}${entriesHtml}</div>
        ${open}
      </div>
    </article>`
  }).join('')
}
function updateRepoGrid(){
  const grid=$('#repoGrid')
  if(!grid)return
  grid.innerHTML=renderRepoCards()
  const countEl=$('#repoMatchCount')
  if(countEl){
    const shown=filteredRepositories().length
    countEl.textContent=`Showing ${shown} of ${data.repos.length}`
  }
}
function repositories(){
  const runningCount=[...teams.values()].filter(w=>w.kind!=='terminal').length
  const pinnedCount=visibleRepos().filter(r=>isProjectPinned(r)).length
  if((repoFilter==='running'&&!runningCount)||(repoFilter==='pinned'&&!pinnedCount))repoFilter='all'
  const shown=filteredRepositories().length
  return titleRow('Repositories',
      button('page:settings','Scan folders','settings','plain')+
      button('scan','Rescan','reset','plain')+
      button('addProject','Add folder','plus','cta'))+
    `<div class="repoToolbar">
      <div class="repoSearchWrap">${icon('search')}<input type="search" id="repoSearch" placeholder="Search repositories, paths, or branches…" aria-label="Search repositories" value="${h(repoQuery)}"></div>
      <div class="row repoFilterPills">
        ${btn('repoFilter:all','All','plain'+(repoFilter==='all'?' current':''))}
        ${runningCount?btn('repoFilter:running',`Running (${runningCount})`,'plain'+(repoFilter==='running'?' current':'')):''}
        ${pinnedCount?btn('repoFilter:pinned',`Pinned (${pinnedCount})`,'plain'+(repoFilter==='pinned'?' current':'')):''}
        ${btn('empty',showEmpty?'Hide empty':'Show empty','plain'+(showEmpty?'':' current'))}
      </div>
      <span class="muted repoSummary" id="repoMatchCount">Showing ${shown} of ${data.repos.length} · ${data.scanStatus?.discoveredCount??0} discovered</span>
    </div>
    <div id="repoGrid" class="repoGrid">${renderRepoCards()}</div>`
}
let background={}
function trayHint(){
  if(background.trayError)return background.trayError
  return background.runInTray?
    'Closing the window keeps Log available. Open Kin or quit from the gold tray icon. Running shells require confirmation.':
    'Closing the window quits Kin. Agents can still log offline with klog.'
}
function loginHint(){
  return background.runInTray?'At sign-in, start quietly in the tray.':'At sign-in, show the dashboard.'
}
function awakeHint(){
  if(!background.keepAwakeWhileRunning)return 'Windows manages sleep normally even while workspaces are open.'
  if(background.awakeActive)return `Active now (${background.runningSessions||1} running session${background.runningSessions===1?'':'s'}) — Windows will stay awake while your monitor can still turn off.`
  return 'Prevents Windows from sleeping while any workspace or terminal is running (your monitor can still turn off).'
}
async function changeBackground(input){
  const controls=document.querySelectorAll('[data-background]')
  controls.forEach(el=>el.disabled=true)
  try{
    background=await kin.background(input.dataset.background,input.checked)
    toast('Windows preferences saved')
  }finally{
    for(const el of controls){
      el.disabled=false
      el.checked=background[el.dataset.background]
    }
    if($('#trayHint'))$('#trayHint').textContent=trayHint()
    if($('#loginHint'))$('#loginHint').textContent=loginHint()
    if($('#awakeHint'))$('#awakeHint').textContent=awakeHint()
  }
}
function settings(){
  const s=data.settings
  const isRemote=!!window.__KIN_REMOTE__
  const remoteHost=window.kinRemote?.host
  const tabs=isRemote
    ? [['remote','desk','Remote session'],['repos','folder','Repositories']]
    : [
        ['general','settings','General'],
        ...(window.renderRemoteAccessPanel?[['remote','desk','Remote Access']]:[]),
        ...(window.renderWhisperPanel?[['voice','mic','Voice & Whisper']]:[])
      ]
  const validTab=tabs.some(([id])=>id===settingsTab)?settingsTab:tabs[0][0]
  settingsTab=validTab

  const repoDiscoveryCard=`<section class="panel settingsCard"><h2>Repository discovery</h2>${s?`
    <form id="settingsForm"><p>Choose parent folders here. Open workspace will list the projects inside them.</p>
    <label>Scan folders · one per line<textarea name="scanDirs" rows="3">${h(s.scanDirs.join('\n'))}</textarea></label>
    ${data.scanStatus?.dirStatus?.length?`<div class="scanDirChips">${data.scanStatus.dirStatus.map(d=>`<span class="popStatusTag${d.exists?'':' warn'}">${h(d.path)} · ${d.exists?d.foundCount+' found':'Unavailable'}</span>`).join('')}</div>`:''}
    <label>Scan depth<select name="scanDepth">${[1,2,3].map(n=>option(n,n,s.scanDepth)).join('')}</select></label>
    <label class="settingsCheck"><input type="checkbox" name="autoScan" ${s.autoScan?'checked':''}> Discover on startup and rescan</label>
    <label class="settingsCheck"><input type="checkbox" name="onlyGitRepos" ${s.onlyGitRepos?'checked':''}> Git repositories only</label>
    <div class="settingsSubmitRow"><button class="cta">Save and rescan</button></div></form>`:'<p>Connect to Log to configure discovery.</p>'}</section>`

  const windowsCard=`<section class="panel windows settingsCard"><h2>Windows</h2>
    <label class="settingsCheck"><input type="checkbox" data-background="runInTray" ${background.runInTray?'checked':''}> Run in system tray</label>
    <p id="trayHint">${h(trayHint())}</p>
    <label class="settingsCheck"><input type="checkbox" data-background="startWithWindows" ${background.startWithWindows?'checked':''}> Start with Windows</label>
    <p id="loginHint">${loginHint()}</p>
    <label class="settingsCheck"><input type="checkbox" data-background="keepAwakeWhileRunning" ${background.keepAwakeWhileRunning!==false?'checked':''}> Keep PC awake while workspaces are running</label>
    <p id="awakeHint">${h(awakeHint())}</p>
    <div class="settingsDivider"></div>
    <h2>Kintsugi Log</h2>
    <div class="settingsGroup">
      <div class="settingsRow"><span>Status</span><strong id="logStatus">${h(logStatus())}</strong></div>
      <div class="settingsRow"><span>Agent setup</span><span class="muted">Run <code>npm run setup</code> to verify CLI hooks</span></div>
    </div>
    <details class="logDetails"><summary>Technical details</summary>
    <p>The local address lets klog and MCP send entries from other terminals on this PC.</p>
    <code id="logAddress">${h(data.address)}</code><br><code id="logFolder">${h(data.dataDir)}</code></details>
    <div class="row settingsFooterRow">${btn('refresh','Check connection','plain')}${btn('quit','Quit Kintsugi','danger')}</div></section>`

  const remoteSessionCard=`<section class="panel settingsCard">
    <div class="remoteHead"><div><h2>Remote session</h2><p class="muted">Connected to your PC over Kintsugi Remote.</p></div>
    <span class="remoteStatusPill ok">${h(remoteHost?.label||'Remote PC')}</span></div>
    <div class="settingsGroup">
      <div class="settingsRow"><span>Host computer</span><strong>${h(remoteHost?.label||'Remote PC')}</strong></div>
      <div class="settingsRow"><span>Remote accent</span><span class="popStatusTag accent">${h(remoteHost?.accent||'jade')}</span></div>
      <div class="settingsRow"><span>Kintsugi Log</span><span id="logStatus">${h(logStatus())}</span></div>
    </div>
    <details class="logDetails"><summary>Technical details</summary>
    <p>Manage Tailscale, paired devices, Remote themes, Windows tray, and Local Whisper directly in Settings on your PC desktop.</p>
    <code id="logAddress">${h(data.address)}</code><br><code id="logFolder">${h(data.dataDir)}</code></details>
    <div class="row settingsFooterRow">${btn('refresh','Check connection','plain')}<button type="button" class="dangerBtn" data-action="remoteLogout">Sign out of this device</button></div>
  </section>`

  let bodyHtml=''
  if(isRemote){
    bodyHtml=validTab==='repos'
      ? `<div class="settingsSingle">${repoDiscoveryCard}</div>`
      : `<div class="settingsSingle">${remoteSessionCard}</div>`
  }else if(validTab==='remote'&&window.renderRemoteAccessPanel){
    bodyHtml=`<div class="settingsSingle">${window.renderRemoteAccessPanel()}</div>`
  }else if(validTab==='voice'&&window.renderWhisperPanel){
    bodyHtml=`<div class="settingsSingle">${window.renderWhisperPanel()}</div>`
  }else{
    bodyHtml=`<div class="settings">${repoDiscoveryCard}${windowsCard}</div>`
  }

  return titleRow('Settings')+
    `<div class="settingsTabs" role="tablist" aria-label="Settings sections">${tabs.map(([id,sym,name])=>
      `<button type="button" role="tab" aria-selected="${id===validTab}" class="settingsTabBtn${id===validTab?' active':''}" data-action="settingsTab:${id}">${icon(sym)}<span>${h(name)}</span></button>`
    ).join('')}</div>`+bodyHtml
}
function render(){
  if(page==='workspace')return sidebar()
  const input=$('main input[type=search]')
  const cursor=document.activeElement===input&&input?[input.selectionStart,input.selectionEnd]:null
  sidebar()
  const banner=online?'':`<div class="warning">${h(errorMessage||'Connecting to Kintsugi Log…')}${btn('refresh','Retry')}</div>`
  const content=features[page]?.view || {dashboard,activity,repositories,settings}[page]
  $('main').innerHTML=banner+content()
  timeline()
  if(cursor&&(page==='activity'||page==='repositories')){
    const box=$('main input[type=search]')
    if(box){
      box.focus({preventScroll:true})
      box.setSelectionRange(...cursor)
    }
  }
}
function navigate(id,filtered=false){
  if(id==='workspace'){
    const target=team||teams.values().next().value
    return target?resume(target):launch()
  }
  modal.close()
  leaveWorkspace()
  if(id==='activity'&&!filtered&&features[page])return journal(project===inbox?'':projectKey(project))
  if(id!=='project'&&features[id]&&!features[page])setProject(repo()||teamProject())
  page=id
  if(page==='board')openIssueBoard()
  render()
  window.scrollTo(0,0)
}
function journal(key='',author='',todayFilter=false){
  selected=key; agent=author; dayOnly=todayFilter; pinned=false; query=''; expanded=false
  openIds.clear()
  navigate('activity',true)
}
function manual(){
  const r=repo()
  show('Log entry',`<form id="manual"><div class="pair"><label>Repository<input name="repo" required value="${h(r?.name)}" list="repos"></label>
    <datalist id="repos">${data.repos.map(v=>option(v.name,v.name)).join('')}</datalist>
    <label>Branch<input name="branch" value="${h(r?.branch)}"></label>
    <label>Agent<select name="agent">${Object.entries(labels).map(([a,l])=>option(a,l)).join('')}</select></label><label>Model<input name="model"></label></div>
    <label>Title<input name="title" maxlength="200" required></label><label>Markdown summary<textarea name="summary" rows="4" required></textarea></label>
    <label>Changed files · comma separated<input name="files"></label>
    <label>Outcome<select name="status">${['success','partial','error','info'].map(v=>option(v,v)).join('')}</select></label>
    <button class="cta">Save entry</button></form>`)
}
async function action(value,button){
  const [type,arg]=value.split(':')
  const e=data.entries[Number(arg)]
  if(type==='quit')return kin.quit()
  if(type==='remoteLogout')return window.kinRemote?.logout()
  if(type==='toggleSidebar')return toggleSidebar()
  if(type==='page')return navigate(arg)
  if(type==='all')return journal()
  if(type==='today')return journal('','',true)
  if(type==='agent')return journal('',decodeURIComponent(arg))
  if(type==='repo')return openProject(data.repos[arg])
  if(type==='pinProject')return toggleProjectPin(decodeURIComponent(arg))
  if(type==='toggleProjects'){showAllProjects=!showAllProjects;return renderShortcuts()}
  if(type==='addProject')return addProject()
  if(type==='entry'){journal(page==='project'?selected:'');openIds.add(e.id);timeline();$('#timeline [aria-expanded=true]')?.scrollIntoView({block:'center'});return}
  if(type==='refresh'){fingerprint='';await refresh();if(page==='settings')toast(online?'Log connected':'Log offline');return}
  if(type==='new')return manual()
  if(type==='scan')return change('scan',{},'Repository list refreshed')
  if(type==='empty'){showEmpty=!showEmpty;return render()}
  if(type==='repoFilter'){repoFilter=arg||'all';return render()}
  if(type==='repoReset'){repoQuery='';repoFilter='all';showEmpty=true;return render()}
  if(type==='settingsTab'){settingsTab=arg||'';return render()}
  if(type==='close')return modal.close()
  if(type==='toggle'){
    if(expanded){expanded=false;data.entries.forEach(item=>openIds.add(item.id))}
    if(openIds.has(e.id))openIds.delete(e.id);else openIds.add(e.id)
    render()
    $(`[data-action="toggle:${arg}"]`)?.focus({preventScroll:true})
    return
  }
  if(type==='expand'){expanded=!expanded;openIds.clear();return render()}
  if(type==='pinned'){pinned=!pinned;return render()}
  if(type==='day'){dayOnly=!dayOnly;return render()}
  if(type==='copy'){await kin.copy(e.summary);return toast('Summary copied')}
  if(type==='pin')return change('update',{id:e.id,pinned:!e.pinned},e.pinned?'Unpinned':'Pinned')
  if(type==='note')return show('Entry note',`<form id="note"><input name="id" type="hidden" value="${h(e.id)}"><label>${h(e.title)}<textarea name="note" rows="5">${h(e.note)}</textarea></label><button class="cta">Save note</button></form>`)
  if(type==='remove')return show('Delete this entry?',`<form id="delete"><input name="id" type="hidden" value="${h(e.id)}"><p>${h(e.title)}</p><p>This removes it from your shared Kintsugi Log.</p><div class="actions">${btn('close','Cancel','plain')}<button class="danger">Delete permanently</button></div></form>`)
  if(features[page]?.actions[type])return features[page].actions[type](arg)
  return terminalAction(type,arg,button)
}
document.addEventListener('click',event=>{
  const button=event.target.closest('[data-action]')
  if(button) action(button.dataset.action,button).catch(report)
})
document.addEventListener('input',event=>{
  if(event.target.id==='repoSearch'){repoQuery=event.target.value;updateRepoGrid();return}
  if(event.target.matches('main input[type=search]:not(#findMemo)')){query=event.target.value;timeline()}
})
document.addEventListener('change',event=>{
  if(event.target.dataset.background)return changeBackground(event.target).catch(report)
  if(event.target.id==='projectPicker'){
    setProject(projectChoices().get(event.target.value))
    selected=project===inbox?'':projectKey(project)
    if(page==='board')openIssueBoard()
    render()
  }
  if(event.target.id==='repo'){selected=event.target.value;render()}
  if(event.target.id==='agent'){agent=event.target.value;timeline()}
})
async function save(form){
  const values=Object.fromEntries(new FormData(form))
  if(form.getAttribute('id')==='settingsForm')return change('settings',{...values,autoScan:!!values.autoScan,onlyGitRepos:!!values.onlyGitRepos},'Scan settings saved')
  if(form.getAttribute('id')==='note')return change('update',values,'Note saved')
  if(form.getAttribute('id')==='delete')return change('delete',values,'Entry deleted')
  if(form.getAttribute('id')==='manual'){
    const matches=data.repos.filter(r=>r.name===values.repo)
    const path=repo()?.name===values.repo?repo().repoPath:matches.length===1?matches[0].repoPath:''
    return change('add',{...values,repoPath:path},'Entry saved')
  }
  if(form.getAttribute('id')==='launch')return startTeam(values)
  return features[page]?.forms[form.getAttribute('id')]?.(values)
}
document.addEventListener('submit',event=>{event.preventDefault();save(event.target).catch(report)})
