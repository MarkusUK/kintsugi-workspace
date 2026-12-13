'use strict'
// The working set belongs to this desktop profile. Logs and terminal output never enter it automatically.
const inbox={name:'Personal inbox',repoPath:''}
const projectKey=p=>p===inbox?'inbox':keyOf(p)
let project=inbox
const teamProject=()=>team&&{name:projectName(team.cwd),repoPath:team.cwd}
function setProject(value){
  project=value||inbox
}
function records(){
  const saved=JSON.parse(localStorage.getItem('kin.projects.v1')||'[]')
  if(!Array.isArray(saved))throw Error('Could not read your local projects.')
  return saved
}
function projectChoices(){
  const projects=new Map([['inbox',inbox]])
  for(const row of records())projects.set(row.scope,row.project)
  for(const r of [...data.repos,teamProject(),project].filter(Boolean))projects.set(projectKey(r),r)
  return projects
}
function projectHeader(info){
  return `<div class="scope projectHeader"><select aria-label="Project" id="projectPicker">${[...projectChoices()].map(([key,r])=>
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
