// Local simulation only. A pane holds a session ID, never the transcript itself.
const providers=['Antigravity','Codex','Claude Code','Gemini CLI','PowerShell','Custom command']
const roles=['Frontend','Implementation','Reviewer','QA tester','Architect','Backend','Shell']
const presets={
  Development:[0,1,2],
  'Code review':[2,1,3],
  Debugging:[4,1,2]
}
const sessions=[], desks=new Map(), letters=[]
let activeProject=0, immersive=false, pendingLetter=null
const html=escapeText
const field=(name,title,value='',size=120)=>`<label>${title}<input name="${name}" value="${html(value)}" maxlength="${size}" pattern=".*\\S.*" required></label>`
const area=(name,title,value='',required=true)=>`<label>${title}<textarea rows="3" name="${name}" maxlength="2000" ${required?'required':''}>${html(value)}</textarea></label>`
const choice=(name,title,items,selected)=>`<label>${title}<select name="${name}">${items.map(([id,label])=>`<option value="${html(String(id))}" ${String(id)===String(selected)?'selected':''}>${html(label)}</option>`).join('')}</select></label>`
const options=items=>items.map((label,i)=>[i,label])
const tick=(name,title,on=false)=>`<label class="option"><input type="checkbox" name="${name}" ${on?'checked':''}> ${title}</label>`
const formBox=(action,body,submit)=>`<form data-demo="${action}">${body}<div class="actions">${btn('close','Cancel','plain')}<button class="cta">${submit}</button></div></form>`
const demoLine='<p class="muted">Offline simulation · Nothing leaves this tab.</p>'
function refresh(message){
  modal.close()
  render()
  if(message)notify(message)
}
function makeSession(project,provider,role,name,seed=-1){
  const id=sessions.length
  sessions.push({id,project,provider,role,name:name||providers[provider]+' · '+(id+1),seed,lines:[],draft:'',stopped:false})
  return id
}
function desk(p=activeProject){
  if(!desks.has(p)){
    const slots=agents.map(([name,role],i)=>makeSession(p,i?1:0,role,name,p===0?i:-1))
    desks.set(p,{slots,x:50,y:35,layout:prefs.layout,active:1})
  }
  return desks.get(p)
}
const visibleSessions=(p=activeProject)=>desk(p).slots.map(id=>sessions[id])
function parked(){
  return sessions.filter(s=>s.project===activeProject&&!s.stopped&&!desk().slots.includes(s.id))
}
const sessionOptions=()=>visibleSessions().map(s=>[s.id,s.name+' / '+s.role])
const nameOf=id=>sessions[id].name
const inbox=()=>letters.filter(m=>m.project===activeProject).reverse()
function goWork(p,slot=-1){
  activeProject=p
  if(slot>=0)desk().active=slot
  navigate('workspace/'+p)
}
function openDesk(p){
  if(!repos[p].local)return show('Local checkout required',`<p>Clone a sample checkout before opening ${projects[p]}.</p>${btn('clone:'+p,'Preview clone','cta')}`)
  if(desks.has(p))return goWork(p)
  show('Open workspace',`<small>${projects[p]}</small><p>${html(repos[p].local)}</p><p>Start a simulated Antigravity terminal and two Codex sessions. The reviewer receives a read-only copy.</p>${demoLine}${btn('launch:'+p,'Start sample sessions','cta')}`)
}
function bar(){
  const p=activeProject
  const badgeText=inbox().filter(m=>!m.read).length
  return `<div class="commandBar" role="toolbar" aria-label="Workspace controls">
    ${btn('page:dashboard',logo,'home','Back to dashboard')}
    ${btn('pickProject',projects[p]+' ▾','repoName','Switch project')}
    ${btn('changes',icon('branch')+'<span>'+branches[p]+'</span>','branchName','Inspect branch and changes')}
    ${btn('changes',p===0?'<b>+32</b> <i>−14</i>':'Clean','diff','Working changes')}
    <small>Offline demo</small><div class="barEnd">
    ${tool('boardFor:'+p,'board','Task board')}
    ${btn('inbox',icon('mail')+(badgeText?`<em>${badgeText}</em>`:''),'','Messages')}
    ${p===0?btn('page:reviews',icon('review')+count(),'','Reviews'):''}
    ${tool('layouts','desk','Layouts and presets')}
    ${tool('settings','settings','Settings')}
    ${tool('immerse','focus',immersive?'Show toolbar':'Immersive mode')}
    ${tool('fullscreen',document.fullscreenElement?'small':'expand',document.fullscreenElement?'Exit full screen':'Full screen')}
    ${tool('more','menu','More workspace actions')}</div></div>`
}
function terminalPane(s,slot){
  const original=s.seed>=0
  const shell=[0,4,5].includes(s.provider)
  const waiting=s.seed===2&&tasks[4][2]===2
  const body=original?sampleText(s.seed):`<p class="muted">${html(s.name)} · ${html(s.role)} · ${projects[s.project]}</p><p>Ready for sample input.</p>`
  const briefing=s.brief?`<details class="brief" open><summary>${html(s.brief.title)}</summary><p>${html(s.brief.body)}</p></details>`:''
  return `<article class="live slot${slot} a${s.seed<0?slot:s.seed} ${desk().active===slot?'active':''}" data-slot="${slot}">
    <div class="strip">${btn('agent:'+slot,icon(shell?'terminal':s.role==='Reviewer'?'review':'code')+html(s.name)+' ▾','who','Manage '+s.name)}<span>${html(s.role)}</span>
    <span class="status ${waiting?'wait':''}"><i></i>${waiting?'Waiting':original?state(s.seed):'Ready'}</span>
    ${tool('compose:'+slot,'mail','Message from '+s.name)}
    ${tool('max:'+slot,zoom===slot?'small':'expand',zoom===slot?'Restore split':'Maximise '+s.name)}</div>
    <div class="transcript ${shell?'console':''}" data-session="${s.id}">${briefing}${body}${s.lines.map(l=>`<div class="echo">${shell?'PS &gt; ':'You · '}${html(l)}</div>`).join('')}</div>
    <form data-demo="line:${s.id}" class="lineInput"><span>${shell?'❯':'›'}</span><input name="line" data-session-input="${s.id}" autocomplete="off" aria-label="Draft for ${html(s.name)}" placeholder="${shell?'Simulate command':'Message '+html(s.name)}…" value="${html(s.draft)}"><button aria-label="Submit sample input">${icon('send')}</button></form></article>`
}
function workspace(){
  if(!repos[activeProject].local)return `<div class="page">${head(projects[activeProject])}<p>Open a local checkout to use the workspace.</p>${btn('project:'+activeProject,'Project details','cta')}</div>`
  const d=desk()
  return `<div class="workbench ${immersive?'immersive':''}">${bar()}
   <div class="tiles ${zoom===-1?d.layout:'single'}" style="--x:${d.x}%;--y:${d.y}%">
   ${visibleSessions().map((s,i)=>zoom<0||i===zoom?terminalPane(s,i):'').join('')}
   ${zoom<0&&d.layout==='split'?['x','y'].map(axis=>`<input type="range" min="20" max="80" aria-label="${axis==='x'?'Lower pane width':'Top pane height'}" class="splitter ${axis}" data-axis="${axis}" value="${d[axis]}">`).join(''):''}
   </div></div>`
}
function agentMenu(slot){
  const s=visibleSessions()[slot]
  const alternatives=visibleSessions().map((o,i)=>slot===i?'':btn('swap:'+slot+'-'+i,icon('desk')+'Swap with '+html(o.name),'entryLink')).join('')
  const pool=parked().map(o=>btn('attach:'+slot+'-'+o.id,icon('terminal')+'Resume '+html(o.name),'entryLink')).join('')
  show(s.name,`<small>${providers[s.provider]} · ${s.role}</small>
    ${btn('configure:'+slot,'Rename or change role','entryLink')}
    ${btn('replace:'+slot,'Switch agent…','entryLink')}${alternatives}
    ${pool?'<p>Resume and park current session</p>'+pool:''}${demoLine}`)
}
function layouts(){
  show('Workspace layout',`<div class="actions">${btn('tile:split','Top + two','plain')}${btn('tile:columns','Columns','plain')}${btn('tile:rows','Rows','plain')}</div>
    ${btn('resetSplit','Reset proportions','entryLink')}
    <p>Agent presets</p>${Object.keys(presets).map(k=>btn('preset:'+k,k+icon('next'),'entryLink')).join('')}
    ${parked().length?`<p>${parked().length} parked · Reattach from a pane menu.</p>`:''}`)
}
function mailbox(){
  show('Messages',`<small>${projects[activeProject]} · Session inbox</small>
    <div class="actions">${btn('compose:'+desk().active,icon('plus')+' New message','cta')}</div>
    ${inbox().map(m=>btn('letter:'+m.id,`<span><small>${html(nameOf(m.from))} → ${html(nameOf(m.to))} · ${m.read?'Read':'Delivered'}</small>${html(m.text.slice(0,90))}</span>${icon('next')}`,'entryLink')).join('')||'<p>No messages yet. Send a sample handoff to another pane.</p>'}${demoLine}`)
}
function compose(slot,reply=null){
  const from=reply?reply.to:desk().slots[slot]
  const to=reply?reply.from:desk().slots[(slot+1)%3]
  const available=sessionOptions()
  if(!available.some(([i])=>i===from)||!available.some(([i])=>i===to))return notifyDialog('The original sessions must be active before replying.')
  const targets=reply?`<p>${html(nameOf(from))} → ${html(nameOf(to))}</p>`:choice('from','From',available,from)+choice('to','To',available,to)
  const selection=window.getSelection()
  const excerpt=selection?.anchorNode?.parentElement?.closest('[data-session]')?.dataset.session===String(from)&&selection.focusNode?.parentElement?.closest('[data-session]')?.dataset.session===String(from)?selection.toString().slice(0,1800):''
  pendingLetter={from,to,reply:reply?.id}
  show(reply?'Reply':'New message',formBox('compose',targets+area('text','Message',excerpt)+tick('snapshot','Request review with a read-only snapshot of tracked changes')+demoLine,'Preview'))
}
function notifyDialog(text){
  modal.querySelector('.error')?.remove()
  modal.insertAdjacentHTML('beforeend',`<p class="error" role="alert">${html(text)}</p>`)
}
function workspaceAction(type,arg){
  const n=Number(arg)
  const [slot,id]=(arg||'').split('-').map(Number)
  switch(type){
    case 'original':{
      const slot=visibleSessions(0).findIndex(s=>s.seed===n)
      if(slot<0)return show('Session unavailable','<p>The original session was parked or stopped. This request stays with it.</p>'+btn('openDesk:0','Open workspace','cta'))
      return navigate('workspace/0/'+slot)
    }
    case 'launch':return goWork(n)
    case 'openDesk':return openDesk(n)
    case 'pickProject':return show('Switch project',projects.map((p,i)=>btn('openDesk:'+i,`${p} <span class="muted">${repos[i].local?'Local':'Clone first'}</span>`,'entryLink')).join(''))
    case 'changes':return show('Working changes',`<small>${projects[activeProject]} · ${branches[activeProject]}</small>${activeProject?'<p>Working tree clean</p>':'<pre>Staged     src/camp/assets.ts     +20 −8\nUnstaged   src/camp/layout.ts     +12 −6\nNew        assets/shrine/kitsune.webp\nNew        assets/shrine/tanuki.webp</pre>'}${demoLine}`)
    case 'more':return show('Workspace',`<nav>${nav(false)}${btn('inbox','Messages')}${btn('layouts','Layouts')}${btn('changes','Working changes')}${btn('settings','Settings')}${btn('immerse','Toggle immersive mode')}${btn('fullscreen','Toggle full screen')}</nav>`)
    case 'max':zoom=zoom===n?-1:n;desk().active=n;break
    case 'immerse':immersive=!immersive;break
    case 'fullscreen':
      modal.close()
      if(!document.fullscreenEnabled)return notify('Full screen unavailable here. Try immersive mode.')
      return (document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()).catch(()=>notify('Full screen unavailable here. Try immersive mode.'))
    case 'agent':return agentMenu(n)
    case 'configure':{
      const s=visibleSessions()[n]
      return show('Session details',formBox('configure:'+s.id,field('name','Session name',s.name,32)+choice('role','Role',roles.map(r=>[r,r]),s.role)+'<p>Roles describe the job. They do not change access.</p>','Save'))
    }
    case 'replace':return show('Switch agent',formBox('replace:'+n,choice('provider','Provider',options(providers),2)+choice('role','Role',options(roles),1)+choice('mode','Current session',[['park','Park and keep drafts'],['stop','Stop and replace']],'park')+demoLine,'Switch session'))
    case 'swap':{
      const slots=desk().slots
      ;[slots[slot],slots[id]]=[slots[id],slots[slot]]
      break
    }
    case 'attach':desk().slots[slot]=id;break
    case 'layouts':return layouts()
    case 'tile':desk().layout=arg;zoom=-1;break
    case 'resetSplit':Object.assign(desk(),{x:50,y:35,layout:'split'});zoom=-1;break
    case 'preset':return show(arg,`<p>${presets[arg].map(i=>providers[i]).join(' · ')}</p><p>Park all three sessions and open this sample team?</p>${btn('applyPreset:'+arg,'Park and switch','cta')}`)
    case 'applyPreset':
      desk().slots=presets[arg].map((provider,i)=>makeSession(activeProject,provider,roles[i]))
      zoom=-1
      break
    case 'inbox':return mailbox()
    case 'compose':return compose(n)
    case 'reply':return compose(0,letters[n])
    case 'deliver':
      letters.push({...pendingLetter,id:letters.length,project:activeProject,read:false})
      pendingLetter=null
      return refresh(prefs.alerts?'Delivered to the sample inbox · No turn started':'')
    case 'letter':{
      const m=letters[n]
      m.read=true
      render()
      return show('Message',`<small>${html(nameOf(m.from))} → ${html(nameOf(m.to))}</small><p>${html(m.text)}</p>${m.reply!=null?btn('letter:'+m.reply,'View previous message','link'):''}${m.snapshot?'<p>Review request · Read-only tracked changes attached</p>':''}${btn('reply:'+n,'Reply','cta')}`)
    }
    default:return false
  }
  refresh()
}
function workspaceForm(type,id,data){
  if(type==='line'){
    const s=sessions[id]
    if(!s.draft.trim())return
    s.lines.push(s.draft)
    s.draft=''
    render()
    const input=$(`[data-session-input="${id}"]`)
    input.focus()
    const output=input.closest('article').querySelector('.transcript')
    output.scrollTop=output.scrollHeight
  }
  if(type==='replace'){
    if(data.mode==='stop')visibleSessions()[id].stopped=true
    desk().slots[id]=makeSession(activeProject,Number(data.provider),roles[data.role])
    refresh()
  }
  if(type==='configure'){
    sessions[id].name=data.name.trim()
    sessions[id].role=data.role
    refresh()
  }
  if(type==='compose'){
    const from=Number(data.from??pendingLetter.from),to=Number(data.to??pendingLetter.to)
    if(from===to||!data.text.trim())return notifyDialog('Choose two different sessions and enter a message.')
    Object.assign(pendingLetter,{from,to,text:data.text,snapshot:!!data.snapshot})
    show('Preview delivery',`<small>${html(nameOf(from))} → ${html(nameOf(to))}</small><p>${html(data.text)}</p>${data.snapshot?`<pre>${branches[activeProject]}\n${activeProject?'No changes':'src/camp/assets.ts\nsrc/camp/layout.ts'}\nUntracked files excluded</pre>`:''}${demoLine}${btn('deliver','Deliver to inbox','cta')}`)
  }
}
// Workspace shortcuts never consume ordinary typing.
document.addEventListener('fullscreenchange',()=>{
  const control=$('[data-action="fullscreen"]')
  if(control)control.outerHTML=tool('fullscreen',document.fullscreenElement?'small':'expand',document.fullscreenElement?'Exit full screen':'Full screen')
})
document.addEventListener('dblclick',e=>{
  const slot=e.target.closest('.strip')?.closest('[data-slot]')
  if(slot&&!e.target.closest('button'))act('max:'+slot.dataset.slot)
})
document.addEventListener('focusin',e=>{
  const tile=e.target.closest('[data-slot]')
  if(!tile)return
  desk().active=Number(tile.dataset.slot)
  document.querySelectorAll('.live').forEach(el=>el.classList.toggle('active',el===tile))
})
document.addEventListener('input',e=>{
  const {axis,sessionInput}=e.target.dataset
  if(axis){
    desk()[axis]=Number(e.target.value)
    $('.tiles').style.setProperty('--'+axis,e.target.value+'%')
  }
  if(sessionInput!==undefined)sessions[sessionInput].draft=e.target.value
})
function kinSession(i,compact){
  const s=visibleSessions(0)[i]
  const initial=agents[s.seed]
  const summary=s.brief?.title||(s.seed===2&&tasks[4][2]!==2?'Decision received':initial?.[2]||'Waiting for sample input')
  return btn('focus:'+i,`${badge(s.seed<0?i:s.seed)}<span><strong>${html(s.name)}</strong><span class="muted">${s.role}</span></span>
    ${s.seed>=0?status(s.seed):'<span class="status"><i></i>Ready</span>'}
    ${compact?'':`<span class="task">${html(summary)}</span><span class="meta">${icon('folder')}Yokai Quest <span>${icon('clock')}${initial?.[4]||'Now'}</span>${icon('arrow')}</span>`}`,compact?'mini':'session a'+i)
}
function rememberSessions(){
  document.querySelectorAll('[data-session]').forEach(el=>{
    const s=sessions[el.dataset.session]
    s.top=el.scrollTop
    s.checks=el.querySelector('details:not(.brief)')?.open
    s.briefOpen=el.querySelector('.brief')?.open
  })
}
function restoreSessions(){
  document.querySelectorAll('[data-session]').forEach(el=>{
    const s=sessions[el.dataset.session]
    const checks=el.querySelector('details:not(.brief)')
    if(checks)checks.open=!!s.checks
    if(s.briefOpen===false&&el.querySelector('.brief'))el.querySelector('.brief').open=false
    el.scrollTop=s.top||0
  })
}
function memorySources(){
  return `<div class="sourceRow"><section><small>Repository</small><p>AGENTS.md · project documentation</p><span class="muted">Shared through Git</span></section>
   <section><small>Working memory</small><p>${projectNotes(repo).length} notes for ${projects[repo]}</p><span class="muted">Choose what to include at launch</span></section>
   <section><small>Personal</small>${btn('category:5','Context settings '+icon('right'),'link')}<span class="muted">Private to this tab</span></section></div>`
}
// Keep the visible divider narrow and provide a larger pointer target.
document.addEventListener('pointerdown',e=>{
  const axis=e.target.dataset.axis
  if(!axis)return
  e.preventDefault()
  const input=e.target,tiles=input.parentElement
  const rect=tiles.getBoundingClientRect()
  input.focus()
  input.setPointerCapture(e.pointerId)
  input.onpointermove=event=>{
    const delta=axis==='x'?(event.clientX-rect.left)/rect.width:(event.clientY-rect.top)/rect.height
    input.value=Math.round(delta*100)
    input.dispatchEvent(new Event('input',{bubbles:true}))
  }
  input.onlostpointercapture=()=>{input.onpointermove=null}
})
