'use strict'
let team=null, commands=[], active=1, zoom=-1
const work=$('#workspace')
// Keep the displayed path bound to the clicked card even if Log refreshes.
function chooseWorkspace(fullscreen=false,preferred=''){
  const recent=localStorage.getItem('lastFolder')
  const current=preferred||repo()?.repoPath||recent
  const choices=new Map()
  for(const dir of [current,recent]){
    if(dir)choices.set(keyOf({repoPath:dir}),{name:projectName(dir),repoPath:dir})
  }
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
      <span class="choiceMeta">${r.repoPath===recent?'Last opened':r.branch?icon('branch')+h(r.branch):''}</span>${icon('next')}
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

async function launch(path='',fullscreen=false){
  if(team){
    if(path&&path.toLowerCase()!==team.cwd.toLowerCase())return show('Workspace already running',`<p>${h(team.cwd)}</p><p>Close these sessions before starting another project.</p>${btn('resume','Return to workspace','cta')}`)
    return resume()
  }
  if(!path)return chooseWorkspace(fullscreen)
  const initial=path
  const choices=JSON.parse(localStorage.getItem('providers:'+initial)||'[]')
  show('Open workspace',`<form id="launch"><div class="chosenProject">
    ${icon('folder')}<div><strong>${h(projectName(initial))}</strong><div class="choicePath">${h(initial)}</div></div>
    ${btn('chooseProject','Change','link')}<input type="hidden" name="cwd" value="${h(initial)}"></div>
    ${['Top','Bottom left','Bottom right'].map((slot,i)=>`<label>${slot}<select name="pane${i}">${commands.map(c=>option(c,c,choices[i])).join('')}</select></label>`).join('')}
    <label><input name="remember" type="checkbox" ${choices.length?'checked':''}> Remember these commands for this folder</label>
    <label><input name="fullscreen" type="checkbox" ${fullscreen?'checked':''}> Full screen</label>
    <p class="muted">All three panes start in this folder using your Windows PowerShell profile. Only open trusted projects.</p>
    <button class="cta">Review launch</button></form>`)
}
async function startTeam(values){
  if(team)return
  const providers=[values.pane0,values.pane1,values.pane2]
  const workspace={providers,slots:[0,1,2],boxes:[],alive:[true,true,true],terms:[],fits:[],observers:[],pending:[[],[],[]],cwd:values.cwd}
  team=workspace
  let cwd
  try {cwd=await kin.start(values.cwd,providers,!!values.fullscreen)}
  catch(err){team=null;throw err}
  if(!cwd){team=null;return}
  team.cwd=cwd
  try{
    localStorage.setItem('lastFolder',cwd)
    if(values.remember)localStorage.setItem('providers:'+cwd,JSON.stringify(providers))
    else localStorage.removeItem('providers:'+cwd)
  }catch{toast('Could not save launch preferences.')}
  zoom=-1
  active=1
  work.innerHTML=`<div class="bar">${btn('home',logo,'home','Dashboard')}<strong title="${h(cwd)}">${h(projectName(cwd))}</strong>
    <span class="muted">${h(data.repos.find(r=>keyOf(r)===keyOf({repoPath:cwd}))?.branch||'Local folder')}</span>
    <div class="row">${tool('requestReview','review','Review selected terminal text')}${button('history','Activity','log')}${tool('immersive','focus','Hide toolbar · Alt+Shift+I')}
    ${tool('fullscreen','expand','Toggle full screen')}${btn('stop','Stop workspace','danger')}</div></div>
    <div class="grid">${providers.map((name,i)=>`<article data-pane="${i}"><div class="strip">
    ${btn('sessions:'+i,icon('terminal')+' '+h(name)+' · '+(i+1)+' ▾','switcher','Switch session in pane '+(i+1))}<span class="state">${team.alive[i]?'Running':'Exited'}</span>${tool('zoom:'+i,'expand','Maximise pane '+(i+1))}</div>
    <div class="terminal" id="term${i}"></div></article>`).join('')}
    <div class="sizer vertical" data-dimension="width" role="separator" tabindex="0" aria-label="Lower pane width" aria-orientation="vertical"></div>
    <div class="sizer horizontal" data-dimension="height" role="separator" tabindex="0" aria-label="Top pane height"></div></div>`
  resume()
  work.querySelectorAll('.sizer').forEach(bar=>bindDivider(bar,cwd))
  providers.forEach((_,i)=>installTerminal(i,$('#term'+i)))
  focusPane(1)
}
function installTerminal(i,box){
    const workspace=team
    team.boxes[i]=box
    const colors=getComputedStyle(document.documentElement)
    const term=new Terminal({
      fontFamily:'"Cascadia Mono", Consolas, monospace',fontSize:14,lineHeight:1.12,scrollback:10000,
      cursorBlink:true,theme:{background:'#11100f',foreground:'#f4efe6',cursor:'#e7bf78',selectionBackground:'#85663799',
        scrollbarSliderBackground:colors.getPropertyValue('--scroll-rest').trim(),
        scrollbarSliderHoverBackground:colors.getPropertyValue('--scroll-hover').trim(),
        scrollbarSliderActiveBackground:colors.getPropertyValue('--scroll-active').trim()}
    })
    const fit=new FitAddon.FitAddon()
    term.loadAddon(fit)
    term.open(box)
    team.terms[i]=term
    team.fits[i]=fit
    term.onResize(({cols,rows})=>kin.resize(i,cols,rows))
    term.onData(chunk=>{if(workspace.alive[i])kin.input(i,chunk)})
    term.attachCustomKeyEventHandler(e=>{
      if(e.ctrlKey&&e.key.toLowerCase()==='c'&&(term.hasSelection()||e.shiftKey)){
        if(e.type==='keydown'&&term.hasSelection())kin.copy(term.getSelection())
        e.preventDefault()
        return false
      }
      return !(e.altKey&&e.shiftKey&&e.code==='KeyI')
    })
    box.addEventListener('paste',event=>{
      const text=event.clipboardData?.getData('text/plain')||''
      if(/[\n\r]/.test(text)){
        event.preventDefault()
        event.stopImmediatePropagation()
        if(confirm(`Paste multiple lines into session ${i+1}?\n\n${text.slice(0,1000)}`))term.paste(text)
      }
    },true)
    const observer=new ResizeObserver(()=>{if(box.clientWidth&&box.clientHeight)fit.fit()})
    observer.observe(box)
    team.observers[i]=observer
    fit.fit()
    kin.resize(i,term.cols,term.rows)
    team.pending[i].forEach(chunk=>term.write(chunk))
    team.pending[i]=[]
}

function sessionMenu(slot){
  const current=team.slots[slot]
  const line=id=>h(team.providers[id])+' · '+(id+1)
  const available=team.providers.map((name,id)=>{
    if(!name||id===current)return ''
    const visible=team.slots.indexOf(id)
    const info=visible===-1?'Parked':'Pane '+(visible+1)
    return '<div class="scope">'+btn('attach:'+slot+','+id,line(id)+' · '+info+(team.alive[id]?'':' · exited'),'plain')+
      (visible===-1?btn('end:'+slot+','+id,team.alive[id]?'Stop':'Discard','danger'):'')+'</div>'
  }).join('')
  show('Pane '+(slot+1)+' · '+line(current),
    '<p>Switch with a visible pane or resume a parked session. Parked sessions keep running and share the same files.</p>'+
    available+'<form id="newSession"><label>Start a fresh session<select name="command">'+
    commands.map(c=>option(c,c)).join('')+'</select></label><button class="cta">Park current and start</button></form>')
  $('#newSession').onsubmit=event=>{
    event.preventDefault()
    event.stopPropagation()
    const button=event.target.querySelector('button')
    if(button.disabled)return
    button.disabled=true
    newSession(slot,event.target.elements.command.value).catch(report).finally(()=>button.disabled=false)
  }
}
async function newSession(slot,command){
  const id=team.providers.length
  team.pending[id]=[]
  team.alive[id]=true
  try{
    if(!await kin.newSession(id,command))return
    team.providers[id]=command
  }finally{
    if(!team.providers[id])team.alive[id]=false
  }
  const box=document.createElement('div')
  box.className='terminal'
  box.id='term'+id
  team.boxes[id]=box
  attachSession(slot,id)
  installTerminal(id,box)
  focusPane(slot)
}
function attachSession(slot,id){
  const other=team.slots.indexOf(id)
  const old=team.slots[slot]
  team.boxes[old].remove()
  if(other!==-1)team.slots[other]=old
  team.slots[slot]=id
  for(const index of [slot,other]){
    if(index===-1)continue
    const session=team.slots[index]
    const pane=work.querySelectorAll('article')[index]
    pane.append(team.boxes[session])
    pane.querySelector('.switcher').innerHTML=icon('terminal')+' '+h(team.providers[session])+' · '+(session+1)+' ▾'
    pane.querySelector('.state').textContent=team.alive[session]?'Running':'Exited'
  }
  modal.close()
  focusPane(slot)
}
async function endSession(slot,id){
  if(team.slots.includes(id)||!await kin.endSession(id))return
  team.alive[id]=false
  team.observers[id].disconnect()
  team.terms[id].dispose()
  for(const list of [team.providers,team.terms,team.observers,team.fits,team.boxes])delete list[id]
  sessionMenu(slot)
}
function resume(){
  modal.close()
  $('#shell').hidden=true
  work.hidden=false
  focusPane(active)
}
function focusPane(i){
  active=i
  work.querySelectorAll('article').forEach(a=>a.classList.toggle('active',Number(a.dataset.pane)===i))
  team?.terms[team.slots[i]]?.focus()
}
function maximise(i){
  zoom=zoom===i?-1:i
  work.classList.toggle('solo',zoom!==-1)
  work.querySelectorAll('article').forEach((a,j)=>{
    a.hidden=zoom!==-1&&zoom!==j
    a.querySelector('.strip button:last-child').outerHTML=tool('zoom:'+j,zoom===j?'small':'expand',zoom===j?'Restore split':'Maximise pane '+(j+1))
  })
  focusPane(i)
}
function bindDivider(node,cwd){
  const axis=node.dataset.dimension
  const width=axis==='width'
  const key=axis+':'+cwd
  let value
  function move(n){
    value=Math.max(20,Math.min(80,Math.round(n)))
    work.style.setProperty('--'+axis,value+'%')
    node.setAttribute('aria-valuenow',value)
    try{localStorage.setItem(key,value)}catch{toast('Could not save pane layout.')}
  }
  move(Number(localStorage.getItem(key))||(width?50:35))
  node.onpointerdown=e=>{
    node.setPointerCapture(e.pointerId)
    const rect=node.parentElement.getBoundingClientRect()
    node.onpointermove=evt=>move(100*(width?(evt.clientX-rect.left)/rect.width:(evt.clientY-rect.top)/rect.height))
    node.onlostpointercapture=()=>{node.onpointermove=null}
  }
  node.onkeydown=e=>{
    if(e.key.startsWith('Arrow')){
      e.preventDefault()
      move(value+(['ArrowRight','ArrowDown'].includes(e.key)?2:-2))
    }
  }
}
async function terminalAction(type,arg){
  switch(type){
    case 'launch':return launch(data.repos[arg].repoPath)
    case 'chooseProject':return chooseWorkspace($('#launch [name=fullscreen]').checked,$('#launch [name=cwd]').value)
    case 'pick':{
      const picker=$('#workspacePicker')
      const path=await kin.folder()
      if(path&&modal.open&&picker.isConnected)return launch(path,picker.dataset.fullscreen==='true')
      break
    }
    case 'resume':return resume()
    case 'sessions':return sessionMenu(Number(arg))
    case 'attach':return attachSession(...arg.split(',').map(Number))
    case 'end':return endSession(...arg.split(',').map(Number))
    case 'zoom':return maximise(Number(arg))
    case 'fullscreen':return kin.fullscreen()
    case 'immersive':work.classList.toggle('immersive');focusPane(active);break
    case 'requestReview':{
      const excerpt=team.terms[team.slots[active]]?.getSelection()||''
      if(!excerpt)return toast('Select a passage in the active pane first.')
      if(excerpt.length>20000)return toast('Select up to 20,000 characters.')
      navigate('reviews')
      setProject(teamProject())
      render()
      reviewDraft({excerpt,source:team.providers[team.slots[active]]+' · session '+(team.slots[active]+1)+' · pane '+(active+1)})
      break
    }
    case 'history':{
      const key=keyOf({repoPath:team.cwd})
      return journal(data.repos.some(r=>keyOf(r)===key)?key:'')
    }
    case 'home':return navigate('dashboard')
    case 'stop':
      if(!await kin.stop())return
      team.observers.forEach(o=>o.disconnect())
      team.terms.forEach(t=>t.dispose())
      team=null
      work.replaceChildren()
      work.className=''
      navigate('dashboard')
  }
}
work.addEventListener('dblclick',e=>{
  if(e.target.closest('.strip')&&!e.target.closest('button'))maximise(Number(e.target.closest('article').dataset.pane))
})
work.addEventListener('focusin',e=>{
  const pane=e.target.closest('article')
  if(pane&&!e.target.closest('button')&&Number(pane.dataset.pane)!==active)focusPane(Number(pane.dataset.pane))
})
document.addEventListener('keydown',e=>{
  if(work.hidden||modal.open)return
  if(e.altKey&&e.shiftKey&&e.code==='KeyI'){e.preventDefault();terminalAction('immersive')}
  if(e.key==='Escape'&&(zoom!==-1||work.classList.contains('immersive'))){
    e.preventDefault()
    e.stopPropagation()
    if(zoom!==-1)maximise(zoom)
    else terminalAction('immersive')
  }
},true)
kin.output(({id,data})=>{
  if(!team)return
  if(team.terms[id])team.terms[id].write(data)
  else team.pending[id].push(data)
})
kin.exit(({id,exitCode})=>{
  if(!team)return
  team.alive[id]=false
  const status=$(`[data-pane="${team.slots.indexOf(id)}"] .state`)
  if(status)status.textContent=`Exited · ${exitCode}`
  if(page==='dashboard'||page==='project')render()
})
kin.changed(scheduleRefresh)
kin.open(args=>launch(args.path,args.fullscreen))
kin.initial().then(info=>{
  commands=info.commands
  background=info.background
  data.repos=withFolders([])
  refresh()
  setInterval(refresh,20000)
  if(info.launch)launch(info.launch.path,info.launch.fullscreen)
}).catch(report)
