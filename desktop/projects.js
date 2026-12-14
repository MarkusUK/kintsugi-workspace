'use strict'
// The working set belongs to this desktop profile. Logs and terminal output never enter it automatically.
const folderList=()=>{
  try{
    const list=JSON.parse(localStorage.getItem('kin.folders.v1')||'[]')
    return Array.isArray(list)?list:[]
  }catch{return []}
}
const pinnedProjectKeys=()=>{
  try{
    const list=JSON.parse(localStorage.getItem('kin.pinnedProjects.v1')||'[]')
    return Array.isArray(list)?list:[]
  }catch{return []}
}
const isProjectPinned=row=>pinnedProjectKeys().includes(keyOf(row))
function toggleProjectPin(key){
  const list=pinnedProjectKeys()
  const next=list.includes(key)?list.filter(k=>k!==key):[key,...list]
  try{localStorage.setItem('kin.pinnedProjects.v1',JSON.stringify(next))}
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
  localStorage.setItem('kin.folders.v1',JSON.stringify(list))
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
    const saved=JSON.parse(localStorage.getItem('kin.projects.v1')||'[]')
    return Array.isArray(saved)?saved:[]
  }catch{return []}
}
function projectChoices(){
  const projects=new Map([['inbox',inbox]])
  for(const row of records())projects.set(row.scope,row.project)
  for(const r of [...data.repos,...[...teams.values()].map(teamProject),project].filter(Boolean))projects.set(projectKey(r),r)
  return projects
}
function projectHeader(info){
  return `<div class="scope projectHeader"><select aria-label="Project" id="projectPicker" title="${h(project.repoPath||project.name)}">${[...projectChoices()].map(([key,r])=>
    option(key,r.name+(r.repoPath?' · '+r.repoPath:''),projectKey(project))).join('')}</select><span class="muted">${info}</span></div>`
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
  try{localStorage.setItem('kin.projects.v1',JSON.stringify(rows))}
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
  const summaries=[['Open local tasks',items('board').filter(r=>r.stage!=='Done').length,'board'],
    ['Notes',notes.length,'memory']]
  return titleRow(h(row.name),button('projectLog','View log','log')+
    (row.repoPath?button('powershell','Open PowerShell window','terminal'):'')+
    (row.repoPath?button('openProject',workspace?'Return to workspace':'Open workspace','desk','cta'):''))+
    '<div class="scope"><span class="muted">'+h(row.repoPath||'History only')+' · '+h(row.branch||'No recorded branch')+
    ' · '+sessions+' session'+(sessions===1?'':'s')+' running</span><div class="row projectLinks">'+
    button('pinProject:'+encodeURIComponent(keyOf(row)),isProjectPinned(row)?'Unpin project':'Pin project','pin','link')+
    (row.repoPath?button('projectGithub','Open on GitHub','arrow','link'):'')+
    (row.added?btn('forgetFolder','Remove shortcut','link'):'')+'</div></div>'+
    '<div class="metrics pair">'+summaries.map(([name,n,id])=>btn('page:'+id,icon(pages[id][0])+'<span>'+name+'</span><b>'+n+'</b>'+icon('arrow'))).join('')+'</div>'+
    '<div class="lower"><section>'+titleRow('Project activity',button('new','Log entry','plus'))+
    (entries.slice(0,8).map(e=>btn('entry:'+data.entries.indexOf(e),badge(e.agent)+'<span><strong>'+h(e.title)+'</strong><span class="muted">'+h(label(e.agent))+
      '</span></span><time>'+day(e.timestamp)+'</time>'+icon('next'),'entryLink')).join('')||'<p class="muted">No entries for this folder yet.</p>')+
    '</section><section>'+titleRow('Project memory',btn('page:memory','All notes','link'))+
    (notes.slice(0,3).map(n=>btn('projectNote:'+n.id,'<strong>'+h(n.title)+'</strong><span class="excerpt">'+h(n.body)+'</span>','hint')).join('')||
      '<p class="muted">No notes for this project.</p>')+'</section></div>'
}
features.project={
  view:projectView,forms:{},
  actions:{
    openProject:()=>launch(project.repoPath),
    projectGithub:()=>kin.projectGithub(project.repoPath),
    projectLog:()=>journal(selected),
    projectNote:id=>{navigate('memory');memoForm(item(id))},
    forgetFolder:()=>{
      saveFolders(folderList().filter(path=>keyOf({repoPath:path})!==selected))
      selected=''
      navigate('repositories')
      toast('Shortcut removed. Files, history and scans are unchanged.')
    }
  }
}
