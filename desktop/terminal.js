'use strict'
let team=null, commands=[], active=1, zoom=-1
const work=$('#workspace')
async function launch(path='',fullscreen=false){
  if(team){
    if(path&&path.toLowerCase()!==team.cwd.toLowerCase())return show('Workspace already running',`<p>${h(team.cwd)}</p><p>Close these sessions before starting another project.</p>${btn('resume','Return to workspace','cta')}`)
    return resume()
  }
  const initial=path||repo()?.repoPath||localStorage.getItem('lastFolder')||''
  const choices=JSON.parse(localStorage.getItem('providers:'+initial)||'[]')
  show('Open workspace',`<form id="launch"><label>Trusted local folder<div class="row"><input name="cwd" value="${h(initial)}" required>${btn('pick','Browse','plain')}</div></label>
    ${['Top','Bottom left','Bottom right'].map((slot,i)=>`<label>${slot}<select name="pane${i}">${commands.map(c=>option(c,c,choices[i])).join('')}</select></label>`).join('')}
    <label><input name="remember" type="checkbox" ${choices.length?'checked':''}> Remember these commands for this folder</label>
    <label><input name="fullscreen" type="checkbox" ${fullscreen?'checked':''}> Full screen</label>
    <p class="muted">Uses your Windows PowerShell profile and installed CLIs. No commands run until you confirm.</p>
    <button class="cta">Review launch</button></form>`)
}
async function startTeam(values){
  if(team)return
  const providers=[values.pane0,values.pane1,values.pane2]
  const workspace={providers,alive:[true,true,true],terms:[],fits:[],observers:[],pending:[[],[],[]],cwd:values.cwd}
  team=workspace
  let cwd
  try {cwd=await kin.start(values.cwd,providers,!!values.fullscreen)}
  catch(err){team=null;throw err}
  if(!cwd){team=null;return}
  team.cwd=cwd
  localStorage.setItem('lastFolder',cwd)
  if(values.remember)localStorage.setItem('providers:'+cwd,JSON.stringify(providers))
  else localStorage.removeItem('providers:'+cwd)
  zoom=-1
  active=1
  work.innerHTML=`<div class="bar">${btn('home',logo,'home','Dashboard')}<strong title="${h(cwd)}">${h(projectName(cwd))}</strong>
    <span class="muted">${h(data.repos.find(r=>keyOf(r)===keyOf({repoPath:cwd}))?.branch||'Local folder')}</span>
    <div class="row">${tool('requestReview','review','Review selected terminal text')}${button('history','Activity','log')}${tool('immersive','focus','Hide toolbar · Alt+Shift+I')}
    ${tool('fullscreen','expand','Toggle full screen')}${btn('stop','Stop workspace','danger')}</div></div>
    <div class="grid">${providers.map((name,i)=>`<article data-pane="${i}"><div class="strip">
    ${icon('terminal')}<b>${h(name)}</b><span>0${i+1}</span><span class="state">${team.alive[i]?'Running':'Exited'}</span>${tool('zoom:'+i,'expand','Maximise pane '+(i+1))}</div>
    <div class="terminal" id="term${i}"></div></article>`).join('')}
    <div class="sizer vertical" data-dimension="width" role="separator" tabindex="0" aria-label="Lower pane width" aria-orientation="vertical"></div>
    <div class="sizer horizontal" data-dimension="height" role="separator" tabindex="0" aria-label="Top pane height"></div></div>`
  resume()
  work.querySelectorAll('.sizer').forEach(bar=>bindDivider(bar,cwd))
  providers.forEach((_,i)=>{
    const term=new Terminal({
      fontFamily:'"Cascadia Mono", Consolas, monospace',fontSize:14,lineHeight:1.12,scrollback:10000,
      cursorBlink:true,theme:{background:'#11100f',foreground:'#f4efe6',cursor:'#e7bf78',selectionBackground:'#85663799'}
    })
    const fit=new FitAddon.FitAddon()
    const box=$('#term'+i)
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
        if(confirm(`Paste multiple lines into pane ${i+1}?\n\n${text.slice(0,1000)}`))term.paste(text)
      }
    },true)
    const observer=new ResizeObserver(()=>{if(box.clientWidth&&box.clientHeight)fit.fit()})
    observer.observe(box)
    team.observers.push(observer)
    fit.fit()
    kin.resize(i,term.cols,term.rows)
    team.pending[i].forEach(chunk=>term.write(chunk))
    team.pending[i]=[]
  })
  focusPane(1)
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
  team?.terms[i]?.focus()
}
function maximise(i){
  zoom=zoom===i?-1:i
  work.classList.toggle('solo',zoom!==-1)
  work.querySelectorAll('article').forEach((a,j)=>{
    a.hidden=zoom!==-1&&zoom!==j
    a.querySelector('.strip button').outerHTML=tool('zoom:'+j,zoom===j?'small':'expand',zoom===j?'Restore split':'Maximise pane '+(j+1))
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
    localStorage.setItem(key,value)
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
    case 'browse':{
      const path=await kin.folder()
      if(path)return launch(path)
      break
    }
    case 'pick':{
      const path=await kin.folder()
      if(path)return launch(path,$('[name=fullscreen]').checked)
      break
    }
    case 'resume':return resume()
    case 'zoom':return maximise(Number(arg))
    case 'fullscreen':return kin.fullscreen()
    case 'immersive':work.classList.toggle('immersive');focusPane(active);break
    case 'requestReview':{
      const excerpt=team.terms[active]?.getSelection()||''
      if(!excerpt)return toast('Select a passage in the active pane first.')
      if(excerpt.length>20000)return toast('Select up to 20,000 characters.')
      navigate('reviews')
      setProject(teamProject())
      render()
      reviewDraft({excerpt,source:team.providers[active]+' · pane '+(active+1)})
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
  const status=$(`[data-pane="${id}"] .state`)
  if(status)status.textContent=`Exited · ${exitCode}`
  if(page==='dashboard')render()
})
kin.changed(scheduleRefresh)
kin.open(args=>launch(args.path,args.fullscreen))
kin.initial().then(info=>{
  commands=info.commands
  refresh()
  setInterval(refresh,20000)
  if(info.launch)launch(info.launch.path,info.launch.fullscreen)
}).catch(report)
