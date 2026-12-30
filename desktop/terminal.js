'use strict'
let team=null, commands=[], quickShellNames=['PowerShell','Command Prompt'], serial=0, starting=null
const teams=new Map()
const layouts={
  single:{name:'One pane',panes:['Terminal']},
  columns:{name:'Side by side',panes:['Left','Right']},
  stacked:{name:'Stacked',panes:['Top','Bottom']},
  trio:{name:'Three panes',panes:['Top','Bottom left','Bottom right']},
  quad:{name:'Four panes',panes:['Top left','Top right','Bottom left','Bottom right']}
}
// ConPTY win32-input-mode Escape key down and up: VK_ESCAPE, scan code 1, char 27.
const escapeKey='\x1b[27;1;27;1;0;1_\x1b[27;1;27;0;0;1_'
const workspaceFor=path=>path?[...teams.values()].find(w=>w.kind!=='terminal'&&keyOf(teamProject(w))===keyOf({repoPath:path})):null
function commandOptions(selected){
  const missing=selected&&!commands.includes(selected)
  return (missing?'<option value="" selected disabled>Unavailable · '+h(selected)+'</option>':'')+
    commands.map(c=>option(c,c==='codex'?'codex · shell default':c==='agy'?'agy · Antigravity':c,selected)).join('')
}
const work=$('#workspace')
// Keep the displayed path bound to the clicked card even if Log refreshes.
function chooseWorkspace(fullscreen=false,preferred=''){
  const recent=kinStore.get('lastFolder')
  const current=preferred||repo()?.repoPath||recent
  const choices=new Map()
  for(const dir of [current,recent]){
    if(dir)choices.set(keyOf({repoPath:dir}),{name:projectName(dir),repoPath:dir})
  }
  for(const w of teams.values())if(w.kind!=='terminal')choices.set(keyOf(teamProject(w)),teamProject(w))
  for(const r of data.repos)if(r.repoPath)choices.set(keyOf(r),r)
  show('Open workspace',`<div id="workspacePicker">
    <div class="chooseSearch">${icon('search')}<input type="search" placeholder="Find a project or paste a folder path" aria-label="Find a project"></div>
    <div class="chooseHeader"><small>Local projects</small><span class="muted" id="choiceCount"></span></div>
    <div id="workspaceChoices"></div>
    <div class="chooseFooter"><div class="row">${button('pick','Browse folders','folder')}${button('quickTerminal:PowerShell','Quick terminal','terminal')}</div>${button('page:settings','Scan settings','settings','link')}</div>
  </div>`)
  const search=$('#workspacePicker input')
  const list=$('#workspaceChoices')
  const rows=[...choices.values()]
  function filter(){
    const term=search.value.trim().replace(/^"|"$/g,'')
    const matches=rows.filter(r=>[r.name,r.repoPath,r.branch].join(' ').toLowerCase().includes(term.toLowerCase()))
    if(/^(?:[a-z]:[\\/]|\\\\)/i.test(term)&&!matches.some(r=>keyOf(r)===keyOf({repoPath:term}))){
      matches.push({repoPath:term,name:projectName(term)})
    }
    $('#choiceCount').textContent=matches.length+' available'
    list.innerHTML=matches.map(r=>`<button class="workspaceChoice" type="button">
      <span class="choiceFolder">${icon('folder')}</span>
      <span><strong>${h(r.name)}</strong><span class="choicePath">${h(r.repoPath)}</span></span>
      <span class="choiceMeta">${workspaceFor(r.repoPath)?'Open':r.repoPath===recent?'Last opened':r.branch?icon('branch')+h(r.branch):''}</span>${icon('next')}
    </button>`).join('')||'<p class="muted">No matching projects. Browse for a folder or update your scan settings.</p>'
    list.querySelectorAll('button').forEach((button,i)=>{
      button.onclick=()=>launch(matches[i].repoPath,fullscreen).catch(report)
    })
    list.scrollTop=0
  }
  search.oninput=filter
  search.onkeydown=event=>{
    if(event.key==='Enter'){event.preventDefault();list.querySelector('button')?.click()}
    if(event.key==='ArrowDown'){event.preventDefault();list.querySelector('button')?.focus()}
  }
  $('#workspacePicker').dataset.fullscreen=String(fullscreen)
  filter()
}

function readLayout(prefix,cwd){
  const key=prefix+keyOf({repoPath:cwd})
  if(prefix==='providers:'){
    const stored=kinStore.get(key)??kinStore.get(prefix+cwd)
    if(stored!==null&&stored!==undefined)return typeof stored==='string'?stored:JSON.stringify(stored)
  }
  return localStorage.getItem(key)??localStorage.getItem(prefix+cwd)
}
async function launch(path='',fullscreen=false){
  const existing=workspaceFor(path)
  if(existing)return resume(existing,fullscreen)
  if(!path)return chooseWorkspace(fullscreen)
  const initial=await kin.resolveFolder(path)
  const running=workspaceFor(initial)
  if(running)return resume(running,fullscreen)
  let saved=[]
  try{saved=JSON.parse(readLayout('providers:',initial)||'[]')}catch{saved=[]}
  // Existing three-pane presets were stored as arrays of command labels.
  const choices=Array.isArray(saved)?saved:(Array.isArray(saved?.providers)?saved.providers:[])
  const layout=Object.hasOwn(layouts,saved?.layout)?saved.layout:'trio'
  show('Open workspace',`<form id="launch"><div class="chosenProject">
    ${icon('folder')}<div><strong>${h(projectName(initial))}</strong><div class="choicePath">${h(initial)}</div></div>
    ${btn('chooseProject','Change','link')}<input type="hidden" name="cwd" value="${h(initial)}"></div>
    <div class="layoutPicker" role="radiogroup" aria-label="Workspace layout">
      ${Object.entries(layouts).map(([id,l])=>`<label><input type="radio" name="layout" value="${id}" ${layout===id?'checked':''}>
        <span class="diagram ${id}" aria-hidden="true">${'<i></i>'.repeat(l.panes.length)}</span>${l.name}</label>`).join('')}
    </div>
    ${layouts.quad.panes.map((_,i)=>`<label class="paneChoice"><span></span><select required name="pane${i}">${commandOptions(choices[i])}</select></label>`).join('')}
    <label><input name="remember" type="checkbox" ${choices.length?'checked':''}> Remember layout, commands and environments for this folder</label>
    <label><input name="resume" type="checkbox" ${saved.resume?'checked':''}> Resume last session in this folder when available</label>
    <label><input name="connected" type="checkbox" ${saved.connected?'checked':''}> Connect Codex, Claude and Antigravity to shared Memory and Kinbox messaging via MCP</label>
    <label><input name="fullscreen" type="checkbox" ${fullscreen?'checked':''}> Full screen</label>
    <p class="muted">Choose a Codex home per pane to use different accounts. Shell default uses your PowerShell environment. Only open trusted folders.</p>
    <div class="row"><button class="cta">Start workspace</button>${button('powershell','Open PowerShell window','terminal')}</div></form>`)
  const form=$('#launch')
  function showPanes(){
    const names=layouts[form.elements.layout.value].panes
    form.querySelectorAll('.paneChoice').forEach((label,i)=>{
      label.hidden=label.querySelector('select').disabled=i>=names.length
      label.querySelector('span').textContent=names[i]||''
    })
  }
  form.onchange=showPanes
  showPanes()
  form.querySelector('[name=layout]:checked').focus()
}
function workspaceBar(w){
  const isTerm=w.kind==='terminal'
  return `<div class="bar">
    ${tool('toggleSidebar','menu','Show sidebar')}
    ${btn('home',icon('grid')+'Dashboard','home','Dashboard')}
    <div class="workspaceTabs" role="tablist" aria-label="Open workspaces and terminals"></div>
    <div class="barQuick">
      ${tool('addWorkspace','plus','Open another workspace')}
      <div class="quickTermGroup">
        ${btn('quickTerminal:PowerShell',icon('terminal'),'tool quickTermBtn','New PowerShell terminal')}
        ${btn('quickTermMenu','▾','tool quickTermCaret','Choose terminal shell')}
      </div>
    </div>
    <div class="paneQuickSwitch" hidden aria-label="Switch maximised pane"></div>
    <div class="row barTools">${tool('voice','mic','Voice to terminal · Alt+Shift+V')}${tool('attachImage','image','Attach image or small video (or Ctrl+V / drag onto pane)')}${isTerm?'':tool('gitDiff','code','Git status & diff')}<span class="barDivider" aria-hidden="true"></span>${tool('alerts','bell','Agent alerts')}${tool('workspaceMore','more','Workspace menu')}</div></div>`
}
function renderPaneQuickSwitch(w=team){
  if(!w)return
  const box=w.root.querySelector('.paneQuickSwitch')
  if(!box)return
  const show=w.zoom!==-1&&w.slots.length>1
  box.hidden=!show
  if(!show){box.innerHTML='';return}
  const now=Date.now()
  box.innerHTML=w.slots.map((id,slot)=>{
    const name=w.providers[id]||'Pane '+(slot+1)
    const active=slot===w.zoom
    const attn=w.alive[id]?w.attention?.[id]:null
    const busy=!attn&&w.alive[id]&&(w.busyUntil?.[id]||0)>now
    const awaiting=w.messages.filter(m=>m.to===id&&!m.agentRead).length
    const label=(slot+1)+' · '+name
    const attnText=attn?` · ${attn.reason==='permission'?'Needs permission':attn.reason==='choice'?'Needs a choice':'Needs input'}`:''
    const title='Switch maximised view to '+sessionName(w,id)+attnText+(awaiting?' · '+awaiting+' awaiting message'+(awaiting===1?'':'s'):'')+(busy?' · Working':'')
    return `<button type="button" class="panePill${active?' active':''}${attn?' needsAttention':busy?' working':''}" data-action="zoomTo:${slot}" aria-pressed="${active}" title="${h(title)}">`+
      `<span class="pillLabel">${h(label)}</span>${attn?'<span class="pillAttn" aria-hidden="true">!</span>':''}${awaiting?`<span class="pillMail" aria-hidden="true">${awaiting}</span>`:''}<i class="pillDot${w.alive[id]?' live':''}" aria-hidden="true"></i></button>`
  }).join('')+tool('unzoom','small','Restore split view (Esc)')
}
function isWorkspaceWorking(w,now=Date.now()){
  return !!w&&w.alive.some((live,id)=>live&&(w.busyUntil?.[id]||0)>now)
}
function isWorkspaceNeedingAttention(w){
  return !!w&&w.alive.some((live,id)=>live&&!!w.attention?.[id])
}
function workspaceAttentionNote(w){
  if(!w)return ''
  const parts=[]
  w.alive.forEach((live,id)=>{
    const a=live?w.attention?.[id]:null
    if(!a)return
    const verb=a.reason==='permission'?'needs permission':a.reason==='choice'?'needs a choice':'needs input'
    parts.push(`${sessionName(w,id)} ${verb}`)
  })
  return parts.join(', ')
}
function updateTabActivity(w){
  const tab=work.querySelector(`.workspaceTab[data-workspace-id="${w.id}"]`)
  if(!tab)return
  const attn=isWorkspaceNeedingAttention(w)
  const working=!attn&&!!w.working
  tab.classList.toggle('needsAttention',attn)
  tab.classList.toggle('working',working)
  const busy=tab.querySelector('.tabBusy')
  if(busy)busy.hidden=!working
  const attnEl=tab.querySelector('.tabAttention')
  if(attnEl)attnEl.hidden=!attn
  const count=w.alive.filter(Boolean).length
  const isTerm=w.kind==='terminal'
  const label=tab.querySelector('.tabLabel')?.textContent||''
  const trigger=tab.querySelector('.tabSelect')||tab
  const attnNote=attn?' · '+workspaceAttentionNote(w):''
  trigger.title=(isTerm?label+' · '+w.cwd:w.cwd)+attnNote+(working?' · Working':'')+(count?' · '+count+' running':' · exited')
}
function syncWorkspaceActivity(w){
  if(!w)return
  clearTimeout(w.busyTimer)
  w.busyTimer=null
  const now=Date.now()
  const active=isWorkspaceWorking(w,now)
  const changed=w.working!==active
  w.working=active
  if(active){
    const nextExpiry=Math.max(...w.alive.map((live,id)=>live?(w.busyUntil?.[id]||0):0))
    w.busyTimer=setTimeout(()=>syncWorkspaceActivity(w),Math.max(100,nextExpiry-now+30))
  }
  if(changed){
    updateTabActivity(w)
    if(w===team&&w.zoom!==-1)renderPaneQuickSwitch(w)
    refreshWorkspaceIndicators()
  }
}
function markPaneWorking(w,id,duration=2600){
  if(!w||!w.alive[id])return
  w.busyUntil??=[]
  const until=Date.now()+duration
  if((w.busyUntil[id]||0)<until)w.busyUntil[id]=until
  syncWorkspaceActivity(w)
}
function isWorkOutput(w,id,chunk){
  if(!w||!w.alive[id]||!chunk)return false
  const now=Date.now()
  if(now-(w.paneStartedAt?.[id]||w.startedAt||0)<2500)return false
  const visible=chunk
    .replace(/\x1b\]9;9;[^\x07\x1b]*(?:\x07|\x1b\\)/g,'')
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g,'')
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g,'')
  if(!visible.trim())return false
  const sinceInput=now-(w.lastInputAt?.[id]||0)
  if(sinceInput<180&&!w.lastInputEnter?.[id]&&visible.length<=8&&!/[\r\n]/.test(visible))return false
  return true
}
function reorderWorkspaceTab(sourceId,targetIndex){
  const entries=[...teams.entries()]
  const from=entries.findIndex(([id])=>id===sourceId)
  if(from===-1)return false
  const to=Math.max(0,Math.min(entries.length-1,targetIndex))
  if(from===to)return false
  const [moved]=entries.splice(from,1)
  entries.splice(to,0,moved)
  teams.clear()
  for(const [id,value] of entries)teams.set(id,value)
  return true
}
function renderWorkspaceTabs(activeW=team){
  if(!activeW)return
  const strip=activeW.root.querySelector('.workspaceTabs')
  if(!strip)return
  const all=[...teams.values()]
  const termCounts=new Map()
  strip.innerHTML=all.map(t=>{
    const isTerm=t.kind==='terminal'
    const current=t===activeW
    const count=t.alive.filter(Boolean).length
    const attn=isWorkspaceNeedingAttention(t)
    const working=!attn&&isWorkspaceWorking(t)
    t.working=isWorkspaceWorking(t)
    let label
    if(isTerm){
      const n=(termCounts.get(t.shellName)||0)+1
      termCounts.set(t.shellName,n)
      label=n>1?t.shellName+' '+n:t.shellName
    }else{
      const name=projectName(t.cwd)
      const dup=all.some(o=>o!==t&&o.kind!=='terminal'&&projectName(o.cwd)===name)
      label=dup?name+' · '+(t.cwd.split(/[\\/]/).at(-2)||t.cwd):name
    }
    const cls='workspaceTab'+(isTerm?' terminalTab':'')+(current?' active':'')+(attn?' needsAttention':working?' working':'')
    const attnNote=attn?' · '+workspaceAttentionNote(t):''
    const tip=(isTerm?label+' · '+t.cwd:t.cwd)+attnNote+(working?' · Working':'')+(count?' · '+count+' running':' · exited')
    const closeTitle=isTerm?'Close '+label:'Stop '+label
    return `<div class="${cls}" data-workspace-id="${t.id}">`+
      `<button type="button" role="tab" aria-selected="${current}" class="tabSelect" data-action="resume:${t.id}" title="${h(tip)}">`+
      `${icon(isTerm?'terminal':'desk')}<span class="tabLabel">${h(label)}</span>`+
      `<span class="tabAttention"${attn?'':' hidden'} aria-label="Input needed">!</span>`+
      `<span class="tabBusy"${working?'':' hidden'} aria-label="Working"><i></i><i></i><i></i></span>`+
      `<i class="tabDot${count?' live':''}" aria-hidden="true"></i></button>`+
      `<button type="button" class="tabClose" data-action="stop:${t.id}" title="${h(closeTitle)}" aria-label="${h(closeTitle)}">${icon('close')}</button></div>`
  }).join('')
  strip.querySelector('.workspaceTab.active')?.scrollIntoView({block:'nearest',inline:'nearest'})
}
async function startQuickTerminal(shellName='PowerShell'){
  if(starting)return
  closeQuickMenu()
  const shell=quickShellNames.includes(shellName)?shellName:quickShellNames[0]||'PowerShell'
  const now=Date.now()
  const w={id:++serial,kind:'terminal',layout:'single',shellName:shell,connected:false,providers:[shell],paneNames:['Terminal'],slots:[0],boxes:[],alive:[true],terms:[],fits:[],
    limits:[],branches:[],observers:[],pending:[[]],active:0,zoom:-1,messages:[],startedAt:now,paneStartedAt:[now],lastInputAt:[0],lastInputEnter:[false],busyUntil:[0],attention:[null],working:false,busyTimer:null,root:document.createElement('div')}
  starting=w
  let result
  try{result=await kin.quickTerminal(w.id,shell)}
  finally{starting=null}
  if(result.workspace&&result.workspace!==w.id){w.id=result.workspace;if(w.id>serial)serial=w.id}
  w.cwd=result.cwd
  teams.set(w.id,w)
  w.root.className='workspaceBody terminalWorkspace'
  w.root.innerHTML=`${workspaceBar(w)}
    <div class="grid single"><article data-pane="0"><div class="strip">
    <span class="termTitle">${icon('terminal')}<span>${h(shell)}</span></span><span class="paneBranch" hidden></span><span class="state"></span><span class="limit" hidden></span>
    </div><div class="terminal" id="term0"></div></article></div>`
  resume(w,isFullscreen())
  installTerminal(w,0,w.root.querySelector('#term0'))
  focusPane(0)
}
function workspacePaneMarkup(w,slot){
  const multi=w.slots.length>1
  const zoomed=w.zoom===slot
  return `<article data-pane="${slot}"><div class="strip">
    ${btn('sessions:'+slot,'','switcher','Switch session in pane '+(slot+1))}<span class="paneBranch" hidden></span><span class="state"></span><span class="limit" hidden></span>
    <button type="button" class="tool paneInbox" data-action="inbox:${slot}" hidden aria-haspopup="true" aria-expanded="false"></button>${multi?tool('zoom:'+slot,zoomed?'small':'expand',zoomed?'Restore split':'Maximise pane '+(slot+1))+tool('closePane:'+slot,'close','Close pane '+(slot+1)):''}</div></article>`
}
function rebuildWorkspaceGrid(w){
  const layout=w.layout
  w.paneNames=layouts[layout].panes
  const grid=document.createElement('div')
  grid.className=`grid ${layout}`
  grid.innerHTML=w.slots.map((_,slot)=>workspacePaneMarkup(w,slot)).join('')+
    (['columns','trio','quad'].includes(layout)?'<div class="sizer vertical" data-dimension="width" role="separator" tabindex="0" aria-label="Left pane width" aria-orientation="vertical"></div>':'')+
    (['stacked','trio','quad'].includes(layout)?'<div class="sizer horizontal" data-dimension="height" role="separator" tabindex="0" aria-label="Top pane height"></div>':'')
  const panes=grid.querySelectorAll('article')
  w.slots.forEach((id,slot)=>{
    if(w.zoom!==-1&&w.zoom!==slot)panes[slot].hidden=true
    let box=w.boxes[id]
    if(!box){
      box=document.createElement('div')
      box.className='terminal'
      box.id='term'+id
      w.boxes[id]=box
    }
    panes[slot].append(box)
  })
  const existing=w.root.querySelector('.grid')
  if(existing)existing.replaceWith(grid)
  else w.root.append(grid)
  grid.querySelectorAll('.sizer').forEach(bar=>bindDivider(bar,w.cwd,layout))
  if(w===team)work.classList.toggle('solo',w.zoom!==-1)
  updateStrips(w)
  renderPaneQuickSwitch(w)
  w.slots.forEach(id=>{if(w.boxes[id]?.clientWidth)w.fits[id]?.fit()})
}
async function reopenLastWorkspaces(){
  let saved=[]
  try{
    const raw=kinStore.get('kin.lastSession.v1')
    const parsed=Array.isArray(raw)?raw:JSON.parse(raw||'[]')
    if(Array.isArray(parsed))saved=parsed.filter(x=>x&&x.cwd&&Array.isArray(x.providers)&&x.providers.length)
  }catch{}
  if(!saved.length){toast('No previous workspaces to reopen.');return}
  let opened=0, failed=0
  for(const item of saved){
    const validProviders=item.providers.filter(p=>commands.includes(p))
    if(!validProviders.length){failed++;continue}
    const layout=Object.hasOwn(layouts,item.layout)&&layouts[item.layout].panes.length===validProviders.length
      ? item.layout
      : (validProviders.length===1?'single':validProviders.length===2?'columns':validProviders.length===3?'trio':'quad')
    const values={cwd:item.cwd,layout,connected:!!item.connected,resume:true,remember:false,fullscreen:false}
    validProviders.forEach((p,i)=>{values['pane'+i]=p})
    try{
      await startTeam(values)
      opened++
    }catch{failed++}
  }
  if(opened&&failed)toast(`Reopened ${opened} workspace${opened===1?'':'s'} (${failed} unavailable)`)
  else if(opened)toast(`Reopened ${opened} workspace${opened===1?'':'s'} with resume`)
  else toast('Could not reopen previous workspaces — check folder paths.')
}
async function startTeam(values){
  if(starting)return
  const layout=values.layout
  const paneNames=layouts[layout].panes
  const providers=paneNames.map((_,i)=>values['pane'+i])
  const now=Date.now()
  const w={id:++serial,kind:'workspace',layout,twoPaneLayout:layout==='stacked'?'stacked':'columns',connected:!!values.connected,resume:!!values.resume,providers,paneNames,slots:providers.map((_,i)=>i),boxes:[],alive:providers.map(()=>true),terms:[],fits:[],
    limits:[],branches:[],observers:[],pending:providers.map(()=>[]),active:layout==='trio'?1:0,zoom:-1,messages:[],startedAt:now,paneStartedAt:providers.map(()=>now),lastInputAt:providers.map(()=>0),lastInputEnter:providers.map(()=>false),busyUntil:providers.map(()=>0),attention:providers.map(()=>null),working:false,busyTimer:null,root:document.createElement('div')}
  // A shell may produce output before the launch IPC returns.
  starting=w
  let result
  try {result=await kin.start(w.id,values.cwd,providers,w.connected,w.resume,layout)}
  finally {starting=null}
  if(result.existing)return resume(teams.get(result.existing),!!values.fullscreen)
  const {cwd}=result
  if(result.workspace&&result.workspace!==w.id){w.id=result.workspace;if(w.id>serial)serial=w.id}
  const synced=teams.get(w.id)
  if(synced&&synced!==w){
    synced.cwd=cwd
    resume(synced,!!values.fullscreen)
    focusPane(synced.active)
    return
  }
  w.cwd=cwd
  teams.set(w.id,w)
  try{
    kinStore.set('lastFolder',cwd)
    const key='providers:'+keyOf({repoPath:cwd})
    if(values.remember)kinStore.set(key,JSON.stringify({layout,providers,connected:w.connected,resume:w.resume}))
    else kinStore.set(key,null)
    if(key!=='providers:'+cwd)kinStore.set('providers:'+cwd,null)
  }catch{toast('Could not save launch preferences.')}
  w.root.className='workspaceBody'
  w.root.innerHTML=workspaceBar(w)
  rebuildWorkspaceGrid(w)
  resume(w,!!values.fullscreen)
  providers.forEach((_,i)=>installTerminal(w,i,w.boxes[i]))
  focusPane(w.active)
}
const myClientId=()=>window.__KIN_REMOTE__?(window.kinRemote?.clientId||''):'desktop'
const isMyController=(w,id)=>{
  const owner=w?.controllers?.[id]
  if(!owner)return !window.__KIN_REMOTE__
  return owner===myClientId()
}
function applyPassiveResize(w,id,cols,rows){
  const term=w?.terms?.[id]
  if(!term||!Number.isInteger(cols)||!Number.isInteger(rows))return
  if(term.cols===cols&&term.rows===rows)return
  w.syncingSize??=[]
  w.syncingSize[id]=true
  try{term.resize(cols,rows)}catch{}
  finally{w.syncingSize[id]=false}
}
function syncTerminalViewport(w,id){
  const term=w?.terms?.[id], box=w?.boxes?.[id]
  if(!term||!box||!box.isConnected||!box.clientWidth||!box.clientHeight)return
  const panMode=!!(window.__KIN_MOBILE_PAN__&&window.innerWidth<900)
  if(!panMode&&isMyController(w,id)){
    w.fits[id]?.fit()
  }else{
    const dims=w.dims?.[id]
    if(dims?.cols&&dims?.rows)applyPassiveResize(w,id,dims.cols,dims.rows)
  }
  try{
    term.refresh(0,Math.max(0,term.rows-1))
    term._core?.viewport?.syncScrollArea?.(true)
    term._core?.viewport?._sync?.()
  }catch{}
}
window.applyPassiveResize=applyPassiveResize
window.syncTerminalViewport=syncTerminalViewport
function installTerminal(workspace,i,box){
    if(workspace.terms[i])return
    workspace.boxes[i]=box
    const colors=getComputedStyle(document.documentElement)
    let hoveredLink='', interceptLinkUp=false
    const term=new Terminal({
      fontFamily:'"Cascadia Mono", "Symbols Nerd Font Mono", "MesloLGS NF", "CaskaydiaCove Nerd Font Mono", "JetBrainsMono Nerd Font Mono", Consolas, monospace',fontSize:14,lineHeight:1.12,scrollback:10000,
      cursorBlink:true,
      windowsPty:{backend:'conpty',buildNumber:22621},
      linkHandler:{
        hover(_event,uri){hoveredLink=uri},
        leave(){hoveredLink=''},
        activate(event,uri){
          if(event&&typeof event.button==='number'&&!event.ctrlKey&&!event.metaKey&&term.modes.mouseTrackingMode!=='none')return
          kin.openLink(uri).catch(report)
        }
      },
      theme:{background:'#000000',black:'#000000',foreground:'#f4efe6',
        cursor:colors.getPropertyValue('--remote-cursor').trim()||'#e7bf78',
        selectionBackground:colors.getPropertyValue('--remote-selection').trim()||'#85663799',
        scrollbarSliderBackground:colors.getPropertyValue('--scroll-rest').trim(),
        scrollbarSliderHoverBackground:colors.getPropertyValue('--scroll-hover').trim(),
        scrollbarSliderActiveBackground:colors.getPropertyValue('--scroll-active').trim()}
    })
    const fit=new FitAddon.FitAddon()
    term.loadAddon(fit)
    term.open(box)
    term.parser.registerOscHandler(9,value=>{
      if(!value.startsWith('9;'))return false
      kin.directory(workspace.id,i,value.slice(2).replace(/^"|"$/g,''))
      refreshBranches(workspace)
      return true
    })
    term.parser.registerOscHandler(52,value=>{
      const sep=value.indexOf(';')
      if(sep===-1)return false
      const payload=value.slice(sep+1).trim()
      // Never allow a terminal process to query/read clipboard via '?'
      if(!payload||payload==='?'||payload.length>700000)return true
      try{
        const bin=atob(payload)
        const bytes=new Uint8Array(bin.length)
        for(let k=0;k<bin.length;k++)bytes[k]=bin.charCodeAt(k)
        const text=new TextDecoder('utf-8').decode(bytes)
        if(text)kin.copy(text,{fromTerminal:true})
      }catch{}
      return true
    })
    workspace.terms[i]=term
    workspace.fits[i]=fit
    term.onResize(({cols,rows})=>{
      if(workspace.syncingSize?.[i])return
      kin.resize(workspace.id,i,cols,rows)
    })
    term.onData(chunk=>{
      if(!workspace.alive[i])return
      workspace.lastInputAt??=[]
      workspace.lastInputEnter??=[]
      workspace.lastInputAt[i]=Date.now()
      workspace.lastInputEnter[i]=/[\r\n]/.test(chunk)
      if(workspace.attention?.[i]){
        workspace.attention[i]=null
        updateTabActivity(workspace)
        updateStrips(workspace)
        refreshWorkspaceIndicators()
      }
      kin.input(workspace.id,i,chunk)
    })
    term.attachCustomKeyEventHandler(e=>{
      if((e.ctrlKey&&!e.altKey&&!e.metaKey&&e.key.toLowerCase()==='v')||
          (e.shiftKey&&!e.ctrlKey&&e.key==='Insert')){
        // On remote browsers, let Ctrl+V trigger the native paste event on box so clipboard images
        // (screenshots) and text both work directly without sending ^V to the PC PTY.
        if(window.__KIN_REMOTE__&&e.ctrlKey&&!e.altKey&&!e.metaKey&&e.key.toLowerCase()==='v')return false
        // Keep Ctrl+V out of the PTY. Agent CLIs interpret ^V as a media request.
        e.preventDefault()
        if(e.type==='keydown'&&!e.repeat)kin.paste().then(text=>{
          if(!workspace.alive[i]||!box.contains(document.activeElement))return
          if(text===null)term.input('\x16',true)
          else pasteText(text)
        }).catch(report)
        return false
      }
      if(e.key==='Enter'&&e.shiftKey&&!e.altKey&&!e.metaKey&&!e.ctrlKey&&!e.isComposing){
        // ConPTY win32-input-mode. Preserve SHIFT_PRESSED on Return down and up.
        e.preventDefault()
        if(e.type==='keydown')term.input('\x1b[13;28;13;1;16;1_\x1b[13;28;13;0;16;1_',true)
        return false
      }
      if(e.key==='Escape'&&!e.shiftKey&&!e.altKey&&!e.metaKey&&!e.ctrlKey&&!e.isComposing){
        // A lone ESC byte merges with the next sequence in ConPTY, such as a mouse report
        // from a CLI with mouse tracking, and the key is lost. Send a complete key event.
        e.preventDefault()
        if(e.type==='keydown')term.input(escapeKey,true)
        return false
      }
      if(((e.ctrlKey&&!e.altKey&&!e.metaKey&&(term.hasSelection()||e.shiftKey))||
          (e.metaKey&&!e.ctrlKey&&!e.altKey&&term.hasSelection()))&&e.key.toLowerCase()==='c'){
        if(e.type==='keydown'&&term.hasSelection()){
          const sel=term.getSelection()
          Promise.resolve(kin.copy(sel)).then(ok=>{
            if(window.__KIN_REMOTE__&&ok!==false)toast('Copied to clipboard')
          }).catch(()=>{})
        }
        e.preventDefault()
        return false
      }
      return !(e.altKey&&e.shiftKey&&(e.code==='KeyI'||e.code==='KeyV'))
    })
    async function pasteText(text){
      if(!text)return
      if(!/[\n\r]/.test(text)){term.paste(text);return}
      const lines=text.split(/\r\n|\r|\n/).length
      const limit=1500
      const truncated=text.length>limit
      const accepted=await confirmDialog({
        title:`Paste ${lines} lines into ${sessionName(workspace,i)}?`,
        badge:`${lines} lines · ${text.length.toLocaleString()} chars`,
        detail:'Review multiline text before sending it to the terminal.',
        preview:text.slice(0,limit),
        previewNote:truncated?`Showing first ${limit.toLocaleString()} of ${text.length.toLocaleString()} characters`:'',
        accept:'Paste text',
        tone:'cta',
        icon:'terminal',
        focusAccept:true
      })
      if(accepted&&workspace.alive[i])term.paste(text)
      if(workspace===team)focusPane(workspace.slots.indexOf(i)!==-1?workspace.slots.indexOf(i):workspace.active)
    }
    box.addEventListener('mousedown',event=>{
      if(event.button===0&&(event.ctrlKey||event.metaKey)&&!event.altKey&&hoveredLink){
        const uri=hoveredLink
        interceptLinkUp=true
        event.preventDefault()
        event.stopImmediatePropagation()
        kin.openLink(uri).catch(report)
      }
    },true)
    box.addEventListener('mouseup',event=>{
      if(!interceptLinkUp)return
      interceptLinkUp=false
      event.preventDefault()
      event.stopImmediatePropagation()
    },true)
    box.addEventListener('mouseleave',()=>{hoveredLink=''})
    box.addEventListener('paste',event=>{
      event.preventDefault()
      event.stopImmediatePropagation()
      const file=window.kinVoice?.findClipboardMediaFile?.(event.clipboardData)
      if(file){
        window.kinVoice?.uploadMediaToTerminal?.(file,workspace,i)
        return
      }
      pasteText(event.clipboardData?.getData('text/plain'))
    },true)
    let dragDepth=0
    const hasFiles=dt=>Array.from(dt?.types||[]).includes('Files')
    box.addEventListener('dragenter',event=>{
      if(!hasFiles(event.dataTransfer))return
      event.preventDefault()
      dragDepth++
      box.dataset.dropLabel=`Drop image or video to attach to ${sessionName(workspace,i)}`
      box.classList.add('dropImageTarget')
    })
    box.addEventListener('dragover',event=>{
      if(!hasFiles(event.dataTransfer))return
      event.preventDefault()
      event.dataTransfer.dropEffect='copy'
    })
    box.addEventListener('dragleave',event=>{
      if(!hasFiles(event.dataTransfer))return
      dragDepth=Math.max(0,dragDepth-1)
      if(dragDepth===0)box.classList.remove('dropImageTarget')
    })
    box.addEventListener('drop',event=>{
      dragDepth=0
      box.classList.remove('dropImageTarget')
      const files=[...(event.dataTransfer?.files||[])]
      const media=files.find(f=>window.kinVoice?.isSupportedMediaFile?.(f)||/^(image|video)\//i.test(f.type||''))
      if(!media)return
      event.preventDefault()
      event.stopPropagation()
      window.kinVoice?.uploadMediaToTerminal?.(media,workspace,i)
    })
    const observer=new ResizeObserver(()=>{
      if(window.__KIN_MOBILE_PAN__&&window.innerWidth<900)return
      if(!isMyController(workspace,i))return
      if(box.isConnected&&box.clientWidth&&box.clientHeight)fit.fit()
    })
    observer.observe(box)
    workspace.observers[i]=observer
    const owner=workspace.controllers?.[i]
    const dims=workspace.dims?.[i]
    if(owner&&owner!==myClientId()&&dims?.cols&&dims?.rows){
      applyPassiveResize(workspace,i,dims.cols,dims.rows)
    }else if(box.isConnected&&box.clientWidth&&box.clientHeight&&!(window.__KIN_MOBILE_PAN__&&window.innerWidth<900)){
      fit.fit()
      kin.resize(workspace.id,i,term.cols,term.rows)
    }
    workspace.pending[i].forEach(chunk=>term.write(chunk,()=>kin.ack(workspace.id,i,chunk.length)))
    workspace.pending[i]=[]
}

function formatReset(stamp,includeDate=false){
  if(!stamp)return ''
  const d=new Date(stamp)
  const sameDay=day(stamp)===today()
  if(!includeDate&&sameDay)return clock(stamp)
  return d.toLocaleDateString(undefined,{day:'numeric',month:'short'})+' '+clock(stamp)
}
function paintLimit(w,slot,pane){
  const id=w.slots[slot],meter=pane.querySelector('.limit')
  const limit=w.limits[id]
  const now=Date.now()
  const valid=item=>item&&(item.reset==null||item.reset>now)
  const five=valid(limit?.fiveHour)?limit.fiveHour:null
  const week=valid(limit?.weekly)?limit.weekly:null
  meter.hidden=!w.alive[id]||(!five&&!week)
  if(meter.hidden)return
  const parts=[], items=[]
  if(five){
    const resetText=formatReset(five.reset,false)
    parts.push('5h: '+five.left+'% left'+(five.reset?' · resets '+new Date(five.reset).toLocaleString():'')+' (read '+clock(five.at)+')')
    items.push('<span class="limitItem"><span>5h '+five.left+'%</span><meter min="0" max="100" low="15" high="35" optimum="100" value="'+five.left+'"></meter>'+(resetText?'<span class="limitReset">'+h(resetText)+'</span>':'')+'</span>')
  }
  if(week){
    const resetText=formatReset(week.reset,true)
    parts.push('7d: '+week.left+'% left'+(week.reset?' · resets '+new Date(week.reset).toLocaleString():'')+' (read '+clock(week.at)+')')
    items.push('<span class="limitItem"><span>7d '+week.left+'%</span><meter min="0" max="100" low="15" high="35" optimum="100" value="'+week.left+'"></meter>'+(resetText?'<span class="limitReset">'+h(resetText)+'</span>':'')+'</span>')
  }
  const heading=limit.provider?(limit.group?limit.provider+' ('+limit.group+')':limit.provider):'Codex usage'
  const extra=Array.isArray(limit.groups)&&limit.groups.length>1?
    '\n'+limit.groups.map(g=>g.name+': 5h '+(g.fiveHour?.left??'–')+'% · 7d '+(g.weekly?.left??'–')+'%').join('\n'):''
  meter.title=heading+' · '+parts.join(' · ')+extra
  meter.setAttribute('aria-label',meter.title)
  meter.innerHTML=items.join('')
}
async function refreshLimits(w){
  if(!w||w!==team||work.hidden||document.hidden)return
  if(w.readingLimits){w.queuedLimits=true;return}
  w.readingLimits=true
  try{
    do{
      w.queuedLimits=false
      for(const {id,limit} of await kin.usage(w.id))w.limits[id]=limit
      if(w===team)w.root.querySelectorAll('article').forEach((pane,slot)=>paintLimit(w,slot,pane))
    }while(w.queuedLimits&&w===team&&!work.hidden&&!document.hidden)
  }catch(error){report(error)}
  finally{w.readingLimits=false}
}
setInterval(()=>refreshLimits(team),30000)
function paintBranch(w,slot,pane){
  const info=w.branches[w.slots[slot]]
  const label=pane.querySelector('.paneBranch')
  label.hidden=!info?.branch
  if(!label.hidden&&label.title!==info.dir+' · '+info.branch){
    label.innerHTML=icon('branch')+'<span>'+h(info.branch)+'</span>'
    label.title=info.dir+' · '+info.branch
  }
}
async function refreshBranches(w){
  if(!w||w!==team||work.hidden||document.hidden||w.checking)return
  w.checking=true
  try{
    for(const info of await kin.branches(w.id))w.branches[info.id]=info
    w.root.querySelectorAll('article').forEach((pane,slot)=>paintBranch(w,slot,pane))
  }catch(error){report(error)}
  finally{w.checking=false}
}
setInterval(()=>refreshBranches(team),window.__KIN_REMOTE__?10000:3000)
const sessionName=(w,id)=>w.providers[id]+' · '+(id+1)
function updateStrips(w){
  w.root.querySelectorAll('article').forEach((pane,slot)=>{
    const id=w.slots[slot]
    paintBranch(w,slot,pane)
    paintLimit(w,slot,pane)
    const name=sessionName(w,id)
    const button=pane.querySelector('.switcher')
    if(button){
      button.innerHTML=icon('terminal')+'<span>'+h(name)+'</span> ▾'
      button.title='Switch session · '+name
      button.setAttribute('aria-expanded',String(slot===menuSlot&&w===team))
    }
    const attn=w.alive[id]?w.attention?.[id]:null
    pane.classList.toggle('needsAttention',!!attn)
    const stateEl=pane.querySelector('.state')
    if(stateEl){
      if(attn){
        stateEl.textContent=attn.reason==='permission'?'Approve?':attn.reason==='choice'?'Choose':'Input needed'
        stateEl.classList.add('isAttention')
        stateEl.title=attn.summary||'Agent is waiting for your input'
      }else{
        stateEl.textContent=w.alive[id]?'Running':'Exited'
        stateEl.classList.remove('isAttention')
        stateEl.title=''
      }
    }
    const inboxBtn=pane.querySelector('.paneInbox')
    if(inboxBtn){
      const incoming=w.messages.filter(m=>m.to===id)
      const awaiting=incoming.filter(m=>!m.agentRead).length
      inboxBtn.hidden=!incoming.length
      inboxBtn.classList.toggle('hasUnread',awaiting>0)
      inboxBtn.innerHTML=icon('mail')+(awaiting?`<span class="inboxCount">${awaiting}</span>`:'')
      inboxBtn.title=awaiting
        ?`Kinbox · ${name} · ${awaiting} message${awaiting===1?'':'s'} awaiting review`
        :`Kinbox · ${name} · ${incoming.length} message${incoming.length===1?'':'s'}`
      inboxBtn.setAttribute('aria-label',inboxBtn.title)
      inboxBtn.setAttribute('aria-expanded',String(slot===inboxSlot&&w===team))
    }
  })
  const addBtn=w.root.querySelector('.addPaneBtn')
  if(addBtn)addBtn.hidden=w.kind==='terminal'||w.slots.length>=4
  if(w.zoom!==-1)renderPaneQuickSwitch(w)
  if(w===team&&inboxSlot!==-1&&inboxMenu.matches(':popover-open'))paintInboxMenu(w,inboxSlot)
}

let menuSlot=-1, inboxSlot=-1, quickAnchor=null, moreAnchor=null
const menu=document.createElement('div')
menu.id='sessionMenu'
menu.popover='manual'
document.body.append(menu)
const inboxMenu=document.createElement('div')
inboxMenu.id='inboxMenu'
inboxMenu.popover='manual'
document.body.append(inboxMenu)
const quickMenu=document.createElement('div')
quickMenu.id='quickTermMenu'
quickMenu.popover='manual'
document.body.append(quickMenu)
const moreMenu=document.createElement('div')
moreMenu.id='workspaceMoreMenu'
moreMenu.popover='manual'
document.body.append(moreMenu)
function closeMenu(){
  if(menu.matches(':popover-open'))menu.hidePopover()
  if(menuSlot!==-1)work.querySelectorAll('.switcher')[menuSlot]?.setAttribute('aria-expanded','false')
  menuSlot=-1
}
function closeInboxMenu(){
  if(inboxMenu.matches(':popover-open'))inboxMenu.hidePopover()
  if(inboxSlot!==-1)work.querySelectorAll('.paneInbox')[inboxSlot]?.setAttribute('aria-expanded','false')
  inboxSlot=-1
}
function closeQuickMenu(){
  if(quickMenu.matches(':popover-open'))quickMenu.hidePopover()
  quickAnchor?.setAttribute('aria-expanded','false')
  quickAnchor=null
}
function closeMoreMenu(){
  if(moreMenu.matches(':popover-open'))moreMenu.hidePopover()
  moreAnchor?.setAttribute('aria-expanded','false')
  moreAnchor=null
}
function formatInboxStamp(time){
  const d=day(time)
  return (d===today()?'Today':d)+' · '+clock(time)
}
const INBOX_PREVIEW_LIMIT=400
const isAgentSession=(w,id)=>!/^(PowerShell|Command Prompt|PowerShell 7)$/i.test(w.providers[id]||'')
function paintInboxMenu(w,slot){
  const id=w.slots[slot]
  const incoming=w.messages.filter(m=>m.to===id).slice().reverse()
  const awaiting=incoming.filter(m=>!m.agentRead).length
  const canPrompt=!!w.alive[id]&&isAgentSession(w,id)
  inboxMenu.innerHTML=`<div class="popHead"><strong>${icon('mail')}<span>Kinbox · ${h(sessionName(w,id))}</span></strong>`+
    `<span class="popStatusTag${awaiting?' accent':''}">${awaiting?awaiting+' awaiting':'All read'}</span></div>`+
    `<div class="inboxList">${incoming.map(m=>{
      const status=m.agentRead?['Read','read']:m.prompted?['Prompted','prompted']:['Awaiting','awaiting']
      return `<article class="inboxItem ${status[1]}">
        <div class="inboxMeta"><b>#${m.id}</b> <span>${h(m.sender)}</span><time>${h(formatInboxStamp(m.time))}</time><em class="inboxState ${status[1]}">${status[0]}</em></div>
        <pre class="inboxPreview">${h(m.body.slice(0,INBOX_PREVIEW_LIMIT))}${m.body.length>INBOX_PREVIEW_LIMIT?'…':''}</pre>
        <div class="inboxActions">
          ${canPrompt?btn('promptMsg:'+slot+','+m.id,icon('send')+'Prompt agent to review','cta inboxWakeBtn'):''}
          ${btn('copyMsg:'+slot+','+m.id,'Copy','link')}
        </div>
      </article>`
    }).join('')||'<p class="muted popEmpty">No Kinbox messages for this pane yet.</p>'}</div>`
}
function openInboxMenu(slot){
  if(inboxSlot===slot)return closeInboxMenu()
  closeMenu()
  closeQuickMenu()
  closeMoreMenu()
  closeInboxMenu()
  window.kinAlerts?.closeMenu?.()
  const w=team
  const anchor=work.querySelectorAll('.paneInbox')[slot]
  if(!w||!anchor)return
  paintInboxMenu(w,slot)
  inboxSlot=slot
  anchor.setAttribute('aria-expanded','true')
  const rect=anchor.getBoundingClientRect()
  const below=innerHeight-rect.bottom
  inboxMenu.style.maxHeight=Math.min(460,Math.max(below,rect.top)-12)+'px'
  inboxMenu.showPopover({source:anchor})
  const left=Math.max(6,Math.min(rect.right-inboxMenu.offsetWidth,innerWidth-inboxMenu.offsetWidth-6))
  const top=inboxMenu.offsetHeight+6<=below?rect.bottom+4:Math.max(6,rect.top-inboxMenu.offsetHeight-4)
  inboxMenu.style.left=left+'px'
  inboxMenu.style.top=top+'px'
  inboxMenu.querySelector('button')?.focus()
}
function promptInboxMessage(slot,msgId){
  const w=team
  if(!w)return
  const id=w.slots[slot]
  const m=w.messages.find(item=>item.id===msgId&&item.to===id)
  if(!m||!w.alive[id]||!isAgentSession(w,id))return
  closeInboxMenu()
  focusPane(slot)
  if(kin.promptInbox){
    kin.promptInbox(w.id,id,m.id).then(()=>{
      toast(`Prompted ${sessionName(w,id)} to review message #${m.id}`)
    }).catch(report)
    return
  }
  const stamp=formatInboxStamp(m.time)
  const preview=m.body.slice(0,INBOX_PREVIEW_LIMIT).replace(/\s+/g,' ').trim()
  const prompt=hasTools(w,id)
    ?`Check your Kinbox using get_messages and review message #${m.id} from ${m.sender} (${stamp}).`
    :`Message #${m.id} from ${m.sender} (${stamp}): ${preview}`
  m.prompted=true
  m.read=true
  updateStrips(w)
  kin.input(w.id,id,prompt)
  setTimeout(()=>{if(w.alive[id])kin.input(w.id,id,'\r')},60)
  toast(`Prompted ${sessionName(w,id)} to review message #${m.id}`)
}
async function copyInboxMessage(slot,msgId){
  const w=team
  const id=w?.slots[slot]
  const m=w?.messages.find(item=>item.id===msgId&&item.to===id)
  if(!m)return
  await kin.copy(m.body)
  toast(`Message #${m.id} copied`)
}
function openQuickMenu(anchor){
  if(quickAnchor===anchor)return closeQuickMenu()
  closeMenu()
  closeInboxMenu()
  closeQuickMenu()
  closeMoreMenu()
  window.kinAlerts?.closeMenu?.()
  quickMenu.innerHTML=`<div class="popHead"><strong>${icon('terminal')}<span>New terminal</span></strong></div><div class="popBody">`+
    quickShellNames.map(name=>
      btn('quickTerminal:'+name,icon('terminal')+'<span>'+h(name)+'</span>','popMenuItem quickChoice')
    ).join('')+'</div>'
  quickAnchor=anchor
  anchor.setAttribute('aria-expanded','true')
  const rect=anchor.getBoundingClientRect()
  quickMenu.showPopover({source:anchor})
  const left=Math.max(6,Math.min(rect.right-quickMenu.offsetWidth,innerWidth-quickMenu.offsetWidth-6))
  const top=Math.max(6,rect.bottom+4+quickMenu.offsetHeight<=innerHeight?rect.bottom+4:rect.top-quickMenu.offsetHeight-4)
  quickMenu.style.left=left+'px'
  quickMenu.style.top=top+'px'
  quickMenu.querySelector('button')?.focus()
}
function openMoreMenu(anchor){
  if(moreAnchor===anchor&&moreMenu.matches(':popover-open'))return closeMoreMenu()
  closeMenu()
  closeInboxMenu()
  closeQuickMenu()
  closeMoreMenu()
  window.kinAlerts?.closeMenu?.()
  const w=team
  if(!w)return
  const isTerm=w.kind==='terminal'
  const immersive=work.classList.contains('immersive')
  const fs=isFullscreen()
  const canAddPane=!isTerm&&w.slots.length<4
  const title=isTerm?(w.shellName||'Terminal'):projectName(w.cwd)
  const isPhoneView=!!window.__KIN_REMOTE__&&innerWidth<900
  moreMenu.innerHTML=`
    <div class="popHead">
      <strong>${icon(isTerm?'terminal':'desk')}<span>${h(title)}</span></strong>
      <span class="popStatusTag">${w.slots.length} pane${w.slots.length===1?'':'s'}</span>
    </div>
    <div class="popBody">
      ${isTerm?'':`<button type="button" class="popMenuItem" data-action="addPane" ${canAddPane?'':'disabled'}>${icon('plus')}<span>Add pane</span><span class="popHint">${canAddPane?`${w.slots.length}/4`:'Max 4'}</span></button>`}
      ${isPhoneView?`<button type="button" class="popMenuItem" data-action="quickTerminal:PowerShell">${icon('terminal')}<span>New terminal</span></button>`
        :`${isTerm?'':'<div class="popSep"></div>'}
      <button type="button" class="popMenuItem${immersive?' isActive':''}" data-action="immersive">${icon('focus')}<span>${immersive?'Pin toolbar':'Hide toolbar'}</span><kbd class="popKbd">Alt+Shift+I</kbd></button>
      <button type="button" class="popMenuItem${fs?' isActive':''}" data-action="fullscreen">${icon(fs?'small':'expand')}<span>${fs?'Exit full screen':'Full screen'}</span>${fs?'<span class="popStatusTag accent">On</span>':''}</button>`}
      <div class="popSep"></div>
      <button type="button" class="popMenuItem popDanger" data-action="stop">${icon('power')}<span>${isTerm?'Close terminal':'Stop workspace'}</span></button>
    </div>`
  moreAnchor=anchor
  anchor.setAttribute('aria-expanded','true')
  const rect=anchor.getBoundingClientRect()
  const below=innerHeight-rect.bottom
  moreMenu.style.maxHeight=Math.min(440,Math.max(below,rect.top)-12)+'px'
  moreMenu.showPopover({source:anchor})
  const left=Math.max(6,Math.min(rect.right-moreMenu.offsetWidth,innerWidth-moreMenu.offsetWidth-6))
  const top=moreMenu.offsetHeight+6<=below?rect.bottom+4:Math.max(6,rect.top-moreMenu.offsetHeight-4)
  moreMenu.style.left=left+'px'
  moreMenu.style.top=top+'px'
  moreMenu.querySelector('button:not(:disabled)')?.focus()
}
function dismissOutside(event){
  if(menuSlot!==-1&&!menu.contains(event.target)&&!event.target.closest('.switcher'))closeMenu()
  if(inboxSlot!==-1&&!inboxMenu.contains(event.target)&&!event.target.closest('.paneInbox'))closeInboxMenu()
  if(quickAnchor&&!quickMenu.contains(event.target)&&!event.target.closest('[data-action=quickTermMenu]'))closeQuickMenu()
  if(moreAnchor&&!moreMenu.contains(event.target)&&!event.target.closest('[data-action=workspaceMore]'))closeMoreMenu()
}
document.addEventListener('pointerdown',dismissOutside,true)
document.addEventListener('focusin',dismissOutside)
menu.addEventListener('keydown',event=>{
  if(event.key==='Escape'){
    event.preventDefault()
    const anchor=work.querySelectorAll('.switcher')[menuSlot]
    closeMenu()
    anchor?.focus()
  }
})
inboxMenu.addEventListener('keydown',event=>{
  if(event.key==='Escape'){
    event.preventDefault()
    const anchor=work.querySelectorAll('.paneInbox')[inboxSlot]
    closeInboxMenu()
    anchor?.focus()
  }
})
quickMenu.addEventListener('keydown',event=>{
  if(event.key==='Escape'){
    event.preventDefault()
    const anchor=quickAnchor
    closeQuickMenu()
    anchor?.focus()
  }
})
moreMenu.addEventListener('keydown',event=>{
  if(event.key==='Escape'){
    event.preventDefault()
    const anchor=moreAnchor
    closeMoreMenu()
    anchor?.focus()
  }
})
window.addEventListener('resize',()=>{closeMenu();closeInboxMenu();closeQuickMenu();closeMoreMenu()})
function sessionMenu(slot){
  if(menuSlot===slot)return closeMenu()
  closeMenu()
  closeInboxMenu()
  closeQuickMenu()
  closeMoreMenu()
  window.kinAlerts?.closeMenu?.()
  const w=team
  const current=w.slots[slot]
  const anchor=work.querySelectorAll('.switcher')[slot]
  const available=w.providers.map((name,id)=>{
    if(!name||id===current)return ''
    const visible=w.slots.indexOf(id)
    const info=visible===-1?'Parked':w.paneNames[visible]
    return '<div class="sessionRow">'+btn('attach:'+slot+','+id,icon('terminal')+'<span class="sessionName">'+h(sessionName(w,id))+'</span><span class="popStatusTag">'+h(info)+(w.alive[id]?'':' · exited')+'</span>','swap')+
      (visible===-1?btn('end:'+slot+','+id,w.alive[id]?'Stop':'Discard','danger sessionEndBtn'):'')+'</div>'
  }).join('')
  menu.innerHTML=`<div class="popHead"><strong>${icon('terminal')}<span>Sessions · ${h(w.paneNames[slot]||'Pane')}</span></strong><div class="popHeadActions">${w.alive[current]?btn('resync:'+slot,'Resync','link popMiniBtn','Unfreeze and redraw this terminal pane'):''}<span class="popStatusTag">${h(sessionName(w,current))}</span></div></div>`+
    (available?`<div class="sessionList">${available}</div>`:'')+
    `<form id="newSession" class="sessionNewForm"><div class="sessionNewLabel">Park current &amp; start new</div><div class="sessionNewRow"><select aria-label="New session" name="command">${commandOptions()}</select><button class="cta sessionStartBtn">Start</button></div></form>`
  $('#newSession').onsubmit=event=>{
    event.preventDefault()
    event.stopPropagation()
    const button=event.target.querySelector('button')
    if(button.disabled)return
    button.disabled=true
    newSession(w,slot,event.target.elements.command.value).catch(report).finally(()=>button.disabled=false)
  }
  menuSlot=slot
  anchor.setAttribute('aria-expanded','true')
  const rect=anchor.getBoundingClientRect()
  const below=innerHeight-rect.bottom
  menu.style.maxHeight=Math.max(below,rect.top)-10+'px'
  menu.showPopover({source:anchor})
  menu.style.left=Math.max(6,Math.min(rect.left,innerWidth-menu.offsetWidth-6))+'px'
  menu.style.top=Math.max(6,menu.offsetHeight+6<=below?rect.bottom+3:rect.top-menu.offsetHeight-3)+'px'
  menu.querySelector('button').focus()
}

async function newSession(w,slot,command){
  const id=w.providers.length
  w.mutatingSession=id
  w.pending[id]=[]
  w.alive[id]=true
  w.paneStartedAt[id]=Date.now()
  w.lastInputAt[id]=0
  w.lastInputEnter[id]=false
  w.busyUntil[id]=0
  try{
    if(!await kin.newSession(w.id,id,command,'park',false,'columns',slot))return
    w.providers[id]=command
    const box=w.boxes[id]||document.createElement('div')
    box.className='terminal'
    box.id='term'+id
    w.boxes[id]=box
    attachSession(slot,id,w)
    installTerminal(w,id,box)
    refreshLimits(w)
    refreshBranches(w)
    refreshWorkspaceIndicators()
    if(w===team)focusPane(slot)
  }finally{
    w.mutatingSession=null
    if(!w.providers[id])w.alive[id]=false
  }
}
function attachSession(slot,id,w=team){
  closeMenu()
  closeInboxMenu()
  const other=w.slots.indexOf(id)
  const old=w.slots[slot]
  w.boxes[old]?.remove()
  if(other!==-1)w.slots[other]=old
  w.slots[slot]=id
  const panes=w.root.querySelectorAll('article')
  for(const index of [slot,other]){
    if(index===-1)continue
    const sid=w.slots[index]
    let box=w.boxes[sid]
    if(!box){
      box=document.createElement('div')
      box.className='terminal'
      box.id='term'+sid
      w.boxes[sid]=box
    }
    panes[index].append(box)
  }
  ensureWorkspaceTerminals(w)
  updateStrips(w)
  kin.workspaceLayout?.(w.id,{layout:w.layout,twoPaneLayout:w.twoPaneLayout,slots:w.slots})?.catch?.(()=>{})
  if(w===team)focusPane(slot)
}
async function openAddPane(){
  const w=team
  if(!w||w.kind==='terminal'||w.slots.length>=4)return
  closeMenu()
  closeInboxMenu()
  closeQuickMenu()
  const parked=w.providers.map((name,id)=>name&&!w.slots.includes(id)?{id,name}:null).filter(Boolean)
  const twoChoice=w.slots.length===1?`<div class="layoutPicker twoPanePicker" role="radiogroup" aria-label="Split direction">
    <label><input type="radio" name="split" value="columns" ${w.twoPaneLayout!=='stacked'?'checked':''}><span class="diagram columns" aria-hidden="true"><i></i><i></i></span>Side by side</label>
    <label><input type="radio" name="split" value="stacked" ${w.twoPaneLayout==='stacked'?'checked':''}><span class="diagram stacked" aria-hidden="true"><i></i><i></i></span>Stacked</label>
  </div>`:''
  const parkedOptions=parked.length?`<optgroup label="Attach parked session">${parked.map(p=>option('parked:'+p.id,sessionName(w,p.id)+(w.alive[p.id]?'':' · exited'))).join('')}</optgroup>`:''
  show('Add pane to workspace',`<form id="addPaneForm">
    <div class="chosenProject">${icon('folder')}<div><strong>${h(projectName(w.cwd))}</strong><div class="choicePath">${h(w.cwd)}</div></div></div>
    ${twoChoice}
    <label>Session<select required name="target">${parkedOptions}<optgroup label="Start new session">${commandOptions()}</optgroup></select></label>
    <label id="addPaneResumeWrap"><input name="resume" type="checkbox" ${w.resume?'checked':''}> Resume last session in this folder when available</label>
    <div class="row"><button class="cta">Add pane</button>${btn('close','Cancel')}</div></form>`)
  const form=$('#addPaneForm')
  const toggleResume=()=>{
    const isParked=form.elements.target.value.startsWith('parked:')
    $('#addPaneResumeWrap').hidden=isParked
  }
  form.elements.target.onchange=toggleResume
  toggleResume()
  form.onsubmit=async event=>{
    event.preventDefault()
    event.stopPropagation()
    const submit=form.querySelector('button.cta')
    if(submit.disabled)return
    submit.disabled=true
    try{
      const target=form.elements.target.value
      const split=form.elements.split?.value
      const resumeChecked=!!form.elements.resume?.checked
      modal.close()
      await addPane(w,target,split,resumeChecked)
    }catch(error){report(error)}
    finally{submit.disabled=false}
  }
}
async function addPane(w,target,split,resumeChecked){
  if(!w||teams.get(w.id)!==w||w.kind==='terminal'||w.slots.length>=4)return
  const nextCount=w.slots.length+1
  let nextLayout=w.layout
  if(nextCount===2){
    w.twoPaneLayout=split==='stacked'?'stacked':'columns'
    nextLayout=w.twoPaneLayout
  }else if(nextCount===3){
    nextLayout='trio'
  }else if(nextCount===4){
    nextLayout='quad'
  }
  if(target.startsWith('parked:')){
    const id=Number(target.slice(7))
    if(!w.providers[id]||w.slots.includes(id))return
    w.layout=nextLayout
    w.zoom=-1
    w.slots.push(id)
    rebuildWorkspaceGrid(w)
    ensureWorkspaceTerminals(w)
    kin.workspaceLayout?.(w.id,{layout:w.layout,twoPaneLayout:w.twoPaneLayout,slots:w.slots})?.catch?.(()=>{})
    if(w===team)focusPane(w.slots.length-1)
    return
  }
  const command=target
  const id=w.providers.length
  const alreadyHas=w.providers.some((p,i)=>p===command&&w.alive[i])
  const resumeMode=resumeChecked?(alreadyHas?'picker':'last'):false
  w.mutatingSession=id
  w.pending[id]=[]
  w.alive[id]=true
  w.paneStartedAt[id]=Date.now()
  w.lastInputAt[id]=0
  w.lastInputEnter[id]=false
  w.busyUntil[id]=0
  try{
    if(!await kin.newSession(w.id,id,command,'pane',resumeMode,split||'columns'))return
    w.providers[id]=command
    const box=w.boxes[id]||document.createElement('div')
    box.className='terminal'
    box.id='term'+id
    w.boxes[id]=box
    w.layout=nextLayout
    w.zoom=-1
    if(!w.slots.includes(id))w.slots.push(id)
    rebuildWorkspaceGrid(w)
    installTerminal(w,id,box)
    refreshLimits(w)
    refreshBranches(w)
    renderWorkspaceTabs(w)
    refreshWorkspaceIndicators()
    if(w===team)focusPane(w.slots.length-1)
  }finally{
    w.mutatingSession=null
    if(!w.providers[id])w.alive[id]=false
  }
}
async function closePane(slot){
  const w=team
  if(!w||w.kind==='terminal'||w.slots.length<=1||slot<0||slot>=w.slots.length)return
  closeMenu()
  closeInboxMenu()
  const id=w.slots[slot]
  w.mutatingSession=id
  try{
    if(w.alive[id]&&!await kin.endSession(w.id,id,true))return
    w.alive[id]=false
    if(w.busyUntil)w.busyUntil[id]=0
    syncWorkspaceActivity(w)
    w.observers[id]?.disconnect()
    w.terms[id]?.dispose()
    w.boxes[id]?.remove()
    for(const list of [w.providers,w.terms,w.observers,w.fits,w.boxes,w.limits,w.branches])delete list[id]
    w.slots.splice(slot,1)
    if(w.zoom===slot||w.slots.length===1)w.zoom=-1
    else if(w.zoom>slot)w.zoom--
    w.active=Math.min(w.active,w.slots.length-1)
    const count=w.slots.length
    w.layout=count===1?'single':count===2?(w.twoPaneLayout||'columns'):'trio'
    rebuildWorkspaceGrid(w)
    kin.workspaceLayout?.(w.id,{layout:w.layout,twoPaneLayout:w.twoPaneLayout,slots:w.slots})?.catch?.(()=>{})
    renderWorkspaceTabs(w)
    refreshWorkspaceIndicators()
    if(w===team)focusPane(w.active)
  }finally{
    w.mutatingSession=null
  }
}
async function endSession(slot,id){
  const w=team
  if(w.slots.includes(id)||!await kin.endSession(w.id,id))return
  w.alive[id]=false
  w.observers[id]?.disconnect()
  w.terms[id]?.dispose()
  for(const list of [w.providers,w.terms,w.observers,w.fits,w.boxes,w.limits,w.branches])delete list[id]
  if(w===team)closeMenu()
  syncWorkspaceActivity(w)
  refreshWorkspaceIndicators()
}
function syncFullscreen(enabled){
  $('#shell').classList.toggle('fullscreen',enabled)
  const button=work.querySelector('[data-action=fullscreen]')
  if(button)button.outerHTML=tool('fullscreen',enabled?'small':'expand',enabled?'Exit full screen':'Enter full screen')
}
const isFullscreen=()=>$('#shell').classList.contains('fullscreen')
function setFullscreen(value){
  // Native fullscreen can outlive the renderer's CSS state during navigation.
  syncFullscreen(value)
  kin.fullscreen(value).catch(report)
}
function leaveWorkspace(){
  if(work.hidden)return
  window.kinVoice?.onLeaveWorkspace?.()
  window.kinGitDrawer?.close?.()
  window.kinAlerts?.closeMenu?.()
  closeMenu()
  closeInboxMenu()
  closeQuickMenu()
  closeMoreMenu()
  setFullscreen(false)
  work.hidden=true
  $('main').hidden=false
}
function ensureWorkspaceTerminals(w){
  if(!w||!w.root.isConnected)return
  if(w.kind==='terminal'){
    const box=w.boxes[0]||w.root.querySelector('#term0')
    if(box&&!w.terms[0]){
      installTerminal(w,0,box)
      hydrateTerminalSnapshot(w,0)
    }
    return
  }
  for(const id of w.slots){
    if(!w.providers[id])continue
    let box=w.boxes[id]
    if(!box){
      box=document.createElement('div')
      box.className='terminal'
      box.id='term'+id
      w.boxes[id]=box
    }
    if(box.isConnected&&!w.terms[id]){
      installTerminal(w,id,box)
      hydrateTerminalSnapshot(w,id)
    }
  }
}
function resume(w=team,fullscreen=isFullscreen()){
  if(!w)return
  modal.close()
  window.kinGitDrawer?.close?.()
  window.kinAlerts?.closeMenu?.()
  closeMenu()
  closeInboxMenu()
  closeQuickMenu()
  closeMoreMenu()
  team=w
  page='workspace'
  const tp=teamProject(w)
  if(tp){
    selected=keyOf(tp)
    setProject(tp)
  }
  $('main').hidden=true
  work.hidden=false
  work.replaceChildren(w.root)
  work.className=w.zoom===-1?'':'solo'
  w.root.querySelector('[data-action=immersive]')?.classList.remove('activeToggle')
  ensureWorkspaceTerminals(w)
  renderWorkspaceTabs(w)
  renderPaneQuickSwitch(w)
  updateStrips(w)
  window.kinAlerts?.syncButtons?.()
  refreshBranches(w)
  refreshLimits(w)
  sidebar()
  setFullscreen(fullscreen)
  window.scrollTo(0,0)
  focusPane(w.active)
  requestAnimationFrame(()=>{
    if(team!==w||work.hidden)return
    for(const id of w.slots)syncTerminalViewport(w,id)
  })
  window.dispatchEvent(new CustomEvent('kin:workspace-resumed', { detail: { workspace: w.id } }))
}
function focusPane(i){
  if(!team)return
  team.active=Math.max(0,Math.min(i,team.slots.length-1))
  // Refit the newly attached session even if its box was hidden at the last resize.
  const id=team.slots[team.active]
  const panMode=!!(window.__KIN_MOBILE_PAN__&&window.innerWidth<900)
  if(!panMode&&team.boxes[id]?.clientWidth){
    const canClaim=!window.__KIN_REMOTE__||window.innerWidth>=900
    if(canClaim){
      team.controllers=team.controllers||{}
      team.controllers[id]=myClientId()
      team.fits[id]?.fit()
      const t=team.terms[id]
      if(t)kin.claimResize?.(team.id,id,t.cols,t.rows)
    }else if(isMyController(team,id)){
      team.fits[id]?.fit()
    }
  }
  work.querySelectorAll('article').forEach(a=>a.classList.toggle('active',Number(a.dataset.pane)===team.active))
  if(!(window.__KIN_REMOTE__&&window.innerWidth<900))team.terms[id]?.focus()
  window.kinVoice?.onFocusChange?.()
}
function applyZoom(zoom,focusTarget){
  team.zoom=zoom
  work.classList.toggle('solo',zoom!==-1)
  work.querySelectorAll('article').forEach((a,j)=>{
    a.hidden=zoom!==-1&&zoom!==j
    const zoomBtn=a.querySelector('.strip [data-action^="zoom:"]')
    if(zoomBtn)zoomBtn.outerHTML=tool('zoom:'+j,zoom===j?'small':'expand',zoom===j?'Restore split':'Maximise pane '+(j+1))
  })
  renderPaneQuickSwitch(team)
  focusPane(focusTarget)
  const activeW=team
  requestAnimationFrame(()=>{
    if(team!==activeW||work.hidden)return
    for(const id of activeW.slots)syncTerminalViewport(activeW,id)
  })
}
async function resyncPane(slot){
  const w=team
  if(!w)return
  const id=w.slots[slot]
  if(id==null||!w.alive[id])return
  closeMenu()
  try{
    const snap=kin.resync?await kin.resync(w.id,id):await kin.snapshot?.(w.id,id)
    const term=w.terms[id]
    if(snap&&term&&teams.get(w.id)===w){
      if(!isMyController(w,id)&&snap.cols&&snap.rows)applyPassiveResize(w,id,snap.cols,snap.rows)
      if(snap.data){
        term.reset()
        term.write(snap.data,()=>syncTerminalViewport(w,id))
      }else{
        syncTerminalViewport(w,id)
      }
    }
    focusPane(slot)
    toast(`Resynced ${sessionName(w,id)}`)
  }catch(err){report(err)}
}
function maximise(i){
  if(team.slots.length===1)return
  applyZoom(team.zoom===i?-1:i,i)
}
function zoomTo(i){
  if(team.slots.length===1||i<0||i>=team.slots.length)return
  applyZoom(i,i)
}
function bindDivider(node,cwd,layout){
  const axis=node.dataset.dimension
  const width=axis==='width'
  const prefix=(layout==='trio'?'':layout+':')+axis+':'
  const key=prefix+keyOf({repoPath:cwd})
  let value
  function move(n){
    value=Math.max(20,Math.min(80,Math.round(n)))
    node.parentElement.style.setProperty('--'+axis,value+'%')
    node.setAttribute('aria-valuenow',value)
  }
  function save(){
    try{localStorage.setItem(key,value)}catch{toast('Could not save pane layout.')}
  }
  move(Number(readLayout(prefix,cwd))||(!width&&layout==='trio'?35:50))
  node.onpointerdown=e=>{
    node.setPointerCapture(e.pointerId)
    const rect=node.parentElement.getBoundingClientRect()
    node.onpointermove=evt=>move(100*(width?(evt.clientX-rect.left)/rect.width:(evt.clientY-rect.top)/rect.height))
    node.onlostpointercapture=()=>{node.onpointermove=null;save()}
  }
  node.onkeydown=e=>{
    if(e.key.startsWith('Arrow')){
      e.preventDefault()
      move(value+(['ArrowRight','ArrowDown'].includes(e.key)?2:-2))
      save()
    }
  }
}
async function terminalAction(type,arg,button){
  switch(type){
    case 'powershell':{
      const form=modal.open&&$('#launch')
      await kin.powershell(form?form.elements.cwd.value:project.repoPath)
      if(form&&form.isConnected)modal.close()
      break
    }
    case 'quickTerminal':return startQuickTerminal(arg||'PowerShell')
    case 'quickTermMenu':return openQuickMenu(button)
    case 'launch':return launch(data.repos[arg].repoPath)
    case 'chooseProject':return chooseWorkspace($('#launch [name=fullscreen]').checked,$('#launch [name=cwd]').value)
    case 'pick':{
      const picker=$('#workspacePicker')
      const path=await kin.folder()
      if(path&&modal.open&&picker.isConnected)return launch(path,picker.dataset.fullscreen==='true')
      break
    }
    case 'addWorkspace':closeMoreMenu();return chooseWorkspace(isFullscreen())
    case 'addPane':closeMoreMenu();return openAddPane()
    case 'closePane':return closePane(Number(arg))
    case 'resume':return resume(teams.get(Number(arg)))
    case 'sessions':return sessionMenu(Number(arg))
    case 'resync':return resyncPane(Number(arg))
    case 'inbox':return openInboxMenu(Number(arg))
    case 'promptMsg':return promptInboxMessage(...arg.split(',').map(Number))
    case 'copyMsg':return copyInboxMessage(...arg.split(',').map(Number))
    case 'attach':return attachSession(...arg.split(',').map(Number))
    case 'end':return endSession(...arg.split(',').map(Number))
    case 'zoom':return maximise(Number(arg))
    case 'zoomTo':return zoomTo(Number(arg))
    case 'unzoom':return team?.zoom!==-1&&maximise(team.zoom)
    case 'fullscreen':closeMoreMenu();return setFullscreen(!isFullscreen())
    case 'attachImage':closeMoreMenu();return window.kinVoice?.pickImageForActivePane?.()
    case 'voice':closeMoreMenu();return window.kinVoice?.toggle?.()
    case 'alerts':closeMoreMenu();return window.kinAlerts?.toggleMenu?.(button)
    case 'gitDiff':closeMoreMenu();return window.kinGitDrawer?.toggle?.()
    case 'workspaceMore':return openMoreMenu(button)
    case 'clearLastSession':
      kinStore.set('kin.lastSession.v1',null)
      render()
      return
    case 'reopenLast':return reopenLastWorkspaces()
    case 'immersive':{
      closeMoreMenu()
      const hidden=work.classList.toggle('immersive')
      work.classList.remove('peek')
      focusPane(team.active)
      break
    }
    case 'history':closeMoreMenu();return journal(teamProject()?keyOf(teamProject()):'')
    case 'home':closeMoreMenu();return navigate('dashboard')
    case 'stop':{
      closeMoreMenu()
      const w=arg?teams.get(Number(arg)):team
      if(!w||!await kin.stop(w.id))return
      clearTimeout(w.busyTimer)
      w.observers.forEach(o=>o?.disconnect())
      w.terms.forEach(t=>t?.dispose())
      teams.delete(w.id)
      if(w!==team){
        if(team)renderWorkspaceTabs(team)
        refreshWorkspaceIndicators()
        if(page==='dashboard'||page==='project'||page==='repositories')render()
        return
      }
      team=teams.values().next().value
      if(team)return resume()
      work.replaceChildren()
      work.className=''
      navigate('dashboard')
    }
  }
}
work.addEventListener('dblclick',e=>{
  if(e.target.closest('.strip')&&!e.target.closest('button'))maximise(Number(e.target.closest('article').dataset.pane))
})
let peekHideTimer=null
function showImmersiveBar(){
  if(!work.classList.contains('immersive'))return
  clearTimeout(peekHideTimer)
  peekHideTimer=null
  work.classList.add('peek')
}
function scheduleHideImmersiveBar(){
  clearTimeout(peekHideTimer)
  peekHideTimer=setTimeout(()=>{
    peekHideTimer=null
    if(!work.querySelector('.bar:hover')&&!work.querySelector('.bar:focus-within')){
      work.classList.remove('peek')
    }
  },340)
}
work.addEventListener('pointermove',e=>{
  if(!work.classList.contains('immersive'))return
  const rect=work.getBoundingClientRect()
  const y=e.clientY-rect.top
  if(y<=10||e.target.closest('.bar'))showImmersiveBar()
  else if(work.classList.contains('peek')&&y>46&&!peekHideTimer)scheduleHideImmersiveBar()
})
work.addEventListener('pointerleave',()=>{
  if(work.classList.contains('immersive')&&work.classList.contains('peek'))scheduleHideImmersiveBar()
})
work.addEventListener('auxclick',e=>{
  if(e.button!==1)return
  const tab=e.target.closest('.workspaceTab')
  if(tab){e.preventDefault();terminalAction('stop',tab.dataset.workspaceId).catch(report)}
})
let tabDrag=null, suppressTabClick=false
work.addEventListener('pointerdown',e=>{
  if(e.button!==0||e.target.closest('.tabClose'))return
  const tab=e.target.closest('.workspaceTab')
  const strip=tab?.closest('.workspaceTabs')
  if(!tab||!strip||teams.size<2)return
  const id=Number(tab.dataset.workspaceId)
  if(!teams.has(id))return
  tabDrag={id,strip,startX:e.clientX,active:false,pointerId:e.pointerId}
})
window.addEventListener('pointermove',e=>{
  if(!tabDrag||e.pointerId!==tabDrag.pointerId)return
  if(!tabDrag.active){
    if(Math.abs(e.clientX-tabDrag.startX)<6)return
    tabDrag.active=true
    tabDrag.strip.classList.add('reordering')
    tabDrag.strip.querySelector(`.workspaceTab[data-workspace-id="${tabDrag.id}"]`)?.classList.add('dragging')
  }
  const tabs=[...tabDrag.strip.querySelectorAll('.workspaceTab')]
  const draggedIdx=tabs.findIndex(el=>Number(el.dataset.workspaceId)===tabDrag.id)
  if(draggedIdx===-1)return
  let targetIdx=draggedIdx
  for(let i=0;i<tabs.length;i++){
    if(i===draggedIdx)continue
    const rect=tabs[i].getBoundingClientRect()
    const mid=rect.left+rect.width/2
    if(i<draggedIdx&&e.clientX<mid){targetIdx=i;break}
    if(i>draggedIdx&&e.clientX>mid){targetIdx=i}
  }
  if(targetIdx!==draggedIdx&&reorderWorkspaceTab(tabDrag.id,targetIdx)){
    renderWorkspaceTabs(team)
    const nextStrip=work.querySelector('.workspaceTabs')
    if(nextStrip){
      tabDrag.strip=nextStrip
      nextStrip.classList.add('reordering')
      nextStrip.querySelector(`.workspaceTab[data-workspace-id="${tabDrag.id}"]`)?.classList.add('dragging')
    }
  }
})
function finishTabDrag(e){
  if(!tabDrag||(e&&e.pointerId!==tabDrag.pointerId))return
  const wasActive=tabDrag.active
  tabDrag.strip.classList.remove('reordering')
  tabDrag.strip.querySelector('.workspaceTab.dragging')?.classList.remove('dragging')
  tabDrag=null
  if(wasActive){
    suppressTabClick=true
    setTimeout(()=>{suppressTabClick=false},0)
  }
}
window.addEventListener('pointerup',finishTabDrag)
window.addEventListener('pointercancel',finishTabDrag)
work.addEventListener('click',e=>{
  if(suppressTabClick&&e.target.closest('.workspaceTab')){
    e.preventDefault()
    e.stopImmediatePropagation()
    suppressTabClick=false
  }
},true)
work.addEventListener('keydown',e=>{
  if(!e.altKey||!['ArrowLeft','ArrowRight'].includes(e.key))return
  const tab=e.target.closest('.workspaceTab')
  if(!tab||teams.size<2)return
  const id=Number(tab.dataset.workspaceId)
  const index=[...teams.keys()].indexOf(id)
  const next=index+(e.key==='ArrowRight'?1:-1)
  if(reorderWorkspaceTab(id,next)){
    e.preventDefault()
    renderWorkspaceTabs(team)
    work.querySelector(`.workspaceTab[data-workspace-id="${id}"] .tabSelect`)?.focus()
  }
})
work.addEventListener('pointerdown',e=>{
  const pane=e.target.closest('article')
  if(!pane||e.target.closest('button')||!team)return
  const slot=Number(pane.dataset.pane)
  const id=team.slots[slot]
  if(!isMyController(team,id)&&(!window.__KIN_REMOTE__||window.innerWidth>=900)){
    focusPane(slot)
  }
})
work.addEventListener('focusin',e=>{
  const pane=e.target.closest('article')
  if(!pane||e.target.closest('button')||!team)return
  const slot=Number(pane.dataset.pane)
  const id=team.slots[slot]
  if(slot!==team.active||!isMyController(team,id))focusPane(slot)
})
document.addEventListener('keydown',e=>{
  if(work.hidden||!team||modal.open||$('#confirmDialog')?.open||menuSlot!==-1||inboxSlot!==-1||quickAnchor||moreAnchor||document.getElementById('alertsMenu')?.matches(':popover-open'))return
  if(e.altKey&&e.shiftKey&&e.code==='KeyI'){e.preventDefault();terminalAction('immersive')}
  if(e.altKey&&e.shiftKey&&e.code==='KeyV'){e.preventDefault();terminalAction('voice')}
  const {zoom}=team
  if(e.key==='Escape'&&(zoom!==-1||work.classList.contains('immersive'))){
    e.preventDefault()
    e.stopPropagation()
    if(zoom!==-1)maximise(zoom)
    else terminalAction('immersive')
  }
},true)
const receiving=id=>teams.get(id)||(starting?.id===id?starting:null)
kin.output(({workspace,id,data})=>{
  const w=receiving(workspace)
  if(w?.terms[id]){
    // Only tie ConPTY backpressure to xterm's write callback when the pane is actually visible;
    // detached workspace tabs or hidden/zoomed panes ack immediately so they never stall ConPTY.
    const box=w.boxes[id]
    const visible=w===team&&!work.hidden&&!!box?.isConnected&&!box.closest('article')?.hidden
    if(visible)w.terms[id].write(data,()=>kin.ack(workspace,id,data.length))
    else{
      kin.ack(workspace,id,data.length)
      w.terms[id].write(data)
    }
  }else{
    kin.ack(workspace,id,data.length)
    if(w?.pending[id]&&starting===w)w.pending[id].push(data)
  }
  if(w&&isWorkOutput(w,id,data))markPaneWorking(w,id)
})
kin.exit(({workspace,id,exitCode})=>{
  const w=receiving(workspace)
  if(!w)return
  w.alive[id]=false
  if(w.busyUntil)w.busyUntil[id]=0
  if(w.attention)w.attention[id]=null
  syncWorkspaceActivity(w)
  const status=w.root.querySelector(`[data-pane="${w.slots.indexOf(id)}"] .state`)
  updateStrips(w)
  if(status)status.textContent=`Exited · ${exitCode}`
  if(team)renderWorkspaceTabs(team)
  if(page==='dashboard'||page==='project'||page==='repositories')render()
  else refreshWorkspaceIndicators()
})
kin.fullscreenChanged(enabled=>{
  if(enabled&&work.hidden)return setFullscreen(false)
  syncFullscreen(enabled)
})
function whenVisible(){
  if(!document.hidden)scheduleRefresh()
}
document.addEventListener('visibilitychange',()=>{whenVisible();if(!document.hidden)refreshLimits(team)})
kin.changed(whenVisible)
kin.usageChanged(()=>refreshLimits(team))
kin.open(args=>launch(args.path,args.fullscreen).catch(report))
function hydrateTerminalSnapshot(w,id){
  if(!kin.snapshot)return
  kin.snapshot(w.id,id).then(snap=>{
    const term=w.terms[id]
    if(!snap||!term||teams.get(w.id)!==w)return
    if((!isMyController(w,id)||(window.__KIN_MOBILE_PAN__&&window.innerWidth<900))&&snap.cols&&snap.rows){
      applyPassiveResize(w,id,snap.cols,snap.rows)
    }
    if(snap.data){
      term.reset()
      term.write(snap.data,()=>syncTerminalViewport(w,id))
    }else{
      syncTerminalViewport(w,id)
    }
  }).catch(()=>{})
}
function attachRemoteWorkspace(remote){
  if(remote.id>serial)serial=remote.id
  const isTerm=remote.kind==='terminal'
  const layout=isTerm?'single':(Object.hasOwn(layouts,remote.layout)?remote.layout:'single')
  const w={
    id:remote.id,
    cwd:remote.cwd,
    kind:remote.kind,
    shellName:remote.shellName||remote.providers[0]||'PowerShell',
    layout,
    twoPaneLayout:remote.twoPaneLayout||'columns',
    connected:!!remote.connected,
    resume:!!remote.resume,
    providers:remote.providers.slice(),
    paneNames:layouts[layout].panes,
    slots:remote.slots.slice(),
    boxes:[],
    alive:remote.alive.slice(),
    terms:[],
    fits:[],
    limits:remote.limits?remote.limits.slice():[],
    branches:remote.branches?remote.branches.slice():[],
    observers:[],
    pending:remote.providers.map(()=>[]),
    active:0,
    zoom:-1,
    messages:remote.messages?remote.messages.map(m=>({...m})):[],
    startedAt:remote.startedAt||Date.now(),
    paneStartedAt:remote.paneStartedAt?remote.paneStartedAt.slice():[],
    lastInputAt:remote.providers.map(()=>0),
    lastInputEnter:remote.providers.map(()=>false),
    busyUntil:remote.busyUntil?remote.busyUntil.slice():[],
    attention:Array.isArray(remote.attention)?remote.attention.map(a=>a?{...a}:null):[],
    working:false,
    busyTimer:null,
    dims:remote.dims||{},
    controllers:remote.controllers||{},
    root:document.createElement('div')
  }
  teams.set(w.id,w)
  if(isTerm){
    w.root.className='workspaceBody terminalWorkspace'
    w.root.innerHTML=`${workspaceBar(w)}
      <div class="grid single"><article data-pane="0"><div class="strip">
      <span class="termTitle">${icon('terminal')}<span>${h(w.shellName)}</span></span><span class="paneBranch" hidden></span><span class="state"></span><span class="limit" hidden></span>
      </div><div class="terminal" id="term0"></div></article></div>`
    w.boxes[0]=w.root.querySelector('#term0')
  }else{
    w.root.className='workspaceBody'
    w.root.innerHTML=workspaceBar(w)
    rebuildWorkspaceGrid(w)
  }
  syncWorkspaceActivity(w)
  return w
}
function syncWorkspacesFromHost(list){
  if(!Array.isArray(list))return
  const seen=new Set()
  let structureChanged=false
  for(const remote of list){
    if(remote.id>serial)serial=remote.id
    seen.add(remote.id)
    if(starting?.id===remote.id)continue
    let w=teams.get(remote.id)
    if(!w){
      attachRemoteWorkspace(remote)
      structureChanged=true
      continue
    }
    w.connected=!!remote.connected
    w.dims=remote.dims||w.dims||{}
    w.controllers=remote.controllers||w.controllers||{}
    if(Array.isArray(remote.messages))w.messages=remote.messages.map(m=>({...m}))
    if(Array.isArray(remote.busyUntil))w.busyUntil=remote.busyUntil.slice()
    const prevAttnKey=JSON.stringify(w.attention||[])
    if(Array.isArray(remote.attention))w.attention=remote.attention.map(a=>a?{...a}:null)
    const attnChanged=JSON.stringify(w.attention||[])!==prevAttnKey
    if(Array.isArray(remote.branches)&&remote.branches.length)w.branches=remote.branches.slice()
    if(Array.isArray(remote.limits)&&remote.limits.length)w.limits=remote.limits.slice()
    if(w.mutatingSession!=null){
      updateStrips(w)
      if(attnChanged)updateTabActivity(w)
      syncWorkspaceActivity(w)
      continue
    }
    for(let i=0;i<remote.providers.length;i++){
      if(remote.providers[i]&&!w.providers[i]){
        w.providers[i]=remote.providers[i]
        w.alive[i]=!!remote.alive[i]
        w.pending[i]=w.pending[i]||[]
        if(!w.boxes[i]){
          const box=document.createElement('div')
          box.className='terminal'
          box.id='term'+i
          w.boxes[i]=box
        }
        structureChanged=true
      }
      if(i<remote.alive.length)w.alive[i]=!!remote.alive[i]
    }
    const slotsChanged=remote.kind!=='terminal'&&
      (remote.layout!==w.layout||remote.slots.length!==w.slots.length||remote.slots.some((s,idx)=>w.slots[idx]!==s))
    if(slotsChanged&&Object.hasOwn(layouts,remote.layout)){
      w.layout=remote.layout
      w.twoPaneLayout=remote.twoPaneLayout||w.twoPaneLayout
      w.slots=remote.slots.slice()
      if(w.zoom>=w.slots.length)w.zoom=-1
      w.active=Math.min(w.active,w.slots.length-1)
      rebuildWorkspaceGrid(w)
      structureChanged=true
    }
    if(w===team&&!work.hidden)ensureWorkspaceTerminals(w)
    updateStrips(w)
    if(attnChanged){
      updateTabActivity(w)
      structureChanged=true
    }
    syncWorkspaceActivity(w)
  }
  for(const [id,w] of [...teams.entries()]){
    if(seen.has(id)||starting?.id===id)continue
    clearTimeout(w.busyTimer)
    w.observers.forEach(o=>o?.disconnect())
    w.terms.forEach(t=>t?.dispose())
    teams.delete(id)
    structureChanged=true
    if(team===w){
      team=teams.values().next().value||null
      if(page==='workspace'){
        if(team)resume(team,isFullscreen())
        else{
          work.replaceChildren()
          work.className=''
          navigate('dashboard')
        }
      }
    }
  }
  if(team)renderWorkspaceTabs(team)
  if(structureChanged){
    refreshWorkspaceIndicators()
    if(page==='dashboard'||page==='project'||page==='repositories')render()
  }
  window.dispatchEvent(new CustomEvent('kin:workspaces-synced'))
}
kin.workspaceState?.(payload=>{
  if(payload?.workspaces)syncWorkspacesFromHost(payload.workspaces)
})
kin.resized?.(({workspace,id,cols,rows,controllerId})=>{
  const w=teams.get(workspace)
  if(!w)return
  w.dims=w.dims||{}
  w.dims[id]={cols,rows}
  w.controllers=w.controllers||{}
  w.controllers[id]=controllerId
  const mine=myClientId()
  if(controllerId&&controllerId!==mine){
    // Keep passive viewer xterm grid matched to ConPTY dimensions so TUI cursor math never garbles.
    applyPassiveResize(w,id,cols,rows)
  }else if(controllerId===mine&&w.terms[id]&&w.boxes[id]?.isConnected&&w.boxes[id].clientWidth){
    const panMode=!!(window.__KIN_MOBILE_PAN__&&window.innerWidth<900)
    if(!panMode){
      w.fits[id]?.fit()
      const t=w.terms[id]
      if(t&&(t.cols!==cols||t.rows!==rows))kin.claimResize?.(w.id,id,t.cols,t.rows)
    }
  }
  window.dispatchEvent(new CustomEvent('kin:pty-resized',{detail:{workspace,id,cols,rows,controllerId}}))
})
kin.initial().then(info=>{
  appVersion=info.version
  commands=info.commands
  if(Array.isArray(info.shells)&&info.shells.length)quickShellNames=info.shells
  background=info.background
  if(info.store)kinStore.hydrate(info.store)
  kinStore.migrateLocalStorage()
  data.repos=withFolders([])
  if(Array.isArray(info.workspaces)&&info.workspaces.length){
    syncWorkspacesFromHost(info.workspaces)
  }
  refresh()
  setInterval(whenVisible,20000)
  if(info.notice)toast(info.notice)
  if(info.launch)return launch(info.launch.path,info.launch.fullscreen)
}).catch(report)
