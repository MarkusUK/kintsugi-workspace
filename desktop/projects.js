'use strict'
// Shared project state syncs through the Kin host store so desktop and remote clients stay aligned.
const kinStore=(()=>{
  let cache=Object.create(null), hydrated=false
  const isRemote=()=>!!window.__KIN_REMOTE__
  function hydrate(all){
    cache=Object.create(null)
    if(all&&typeof all==='object'){
      for(const [k,v] of Object.entries(all))cache[k]=v
    }
    hydrated=true
    if(!isRemote()){
      for(const [k,v] of Object.entries(cache)){
        try{localStorage.setItem(k,typeof v==='string'?v:JSON.stringify(v))}catch{}
      }
    }
    window.dispatchEvent(new CustomEvent('kin:store-synced'))
  }
  function get(key){
    if(Object.hasOwn(cache,key))return cache[key]
    if(!hydrated&&!isRemote()){
      try{return localStorage.getItem(key)}catch{}
    }
    return null
  }
  function set(key,value){
    if(value===null||value===undefined){
      delete cache[key]
      if(!isRemote()){try{localStorage.removeItem(key)}catch{}}
      kin.storeSet?.(key,null)?.catch?.(()=>{})
      return
    }
    cache[key]=value
    if(!isRemote()){
      try{localStorage.setItem(key,typeof value==='string'?value:JSON.stringify(value))}catch{}
    }
    kin.storeSet?.(key,value)?.catch?.(()=>{})
  }
  function migrateLocalStorage(){
    if(isRemote()||!kin.storeImport)return
    const found={}
    try{
      for(let i=0;i<localStorage.length;i++){
        const k=localStorage.key(i)
        if(k==='kin.projects.v1'||k==='kin.folders.v1'||k==='kin.pinnedProjects.v1'||k==='lastFolder'||k?.startsWith('providers:')){
          if(!Object.hasOwn(cache,k)){
            const v=localStorage.getItem(k)
            if(v!==null)found[k]=v
          }
        }
      }
    }catch{}
    if(Object.keys(found).length)kin.storeImport(found).catch(()=>{})
  }
  return {hydrate,get,set,migrateLocalStorage}
})()
kin.storeChanged?.(all=>{
  kinStore.hydrate(all)
  data.repos=withFolders(logRepos)
  const busyEditing=(page==='settings'&&$('#settingsForm'))||
    (page==='memory'&&($('#findMemo')?.value||$('[data-memo] input:checked')))||
    (page==='repositories'&&document.activeElement?.id==='repoSearch')
  if(page==='workspace')renderShortcuts()
  else if(modal.open||busyEditing)sidebar()
  else render()
})
const folderList=()=>{
  try{
    const raw=kinStore.get('kin.folders.v1')
    const list=Array.isArray(raw)?raw:JSON.parse(raw||'[]')
    return Array.isArray(list)?list:[]
  }catch{return []}
}
const pinnedProjectKeys=()=>{
  try{
    const raw=kinStore.get('kin.pinnedProjects.v1')
    const list=Array.isArray(raw)?raw:JSON.parse(raw||'[]')
    return Array.isArray(list)?list:[]
  }catch{return []}
}
const isProjectPinned=row=>pinnedProjectKeys().includes(keyOf(row))
function toggleProjectPin(key){
  const list=pinnedProjectKeys()
  const next=list.includes(key)?list.filter(k=>k!==key):[key,...list]
  try{kinStore.set('kin.pinnedProjects.v1',JSON.stringify(next))}
  catch{toast('Could not save pinned projects.');return}
  render()
}
function withFolders(repos){
  const all=new Map(repos.map(r=>[keyOf(r),r]))
  const pinned=[...new Map(folderList().map(dir=>[keyOf({repoPath:dir}),dir])).values()].map(repoPath=>{
    const folder={repoPath,name:projectName(repoPath),count:0}
    const key=keyOf(folder)
    const row=all.get(key)||folder
    all.delete(key)
    return {...row,added:true}
  })
  return [...pinned,...all.values()]
}
function saveFolders(list){
  kinStore.set('kin.folders.v1',JSON.stringify(list))
  data.repos=withFolders(logRepos)
}
async function addProject(){
  const repoPath=await kin.folder()
  if(!repoPath)return
  const key=keyOf({repoPath})
  saveFolders([repoPath,...folderList().filter(path=>keyOf({repoPath:path})!==key)])
  openProject(data.repos[0])
}
function openProject(row){
  selected=keyOf(row)
  setProject(row)
  navigate('project')
}
const inbox={name:'Personal inbox',repoPath:''}
const projectKey=p=>p===inbox?'inbox':keyOf(p)
let project=inbox
const teamProject=(w=team)=>w&&w.kind!=='terminal'&&{name:projectName(w.cwd),repoPath:w.cwd}
function setProject(value){
  project=value||inbox
}
function records(){
  try{
    const raw=kinStore.get('kin.projects.v1')
    const saved=Array.isArray(raw)?raw:JSON.parse(raw||'[]')
    return Array.isArray(saved)?saved:[]
  }catch{return []}
}
function projectChoices(){
  const projects=new Map([['inbox',inbox]])
  for(const row of records())projects.set(row.scope,row.project)
  for(const r of [...data.repos,...[...teams.values()].map(teamProject),project].filter(Boolean))projects.set(projectKey(r),r)
  return projects
}
function projectHeader(info,extra=''){
  return `<div class="pageToolbar projectToolbar"><div class="projectPickerWrap">${icon('folder')}<select aria-label="Project" id="projectPicker" title="${h(project.repoPath||project.name)}">${[...projectChoices()].map(([key,r])=>
    option(key,r.name+(r.repoPath?' · '+r.repoPath:''),projectKey(project))).join('')}</select></div>${extra}<span class="muted projectToolbarInfo">${info}</span></div>`
}
function items(kind=page){
  return records().filter(r=>r.scope===projectKey(project)&&r.kind===kind).sort((a,b)=>b.updated-a.updated)
}
function item(id){
  const record=items().find(r=>r.id===id)
  if(!record)throw Error('Record unavailable in this project.')
  return record
}
function storeItem(fields,id,kind=page){
  const rows=records()
  const row=id?rows.find(r=>r.id===id&&r.kind===kind&&r.scope===projectKey(project)):
    {id:crypto.randomUUID(),kind,scope:projectKey(project),project:{name:project.name,repoPath:project.repoPath||''},created:Date.now()}
  if(!row)throw Error('Record unavailable in this project.')
  if(!id)rows.push(row)
  Object.assign(row,fields,{updated:Date.now()})
  saveRecords(rows)
}
function saveRecords(rows){
  try{kinStore.set('kin.projects.v1',JSON.stringify(rows))}
  catch{throw Error('Unable to save to this profile. Check available storage.')}
  modal.close()
  render()
}
function confirmRemove(id){
  show('Remove local record?',`<p>${h(item(id).title)}</p><p>This permanently deletes this record from Kin.</p>
    <div class="actions">${btn('close','Cancel')}${btn('erase:'+id,'Delete','danger')}</div>`)
}
function erase(id){
  item(id)
  saveRecords(records().filter(r=>r.id!==id))
}
const recordActions={removeLocal:confirmRemove,erase}
const fieldId=row=>`<input type="hidden" name="record" value="${h(row?.id)}">`
function required(value){
  if(!value.trim())throw Error('Fill in the required fields.')
  return value.trim()
}

function projectView(){
  const row=repo()||project
  const entries=data.entries.filter(e=>keyOf(e)===selected)
  const notes=items('memory').sort((a,b)=>Number(b.pinned)-Number(a.pinned))
  const workspace=workspaceFor(row.repoPath)
  const sessions=workspace?workspace.alive.filter(Boolean).length:0
  const working=workspace&&isWorkspaceWorking(workspace)
  const summaries=[
    ['Logged entries',entries.length,'activity','projectLog'],
    ['Open local tasks',items('board').filter(r=>r.stage!=='Done').length,'board','page:board'],
    ['Notes',notes.length,'memory','page:memory']
  ]
  const isPinned=isProjectPinned(row)
  return titleRow(h(row.name),
    button('projectLog','View log','log','plain')+
    (!window.__KIN_REMOTE__&&row.repoPath?button('powershell','Open PowerShell window','terminal','plain'):'')+
    (row.repoPath?button('openProject',workspace?'Return to workspace':'Open workspace','desk','cta'):''))+
    `<div class="projectSummaryBar">
      <div class="projectSummaryLeft">
        <span class="repoCardIcon">${icon('folder')}</span>
        <span class="repoCardPath" title="${h(row.repoPath||'History only')}">${h(row.repoPath||'History only')}</span>
        ${row.branch?`<span class="repoBranchPill">${icon('branch')}<span>${h(row.branch)}</span></span>`:''}
        ${workspace?`<span class="repoStatus${sessions?' running':''}${working?' working':''}">${sessions} session${sessions===1?'':'s'} running</span>`:'<span class="popStatusTag">Not open</span>'}
      </div>
      <div class="row projectLinks">
        ${button('pinProject:'+encodeURIComponent(keyOf(row)),isPinned?'Unpin project':'Pin project','pin','plain repoOpenBtn'+(isPinned?' isPinned':''))}
        ${row.repoPath?button('projectGithub','Open on GitHub','arrow','plain repoOpenBtn'):''}
        ${row.added?btn('forgetFolder','Remove shortcut','link'):''}
      </div>
    </div>`+
    '<div class="metrics">'+summaries.map(([name,n,id,act])=>btn(act,icon(pages[id][0])+'<span>'+name+'</span><b>'+n+'</b>'+icon('arrow'))).join('')+'</div>'+
    '<div class="lower dashLower"><section class="dashCard">'+titleRow('Project activity',button('new','Log entry','plus','plain'))+
    (entries.slice(0,8).map(e=>btn('entry:'+data.entries.indexOf(e),badge(e.agent)+'<span><strong>'+h(e.title)+'</strong><span class="muted">'+h(label(e.agent))+
      '</span></span><time>'+day(e.timestamp)+'</time>'+icon('next'),'entryLink')).join('')||'<p class="muted popEmpty">No entries for this folder yet.</p>')+
    '</section><section class="dashCard">'+titleRow('Project memory',button('projectNewNote','Note','plus','plain')+btn('page:memory','All notes','link'))+
    (notes.slice(0,4).map(n=>btn('projectNote:'+n.id,'<strong>'+h(n.title)+'</strong><span class="excerpt">'+h(n.body)+'</span>','hint')).join('')||
      '<p class="muted popEmpty">No notes for this project yet.</p>')+'</section></div>'
}
features.project={
  view:projectView,forms:{},
  actions:{
    openProject:()=>launch(project.repoPath),
    projectGithub:()=>kin.projectGithub(project.repoPath),
    projectLog:()=>journal(selected),
    projectNote:id=>{navigate('memory');memoForm(item(id))},
    projectNewNote:()=>{navigate('memory');memoForm()},
    forgetFolder:()=>{
      saveFolders(folderList().filter(path=>keyOf({repoPath:path})!==selected))
      selected=''
      navigate('repositories')
      toast('Shortcut removed. Files, history and scans are unchanged.')
    }
  }
}
