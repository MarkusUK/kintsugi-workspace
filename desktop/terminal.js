'use strict'
let team=null, commands=[], serial=0, starting=null
const teams=new Map()
const layouts={
  single:{name:'One pane',panes:['Terminal']},
  columns:{name:'Side by side',panes:['Left','Right']},
  stacked:{name:'Stacked',panes:['Top','Bottom']},
  trio:{name:'Three panes',panes:['Top','Bottom left','Bottom right']},
  quad:{name:'Four panes',panes:['Top left','Top right','Bottom left','Bottom right']}
}
const workspaceFor=path=>path&&[...teams.values()].find(w=>keyOf(teamProject(w))===keyOf({repoPath:path}))
function commandOptions(selected){
  const missing=selected&&!commands.includes(selected)
  return (missing?'<option value="" selected disabled>Unavailable · '+h(selected)+'</option>':'')+
    commands.map(c=>option(c,c==='codex'?'codex · shell default':c==='agy'?'agy · Antigravity':c,selected)).join('')
}
const work=$('#workspace')
// Keep the displayed path bound to the clicked card even if Log refreshes.
function chooseWorkspace(fullscreen=false,preferred=''){
  const recent=localStorage.getItem('lastFolder')
  const current=preferred||repo()?.repoPath||recent
  const choices=new Map()
  for(const dir of [current,recent]){
    if(dir)choices.set(keyOf({repoPath:dir}),{name:projectName(dir),repoPath:dir})
  }
  for(const w of teams.values())choices.set(keyOf(teamProject(w)),teamProject(w))
  for(const r of data.repos)if(r.repoPath)choices.set(keyOf(r),r)
  show('Open workspace',`<div id="workspacePicker">
    <div class="chooseSearch">${icon('search')}<input type="search" placeholder="Find a project or paste a folder path" aria-label="Find a project"></div>
    <div class="chooseHeader"><small>Local projects</small><span class="muted" id="choiceCount"></span></div>
    <div id="workspaceChoices"></div>
    <div class="chooseFooter">${button('pick','Browse folders','folder')}${button('page:settings','Scan settings','settings','link')}</div>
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
  return localStorage.getItem(key)??localStorage.getItem(prefix+cwd)
}
async function launch(path='',fullscreen=false){
  const existing=workspaceFor(path)
  if(existing)return resume(existing,fullscreen)
  if(!path)return chooseWorkspace(fullscreen)
  const initial=await kin.resolveFolder(path)
  const running=workspaceFor(initial)
  if(running)return resume(running,fullscreen)
  const saved=JSON.parse(readLayout('providers:',initial)||'[]')
  // Existing three-pane presets were stored as arrays of command labels.
  const choices=Array.isArray(saved)?saved:saved.providers
  const layout=Object.hasOwn(layouts,saved.layout)?saved.layout:'trio'
  show('Open workspace',`<form id="launch"><div class="chosenProject">
    ${icon('folder')}<div><strong>${h(projectName(initial))}</strong><div class="choicePath">${h(initial)}</div></div>
    ${btn('chooseProject','Change','link')}<input type="hidden" name="cwd" value="${h(initial)}"></div>
    <div class="layoutPicker" role="radiogroup" aria-label="Workspace layout">
      ${Object.entries(layouts).map(([id,l])=>`<label><input type="radio" name="layout" value="${id}" ${layout===id?'checked':''}>
        <span class="diagram ${id}" aria-hidden="true">${'<i></i>'.repeat(l.panes.length)}</span>${l.name}</label>`).join('')}
    </div>
    ${layouts.quad.panes.map((_,i)=>`<label class="paneChoice"><span></span><select required name="pane${i}">${commandOptions(choices[i])}</select></label>`).join('')}
    <label><input name="remember" type="checkbox" ${choices.length?'checked':''}> Remember layout, commands and environments for this folder</label>
    <label><input name="connected" type="checkbox" ${saved.connected?'checked':''}> Connect Codex and Claude to shared Memory and session inboxes via MCP</label>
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
async function startTeam(values){
  if(starting)return
  const layout=values.layout
  const paneNames=layouts[layout].panes
  const providers=paneNames.map((_,i)=>values['pane'+i])
  const w={id:++serial,connected:!!values.connected,providers,paneNames,slots:providers.map((_,i)=>i),boxes:[],alive:providers.map(()=>true),terms:[],fits:[],
    limits:[],branches:[],observers:[],pending:providers.map(()=>[]),active:layout==='trio'?1:0,zoom:-1,messages:[],root:document.createElement('div')}
  // A shell may produce output before the launch IPC returns.
  starting=w
  let result
  try {result=await kin.start(w.id,values.cwd,providers,w.connected)}
  finally {starting=null}
  if(result.existing)return resume(teams.get(result.existing),!!values.fullscreen)
  const {cwd}=result
  w.cwd=cwd
  teams.set(w.id,w)
  try{
    localStorage.setItem('lastFolder',cwd)
    const key='providers:'+keyOf({repoPath:cwd})
    if(values.remember)localStorage.setItem(key,JSON.stringify({layout,providers,connected:w.connected}))
    else localStorage.removeItem(key)
    if(key!=='providers:'+cwd)localStorage.removeItem('providers:'+cwd)
  }catch{toast('Could not save launch preferences.')}
  w.root.className='workspaceBody'
  w.root.innerHTML=`<div class="bar">
    ${tool('toggleSidebar','menu','Show sidebar')}
    ${btn('home',icon('grid')+'Dashboard','home','Dashboard')}
    <select class="workspaceSelect" aria-label="Switch workspace" title="${h(cwd)}"></select>
    ${tool('addWorkspace','plus','Open another workspace')}
    <div class="row">${button('history','Activity','log')}${tool('immersive','focus','Hide toolbar · Alt+Shift+I')}
    ${tool('fullscreen','expand','Enter full screen')}${btn('stop','Stop workspace','danger')}</div></div>
    <div class="grid ${layout}">${providers.map((name,i)=>`<article data-pane="${i}"><div class="strip">
    ${btn('sessions:'+i,'','switcher','Switch session in pane '+(i+1))}<span class="paneBranch" hidden></span><span class="state"></span><span class="limit" hidden></span>
    ${tool('mail:'+i,'mail','Messages for pane '+(i+1))}${providers.length>1?tool('zoom:'+i,'expand','Maximise pane '+(i+1)):''}</div>
    <div class="terminal" id="term${i}"></div></article>`).join('')}
    ${['columns','trio','quad'].includes(layout)?'<div class="sizer vertical" data-dimension="width" role="separator" tabindex="0" aria-label="Left pane width" aria-orientation="vertical"></div>':''}
    ${['stacked','trio','quad'].includes(layout)?'<div class="sizer horizontal" data-dimension="height" role="separator" tabindex="0" aria-label="Top pane height"></div>':''}</div>`
  w.root.querySelectorAll('.sizer').forEach(bar=>bindDivider(bar,cwd,layout))
  resume(w,!!values.fullscreen)
  providers.forEach((_,i)=>installTerminal(w,i,$('#term'+i)))
  focusPane(w.active)
}
function installTerminal(workspace,i,box){
    workspace.boxes[i]=box
    const colors=getComputedStyle(document.documentElement)
    const term=new Terminal({
      fontFamily:'"Cascadia Mono", "Symbols Nerd Font Mono", "MesloLGS NF", "CaskaydiaCove Nerd Font Mono", "JetBrainsMono Nerd Font Mono", Consolas, monospace',fontSize:14,lineHeight:1.12,scrollback:10000,
      cursorBlink:true,theme:{background:'#000000',black:'#000000',foreground:'#f4efe6',cursor:'#e7bf78',selectionBackground:'#85663799',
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
    workspace.terms[i]=term
    workspace.fits[i]=fit
    term.onResize(({cols,rows})=>kin.resize(workspace.id,i,cols,rows))
    term.onData(chunk=>{if(workspace.alive[i])kin.input(workspace.id,i,chunk)})
    term.attachCustomKeyEventHandler(e=>{
      if((e.ctrlKey&&!e.altKey&&!e.metaKey&&e.key.toLowerCase()==='v')||
          (e.shiftKey&&!e.ctrlKey&&e.key==='Insert')){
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
      if(e.ctrlKey&&e.key.toLowerCase()==='c'&&(term.hasSelection()||e.shiftKey)){
        if(e.type==='keydown'&&term.hasSelection())kin.copy(term.getSelection())
        e.preventDefault()
        return false
      }
      return !(e.altKey&&e.shiftKey&&e.code==='KeyI')
    })
    function pasteText(text){
      if(!text)return
      if(!/[\n\r]/.test(text)||confirm(`Paste multiple lines into session ${i+1}?\n\n${text.slice(0,1000)}`))term.paste(text)
    }
    box.addEventListener('paste',event=>{
      event.preventDefault()
      event.stopImmediatePropagation()
      pasteText(event.clipboardData?.getData('text/plain'))
    },true)
    const observer=new ResizeObserver(()=>{if(box.clientWidth&&box.clientHeight)fit.fit()})
    observer.observe(box)
    workspace.observers[i]=observer
    fit.fit()
    kin.resize(workspace.id,i,term.cols,term.rows)
    workspace.pending[i].forEach(chunk=>term.write(chunk))
    workspace.pending[i]=[]
}

function paintLimit(w,slot,pane){
  const id=w.slots[slot],meter=pane.querySelector('.limit')
  const limit=w.limits[id]
  meter.hidden=!w.alive[id]||!limit||limit.reset<=Date.now()
  if(meter.hidden)return
  meter.title='Last Codex reading at '+clock(limit.at)+' · '+limit.left+'% left in 5 hours · resets '+new Date(limit.reset).toLocaleString()
  meter.setAttribute('aria-label',meter.title)
  meter.innerHTML='<span>5h · '+limit.left+'% left</span><meter min="0" max="100" low="15" high="35" optimum="100" value="'+limit.left+'"></meter>'
}
async function refreshLimits(w){
  if(!w||w!==team||work.hidden||document.hidden||w.readingLimits)return
  w.readingLimits=true
  try{
    for(const {id,limit} of await kin.usage(w.id))w.limits[id]=limit
    w.root.querySelectorAll('article').forEach((pane,slot)=>paintLimit(w,slot,pane))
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
setInterval(()=>refreshBranches(team),3000)
const sessionName=(w,id)=>w.providers[id]+' · '+(id+1)
function updateStrips(w){
  w.root.querySelectorAll('article').forEach((pane,slot)=>{
    const id=w.slots[slot]
    paintBranch(w,slot,pane)
    paintLimit(w,slot,pane)
    const name=sessionName(w,id)
    const button=pane.querySelector('.switcher')
    button.innerHTML=icon('terminal')+'<span>'+h(name)+'</span> ▾'
    button.title='Switch session · '+name
    button.setAttribute('aria-expanded',String(slot===menuSlot&&w===team))
    pane.querySelector('.state').textContent=w.alive[id]?'Running':'Exited'
    const mail=pane.querySelector('[data-action^="mail:"]')
    if(!mail)return
    const count=w.messages.filter(m=>m.to===id&&!m.read).length
    mail.classList.toggle('unread',!!count)
    mail.innerHTML=icon('mail')+(count||'')
    mail.title='Messages · '+name+(count?' · '+count+' unread':'')
  })
}

let menuSlot=-1
const menu=document.createElement('div')
menu.id='sessionMenu'
menu.popover='manual'
document.body.append(menu)
function closeMenu(){
  menu.hidePopover()
  if(menuSlot!==-1)work.querySelectorAll('.switcher')[menuSlot]?.setAttribute('aria-expanded','false')
  menuSlot=-1
}
function dismissOutside(event){
  if(menuSlot!==-1&&!menu.contains(event.target)&&!event.target.closest('.switcher'))closeMenu()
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
window.addEventListener('resize',closeMenu)
function sessionMenu(slot){
  if(menuSlot===slot)return closeMenu()
  closeMenu()
  const w=team
  const current=w.slots[slot]
  const anchor=work.querySelectorAll('.switcher')[slot]
  const available=w.providers.map((name,id)=>{
    if(!name||id===current)return ''
    const visible=w.slots.indexOf(id)
    const info=visible===-1?'Parked':w.paneNames[visible]
    return '<div>'+btn('attach:'+slot+','+id,h(sessionName(w,id))+'<span>'+info+(w.alive[id]?'':' · exited')+'</span>','swap')+
      (visible===-1?btn('end:'+slot+','+id,w.alive[id]?'Stop':'Discard','danger'):'')+'</div>'
  }).join('')
  menu.innerHTML=available+'<form id="newSession"><select aria-label="New session" name="command">'+
    commandOptions()+'</select><button>Park current and start</button></form>'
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
  menu.style.left=Math.min(rect.left,innerWidth-menu.offsetWidth-6)+'px'
  menu.style.top=(menu.offsetHeight+6<=below?rect.bottom+3:rect.top-menu.offsetHeight-3)+'px'
  menu.querySelector('button').focus()
}

async function newSession(w,slot,command){
  const id=w.providers.length
  w.pending[id]=[]
  w.alive[id]=true
  try{
    if(!await kin.newSession(w.id,id,command))return
    w.providers[id]=command
  }finally{
    if(!w.providers[id])w.alive[id]=false
  }
  const box=document.createElement('div')
  box.className='terminal'
  box.id='term'+id
  w.boxes[id]=box
  attachSession(slot,id,w)
  installTerminal(w,id,box)
  refreshLimits(w)
  refreshBranches(w)
  refreshWorkspaceIndicators()
  if(w===team)focusPane(slot)
}
function attachSession(slot,id,w=team){
  closeMenu()
  const other=w.slots.indexOf(id)
  const old=w.slots[slot]
  w.boxes[old].remove()
  if(other!==-1)w.slots[other]=old
  w.slots[slot]=id
  const panes=w.root.querySelectorAll('article')
  for(const index of [slot,other]){
    if(index!==-1)panes[index].append(w.boxes[w.slots[index]])
  }
  updateStrips(w)
  if(w===team)focusPane(slot)
}
async function endSession(slot,id){
  const w=team
  if(w.slots.includes(id)||!await kin.endSession(w.id,id))return
  w.alive[id]=false
  w.observers[id].disconnect()
  w.terms[id].dispose()
  for(const list of [w.providers,w.terms,w.observers,w.fits,w.boxes])delete list[id]
  if(w===team)closeMenu()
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
  closeMenu()
  setFullscreen(false)
  work.hidden=true
  $('main').hidden=false
}
function resume(w=team,fullscreen=isFullscreen()){
  modal.close()
  closeMenu()
  team=w
  page='workspace'
  selected=keyOf(teamProject())
  setProject(teamProject())
  $('main').hidden=true
  work.hidden=false
  work.replaceChildren(w.root)
  work.className=w.zoom===-1?'':'solo'
  const picker=work.querySelector('.workspaceSelect')
  const all=[...teams.values()]
  picker.innerHTML=all.map(t=>{
    const name=projectName(t.cwd)
    return option(t.id,all.some(o=>o!==t&&projectName(o.cwd)===name)?t.cwd:name,w.id)
  }).join('')
  picker.onchange=()=>resume(teams.get(Number(picker.value)))
  updateStrips(w)
  refreshBranches(w)
  refreshLimits(w)
  sidebar()
  setFullscreen(fullscreen)
  window.scrollTo(0,0)
  focusPane(w.active)
}
function focusPane(i){
  team.active=i
  // Refit the newly attached session even if its box was hidden at the last resize.
  const id=team.slots[i]
  if(team.boxes[id]?.clientWidth)team.fits[id]?.fit()
  work.querySelectorAll('article').forEach(a=>a.classList.toggle('active',Number(a.dataset.pane)===i))
  team.terms[team.slots[i]]?.focus()
}
function maximise(i){
  if(team.slots.length===1)return
  const zoom=team.zoom=team.zoom===i?-1:i
  work.classList.toggle('solo',zoom!==-1)
  work.querySelectorAll('article').forEach((a,j)=>{
    a.hidden=zoom!==-1&&zoom!==j
    a.querySelector('.strip button:last-child').outerHTML=tool('zoom:'+j,zoom===j?'small':'expand',zoom===j?'Restore split':'Maximise pane '+(j+1))
  })
  focusPane(i)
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
async function terminalAction(type,arg){
  switch(type){
    case 'powershell':{
      const form=modal.open&&$('#launch')
      await kin.powershell(form?form.elements.cwd.value:project.repoPath)
      if(form&&form.isConnected)modal.close()
      break
    }
    case 'launch':return launch(data.repos[arg].repoPath)
    case 'chooseProject':return chooseWorkspace($('#launch [name=fullscreen]').checked,$('#launch [name=cwd]').value)
    case 'pick':{
      const picker=$('#workspacePicker')
      const path=await kin.folder()
      if(path&&modal.open&&picker.isConnected)return launch(path,picker.dataset.fullscreen==='true')
      break
    }
    case 'addWorkspace':return chooseWorkspace(isFullscreen())
    case 'resume':return resume(teams.get(Number(arg)))
    case 'mail':return sessionMail(team,Number(arg))
    case 'sessions':return sessionMenu(Number(arg))
    case 'attach':return attachSession(...arg.split(',').map(Number))
    case 'end':return endSession(...arg.split(',').map(Number))
    case 'zoom':return maximise(Number(arg))
    case 'fullscreen':return setFullscreen(!isFullscreen())
    case 'immersive':work.classList.toggle('immersive');focusPane(team.active);break
    case 'history':return journal(keyOf(teamProject()))
    case 'home':return navigate('dashboard')
    case 'stop':{
      const w=team
      if(!await kin.stop(w.id))return
      w.observers.forEach(o=>o.disconnect())
      w.terms.forEach(t=>t.dispose())
      teams.delete(w.id)
      if(w!==team)return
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
work.addEventListener('focusin',e=>{
  const pane=e.target.closest('article')
  if(pane&&!e.target.closest('button')&&Number(pane.dataset.pane)!==team.active)focusPane(Number(pane.dataset.pane))
})
document.addEventListener('keydown',e=>{
  if(work.hidden||modal.open||menuSlot!==-1)return
  if(e.altKey&&e.shiftKey&&e.code==='KeyI'){e.preventDefault();terminalAction('immersive')}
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
  if(w?.terms[id])w.terms[id].write(data)
  else w?.pending[id]?.push(data)
})
kin.exit(({workspace,id,exitCode})=>{
  const w=receiving(workspace)
  if(!w)return
  w.alive[id]=false
  const status=w.root.querySelector(`[data-pane="${w.slots.indexOf(id)}"] .state`)
  updateStrips(w)
  if(status)status.textContent=`Exited · ${exitCode}`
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
document.addEventListener('visibilitychange',whenVisible)
kin.changed(whenVisible)
kin.open(args=>launch(args.path,args.fullscreen).catch(report))
kin.initial().then(info=>{
  appVersion=info.version
  commands=info.commands
  background=info.background
  data.repos=withFolders([])
  refresh()
  setInterval(whenVisible,20000)
  if(info.notice)toast(info.notice)
  if(info.launch)return launch(info.launch.path,info.launch.fullscreen)
}).catch(report)
