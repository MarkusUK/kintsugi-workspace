// All fixtures are sample data. No filesystem, account or network access.
const repos=[
  {local:'C:\\GitHub\\yokai-quest',remote:'studio/yokai-quest',mode:'Issues'},
  {local:'C:\\GitHub\\kintsugi-log',remote:'studio/kintsugi-log',mode:'Projects'},
  {local:'D:\\Code\\kotoba',remote:'',mode:'Local'},
  {local:'',remote:'studio/website',mode:'Issues'}
]
projects.push('Website')
branches.push('main')
const prefs={github:true,write:false,online:true,roots:'C:\\GitHub',depth:2,scan:true,log:true,alerts:true,notes:false,layout:'split'}
let settingsTab='Repositories',boardRepo=0,proposal=null
const issues=tasks.map(([title,agent,lane,body],i)=>({
  project:0,number:184-i,title,body,agent,lane,closed:lane===3,comments:[],label:['Feature','Bug','UI','Feature','Art','Translation','QA','Bug'][i],version:1
}))
// Approval prompts live in Reviews. Issue descriptions describe the work itself.
issues[4].body='Check asset dimensions and placement for both scrolls.'
issues[5].body='Define fallback behaviour when story text is missing.'
function seedIssue(project,number,title,body,lane=0){
  issues.push({project,number,title,body,agent:1,lane,closed:false,comments:[],label:'Feature',version:1})
}
seedIssue(1,23,'Filter by repository','Remember the last selected repository.',1)
seedIssue(1,24,'Handle a disconnected log','Keep the last activity visible while offline.')
seedIssue(2,1,'Review reading hints','Check the first ten Japanese reading cards.')
seedIssue(3,42,'Improve keyboard navigation','Keep a visible focus ring throughout the menu.')
const online=()=>prefs.github&&prefs.online
const canWrite=()=>online()&&prefs.write
const localMode=p=>repos[p].mode==='Local'
const lanes=p=>repos[p].mode==='Projects'?['Backlog','In progress','In review','Done']:['Queued','Working','Review','Done']
const labelOf=i=>i.draft?'Private draft':(localMode(i.project)?'Local · ':'#')+i.number
const githubState=()=>!prefs.github?'Disconnected':!prefs.online?'Offline · cached':prefs.write?'Read & write':'Read only'
const categories=['General','Repositories','GitHub','Agents','Roles & permissions','Context & memory','Workspace','Notifications','Activity & retention']
const demoTag='<span class="demoTag">Offline demo</span>'
function settingsScreen(){
  const tab=settingsTab
  let body=''
  if(tab==='General')body=tick('illustrated','Landscape headers',illustrated)+tick('compact','Compact activity rows',compact)+btn('view:0','Compare design studies '+icon('arrow'),'link')+btn('reset','Reset sample data','link')
  if(tab==='Repositories')body=area('roots','Scan directories · one per line',prefs.roots)+choice('depth','Maximum depth',[1,2,3,4].map(i=>[i,i+' levels']),prefs.depth)+tick('scan','Scan on startup',prefs.scan)+`<p>Scanning lists candidates for your approval. It never launches an agent.</p>`
  if(tab==='GitHub')body=`<small>Sample account / studio</small><p>${githubState()} · Selected repositories only</p>`+tick('github','Connected to GitHub',prefs.github)+tick('write','Allow issue and project write previews',prefs.write)+tick('online','Simulate online access',prefs.online)+`<p>${repos.filter(r=>r.remote).map(r=>r.remote).join(' · ')}</p><p>Every change requires a preview. Reconnecting never submits drafts.</p>`
  if(tab==='Agents')body=`<p>Choose a sample provider from any pane header. Installed tools are not probed.</p>${providers.map(name=>`<div class="settingRow">${name}<span>Simulated</span></div>`).join('')}`
  if(tab==='Roles & permissions')body=`<small>Manual delivery</small><p>Each handoff requires a preview. Receiving a message never starts a turn. Roles describe work and cannot grant permissions.</p>${roles.map(r=>`<div class="settingRow">${r}<span>${r==='Reviewer'?'Snapshot only':'Confirm changes'}</span></div>`).join('')}`
  if(tab==='Context & memory')body=tick('notes','Preselect pinned working notes in launch previews',prefs.notes)+'<p>Only checked sources enter a briefing. Transcripts, credentials and other projects stay out. Personal settings stay on this device.</p>'+btn('page:memory','Project memory '+icon('right'),'link')
  if(tab==='Workspace')body=choice('layout','Default pane layout',[['split','Top + two'],['columns','Three columns'],['rows','Three rows']],prefs.layout)+`<p>Applies to the current workspace and new workspaces. Double-click a pane header to focus it. Escape restores the split.</p><p>Use the toolbar to park or swap sessions and apply a team preset.</p>`
  if(tab==='Notifications')body=tick('alerts','Show in-app message delivery notices',prefs.alerts)+'<p>Desktop notifications are off in this demo.</p>'
  if(tab==='Activity & retention')body=tick('log','Show sample Kintsugi Log history',prefs.log)+'<p>Sample endpoint · 127.0.0.1:4789</p><p>Only summaries appear in the journal. No commands, environments or raw chat history are logged. Reloading discards all sample changes.</p>'
  return `${pageHeading('Settings','Preferences apply to this tab only.','Kintsugi / Offline demo')}
    <div class="preferences"><div class="category">${categories.map((t,i)=>btn('category:'+i,t,tab===t?'current':'')).join('')}</div>
    <section class="sheet">${head(tab)}${['Agents','Roles & permissions'].includes(tab)?body:formBox('prefs',body,tab==='Repositories'?'Save & scan sample folders':'Save preferences')}</section></div>`
}
function registry(){
  return `${pageHeading('Repositories','Local checkouts and GitHub repositories','Projects / Offline demo')}
  <div class="heading">${btn('category:1',icon('settings')+' Scan settings','plain')}${btn('discover',icon('plus')+' Add project','cta')}</div>
  <div class="registry">${repos.map((r,i)=>`<section>
    <div>${btn('project:'+i,icon('folder')+projects[i],'repoLink')}<span>${html(r.local||'No checkout')}</span></div>
    <div>${r.remote||'Local only'}<span>${r.remote?githubState():'No remote linked'}</span></div>
    <div class="row">${btn('boardFor:'+i,r.mode,'plain')}${r.local?btn('openDesk:'+i,'Open','link'):btn('clone:'+i,'Clone','link')}${!r.remote?btn('linkRepo:'+i,'Link','link'):''}</div>
    </section>`).join('')}</div>
    <p class="muted">Sample matches use remote identity. Nothing is cloned or launched by discovery.</p>`
}
function discover(){
  show('Add project',`<small>Scan preview · ${prefs.depth} levels</small><p>${html(prefs.roots)}</p>
    <p>Matched · Yokai Quest, Kintsugi Log</p>
    ${projects.includes('Ink Garden')?'<p>Ink Garden already added.</p>':btn('acceptRepo','Ink Garden · local sample '+icon('plus'),'entryLink')}
    ${btn('category:1','Configure folders','entryLink')}${btn('category:2','GitHub · '+githubState(),'entryLink')}
    ${repos.map((r,i)=>r.remote&&!r.local?btn('project:'+i,r.remote+' · Browse','entryLink'):'').join('')}${demoLine}`)
}
function repoActions(p){
  const r=repos[p]
  return `<div class="scope"><span class="muted">${html(r.local||'No checkout')} · ${r.remote||'Local only'}</span>
    <div class="row">${btn('boardFor:'+p,icon('board')+' '+r.mode,'plain')}${!r.remote?btn('linkRepo:'+p,'Link GitHub','link'):''}
    ${btn(r.local?'openDesk:'+p:'clone:'+p,r.local?'Open workspace':'Clone locally','cta')}</div></div>`
}
function issueBoard(){
  const p=boardRepo,r=repos[p],local=localMode(p)
  const state=local?'Local only':`GitHub ${r.mode} · ${githubState()}`
  const cards=issues.filter(i=>i.project===p&&(filter===-1||i.agent===filter))
  return `${pageHeading('Task board',`${projects[p]} &nbsp; / &nbsp; ${branches[p]}`,'進捗 &nbsp; / &nbsp; '+state)}
    <div class="scope boardTools">${projectPicker(p)}${filters()}${btn('newIssue',icon('plus')+(local?'New task':'New issue'),'cta')}</div>
    <div class="scope boardInfo"><span>${r.mode==='Projects'?'GitHub Projects · Release board status':local?'Private tasks · This workspace':'Local progress · GitHub issues stay open until closed separately'}</span>
    ${local?'':btn('category:2','GitHub settings '+icon('arrow'),'link')}</div>
    <div class="board">${lanes(p).map((name,lane)=>{
      const items=cards.filter(i=>i.lane===lane)
      return `<section>${head(name+` <em>${items.length}</em>`)}${items.map(i=>btn('issue:'+issues.indexOf(i),
        `<small>${labelOf(i)}${i.draft?'':' · '+(i.closed?'Closed':local?'Task':'Open')}</small><strong>${html(i.title)}</strong><span>${html(i.body.slice(0,115))}</span>
        <span class="row">${badge(i.agent)}${i.owner!=null?html(nameOf(i.owner)):agents[i.agent][0]} ${icon('arrow')}</span>`,'ticket')).join('')||'<p class="muted">No matching work</p>'}</section>`
    }).join('')}</div>`
}
function issueDetail(id){
  const item=issues[id],p=item.project,local=localMode(p)
  const status=item.draft?'Unpublished':local?'Local task':item.closed?'Closed':'Open'
  show(labelOf(item)+' · '+item.title,`<small>${projects[p]} / ${status} / ${item.label}</small><p>${html(item.body)}</p>
    ${item.pr?'<p class="notice">Sample pull request · '+html(item.pr)+'</p>':''}
    ${item.comments.map(c=>`<p class="notice">${html(c)}</p>`).join('')}
    <p class="muted">${local||item.draft?'Private to this workspace':'GitHub assignee · '+(item.assignee||'Markus')+'<br>Milestone · '+(item.milestone||'None')}<br>Local agent · ${item.owner==null?agents[item.agent][0]:html(nameOf(item.owner))}</p>
    ${formBox('lane:'+id,choice('lane',repos[p].mode==='Projects'?'Project status':'Local progress',options(lanes(p)),item.lane),'Update progress')}
    <div class="actions">${btn('editIssue:'+id,item.draft?'Edit & publish':'Edit','plain')}
    ${local||item.draft?'':btn('comment:'+id,'Comment','plain')+btn('toggleIssue:'+id,item.closed?'Reopen':'Close issue','plain')}
    ${item.owner!=null&&item.branch!=='main'&&item.checkout!=='snapshot'&&!item.pr&&!local&&!item.draft&&!item.closed?btn('pullRequest:'+id,'Propose PR','link'):''}
    ${item.closed?'':btn('start:'+id,repos[p].local?'Start work':'Clone first','cta')}</div>${demoLine}`)
}
function issueEditor(id,amendment){
  const existing=issues[id]
  const value=amendment||existing
  const p=existing?.project??boardRepo
  const editing=existing&&!existing.draft
  show(localMode(p)?'Local task':editing?'Edit issue':'New issue',formBox('saveIssue:'+id,
    `<small>${repos[p].remote||projects[p]}</small><p></p>`+field('title','Title',value?.title||'')+area('body','Description',value?.body||'')+
    (localMode(p)?'':choice('label','Label', ['Feature','Bug','UI','Art','Translation','QA','Task'].map(l=>[l,l]),value?.label||'Task')+
      choice('milestone','Milestone',[['None','None'],['Beta','Beta'],['v1','v1']],value?.milestone||'None')+
      choice('assignee','GitHub assignee',[['Markus','Markus'],['Unassigned','Unassigned']],value?.assignee||'Markus'))+
    (existing?.owner!=null?'<p>Local session · '+html(nameOf(existing.owner))+'</p>':choice('agent','Preferred local agent',options(agents.map(a=>a[0])),value?.agent??1))+demoLine,localMode(p)?'Save task':'Preview change'))
}
function previewWrite(id,change,action){
  const item=issues[id]
  const p=item?.project??boardRepo
  proposal={id,p,change,action,version:item?.version}
  const canDraft=action==='Create issue'
  show('Preview · '+action,`<small>${repos[p].remote} · ${githubState()}</small><p>${html(change.title??item.title)}</p>
    ${change.body?`<p>${html(change.body)}</p><p class="muted">${change.label} · Milestone ${change.milestone} · ${change.assignee}</p>`:''}
    ${change.pr?`<p>${html(change.pr)}</p><p>Sample branch ${item.branch} → main · References #${item.number}. No push or merge.</p>`:''}${change.comment?`<p>${html(change.comment)}</p>`:''}
    ${change.lane!=null?`<p>${lanes(p)[item.lane]} → ${lanes(p)[change.lane]}</p>`:''}
    ${!canWrite()?'<p>Enable simulated online write access in Settings to publish. No changes will be retried automatically.</p>':''}
    ${demoLine}<div class="actions">${change.title?btn('revise','Back to edit','plain'):''}${canDraft?btn('draftIssue','Keep draft','plain'):''}
    ${canWrite()?btn('publish','Confirm · '+action,'cta'):btn('category:2','GitHub settings','cta')}</div>
    ${item&&!item.draft?btn('conflict','Simulate a conflicting edit','link'):''}`)
}
function commitIssue({id,p,change,action,version},draft=false){
  let item=issues[id]
  if(item&&item.version!==version)return show('Issue changed',`<p>The remote revision changed after preview. Nothing was overwritten.</p>${btn('issue:'+id,'Reload issue','cta')}`)
  if(!item){
    item={project:p,lane:0,closed:false,version:0,label:'Task',comments:[]}
    issues.push(item)
  }
  if(change.comment)item.comments.push(change.comment)
  else{
    if(change.agent!=null&&item.agent!==change.agent){delete item.owner;delete item.checkout}
    Object.assign(item,change)
  }
  if(!draft&&item.number==null)item.number=Math.max(0,...issues.filter(i=>i.project===p).map(i=>i.number||0))+1
  item.draft=draft
  item.version++
  filter=-1
  proposal=null
  refresh(draft?'Draft kept in this tab':'Demo · '+action)
}
function briefing(id){
  const item=issues[id],p=item.project
  if(!repos[p].local)return projectAction('clone',String(p))
  const team=visibleSessions(p)
  const pinned=projectNotes(p).filter(m=>m.pinned)
  show('Start work',formBox('brief:'+id,`<small>${projects[p]} · ${labelOf(item)}</small><p>${html(item.title)}</p>`+
    choice('slot','Local session',options(team.map(s=>s.name+' / '+s.role)),item.agent)+
    choice('checkout','Working directory',[['current',branches[p]+' · shared checkout'],['isolated','New worktree · task-'+(item.number??('draft-'+id))]],'isolated')+
    '<p>Include in briefing</p>'+tick('repo','Repository instructions and relevant docs',true)+tick('issue','Description and comments',true)+
    tick('working','Branch and working changes',true)+pinned.map((m,i)=>tick('note'+i,html(m.body),prefs.notes)).join('')+
    '<p class="muted">No transcripts or credentials. A worktree separates edits, not operating system access.</p>','Preview briefing'))
}
let launchPlan=null
function makeBrief(id,data){
  const item=issues[id],p=item.project,slot=Number(data.slot),s=visibleSessions(p)[slot]
  const body=[data.repo&&'Read AGENTS.md and relevant project docs.',data.issue&&[item.body,...item.comments].join('\n'),data.working&&`${branches[p]} · ${p?'Clean':'Staged and unstaged changes'}`,...projectNotes(p).filter(m=>m.pinned).filter((m,i)=>data['note'+i]).map(m=>m.body)].filter(Boolean).join('\n')
  const collision=issues.some(i=>i!==item&&i.project===p&&i.checkout==='current'&&i.owner!==s.id)
  const warning=item.owner!=null&&item.owner!==s.id?'Already assigned to '+html(nameOf(item.owner))+'. Confirm reassignment.':s.brief?'This replaces the current briefing.':''
  const blocked=collision&&s.role!=='Reviewer'&&data.checkout==='current'
  launchPlan={id,p,slot,s,body,checkout:data.checkout,version:item.version}
  show('Confirm assignment',`<small>${html(s.name)} · ${s.role}</small><p>${html(item.title)}</p><p>${data.checkout==='current'?'Shared checkout':'Worktree · task-'+(item.number??('draft-'+id))} · ${s.role==='Reviewer'?'Read-only snapshot':'Local changes'}</p>
    <p class="briefText">${html(body)}</p><p>${warning}</p>${blocked?'<p>Another writer is using this checkout. Choose a separate worktree.</p>':''}
    ${demoLine}<div class="actions">${btn('start:'+id,'Back','plain')}${blocked?'':btn('assign','Open in workspace','cta')}</div>`)
}
function projectAction(type,arg){
  const n=Number(arg)
  switch(type){
    case 'category':settingsTab=categories[n];return navigate('settings/'+n)
    case 'discover':return discover()
    case 'acceptRepo':
      projects.push('Ink Garden')
      branches.push('main')
      repos.push({local:prefs.roots.split('\n')[0]+'\\ink-garden',remote:'',mode:'Local'})
      return navigate('repositories')
    case 'clone':
      if(!online())return show('GitHub offline',btn('category:2','Connection settings','cta'))
      return show('Clone sample checkout',`<p>${repos[n].remote} → C:\\GitHub\\${repos[n].remote.split('/')[1]}</p>${demoLine}${btn('cloned:'+n,'Simulate clone','cta')}`)
    case 'cloned':repos[n].local='C:\\GitHub\\'+repos[n].remote.split('/')[1];return navigate('project/'+n)
    case 'linkRepo':return show('Link repository',`<p>Match ${projects[n]} with studio/${projects[n].toLowerCase().replaceAll(' ','-')}? Existing tasks stay private as local drafts.</p>${demoLine}${online()?btn('linked:'+n,'Confirm match','cta'):btn('category:2','Connection settings','cta')}`)
    case 'linked':
      repos[n].remote='studio/'+projects[n].toLowerCase().replaceAll(' ','-')
      repos[n].mode='Issues'
      issues.filter(i=>i.project===n).forEach(i=>{i.draft=true;delete i.number})
      return refresh('Sample repository linked')
    case 'boardFor':return navigate('board/'+n)
    case 'issue':return issueDetail(n)
    case 'newIssue':return issueEditor(-1)
    case 'editIssue':return issueEditor(n)
    case 'revise':return issueEditor(proposal.id,proposal.change)
    case 'comment':return show('Add comment',formBox('comment:'+n,area('comment','Comment'),'Preview comment'))
    case 'pullRequest':return show('Propose pull request',formBox('pr:'+n,field('pr','Pull request title',issues[n].title)+demoLine,'Preview pull request'))
    case 'toggleIssue':return previewWrite(n,{closed:!issues[n].closed},issues[n].closed?'Reopen issue':'Close issue')
    case 'conflict':issues[proposal.id].version++;issues[proposal.id].comments.push('A teammate updated this issue.');return commitIssue(proposal)
    case 'draftIssue':return commitIssue(proposal,true)
    case 'publish':if(canWrite())return commitIssue(proposal);return
    case 'start':return briefing(n)
    case 'assign':{
      const {id,p,s,body,checkout,slot,version}=launchPlan
      const item=issues[id]
      if(version!==item.version)return issueDetail(id)
      s.brief={title:labelOf(item)+' · '+item.title,body}
      item.agent=slot
      item.owner=s.id
      item.checkout=s.role==='Reviewer'?'snapshot':checkout
      item.branch=checkout==='current'?branches[p]:'task-'+(item.number??('draft-'+id))
      s.top=0
      s.briefOpen=true
      if(repos[p].mode!=='Projects')item.lane=1
      logs.unshift(['Now',slot,'Started '+labelOf(item)+' · '+item.title,p,null,s.id])
      launchPlan=null
      return goWork(p,slot)
    }
    default:return false
  }
}
function projectForm(type,id,data){
  if(type==='prefs'){
    switch(settingsTab){
      case 'General':illustrated=!!data.illustrated;compact=!!data.compact;break
      case 'Repositories':
        if(!data.roots.trim())return notify('Enter a sample folder.')
        Object.assign(prefs,{roots:data.roots.trim(),depth:Number(data.depth),scan:!!data.scan})
        return discover()
      case 'GitHub':Object.assign(prefs,{github:!!data.github,write:!!data.write,online:!!data.online});break
      case 'Context & memory':prefs.notes=!!data.notes;break
      case 'Workspace':prefs.layout=data.layout;desk().layout=data.layout;break
      case 'Notifications':prefs.alerts=!!data.alerts;break
      case 'Activity & retention':prefs.log=!!data.log;break
    }
    return refresh('Preferences saved in this tab')
  }
  if(type==='brief')return makeBrief(id,data)
  if(type==='pr')return previewWrite(id,{pr:data.pr},'Create pull request')
  if(type==='comment')return previewWrite(id,{comment:data.comment},'Add comment')
  if(type==='lane'){
    const item=issues[id]
    if(repos[item.project].mode==='Projects'&&!item.draft)return previewWrite(id,{lane:Number(data.lane)},'Update status')
    item.lane=Number(data.lane)
    if(item.lane===3)delete item.checkout
    return refresh('Local progress updated')
  }
  if(type==='saveIssue'){
    const change={title:data.title.trim(),body:data.body.trim(),agent:Number(data.agent??issues[id]?.agent)}
    if(data.label)Object.assign(change,{label:data.label,milestone:data.milestone,assignee:data.assignee})
    if(!change.body)return notifyDialog('Add a description.')
    const action=issues[id]&&!issues[id].draft?'Update issue':'Create issue'
    const p=issues[id]?.project??boardRepo
    if(localMode(p))return commitIssue({id,p,change,action:'Saved local task',version:issues[id]?.version})
    return previewWrite(id,change,action)
  }
  return workspaceForm(type,id,data)
}
