'use strict'
const stages=['Queued','Working','Review','Done']
let workerFilter=''
function taskBoard(){
  const remote=issueBoard()
  const local=items()
  const tasks=remote?[...issueCards(remote),...local]:local
  const workers=[...new Set(tasks.map(t=>t.worker).filter(Boolean))]
  if(!workers.includes(workerFilter))workerFilter=''
  const visible=tasks.filter(t=>!workerFilter||t.worker===workerFilter)
  const workerSelect=`<select id="workerFilter" aria-label="Filter by worker">${option('','All workers')}${workers.map(w=>option(w,w,workerFilter)).join('')}</select>`
  const countBadge=`<span class="popStatusTag">${visible.length} ${remote?'item':'local task'}${visible.length===1?'':'s'}</span>`
  const statusBanner=remote?issueHeader(remote):issueStatus()
  return titleRow('Task board',button('github',remote?'Issue settings':'GitHub Issues','branch','plain')+
    (remote?btn('localBoard','Local only','plain')+button('issueWeb:new','New on GitHub','arrow','plain'):'')+button('newTask','New task','plus','cta'))+
    projectHeader(remote?'Progress is local · issue state stays on GitHub':'Private to this workspace',workerSelect+countBadge)+
    (statusBanner?`<div class="boardNotice">${statusBanner}</div>`:'')+
    `<div class="lanes">${stages.map((stage,i)=>{
      const lane=visible.filter(r=>r.stage===stage)
      return `<section class="lane" data-lane-stage="${stage}"><h3><span>${stage}</span><em>${lane.length}</em></h3>
        <div class="laneCards">${lane.map(t=>`<article class="slip taskCard" draggable="true" data-task-id="${h(t.id)}" ${t.number?'data-task-issue="1"':''}>${btn((t.number?'issue:':'task:')+t.id,`<small class="taskMeta">${t.number?'#'+t.number+' · '+h(t.state)+' · ':remote?'Local · ':''}${h(t.worker||'Unassigned')}</small><strong>${h(t.title)}</strong>${t.body?`<span class="excerpt">${h(t.body)}</span>`:''}`,'openTask')}
        <div class="taskFoot"><select aria-label="Progress for ${h(t.title)}" data-stage="${t.id}" ${t.number?'data-issue':''}>${stages.map(s=>option(s,s,t.stage)).join('')}</select></div></article>`).join('')}</div>
        ${remote?'':button('newTask:'+i,'Add task','plus','laneAddBtn')}</section>`
    }).join('')}</div>`
}
let dragTask=null
document.addEventListener('dragstart',event=>{
  const card=event.target.closest?.('.taskCard[data-task-id]')
  if(!card)return
  dragTask={id:card.dataset.taskId,isIssue:card.hasAttribute('data-task-issue')}
  card.classList.add('isDragging')
  event.dataTransfer.effectAllowed='move'
  try{event.dataTransfer.setData('text/plain',dragTask.id)}catch{}
})
document.addEventListener('dragend',()=>{
  dragTask=null
  document.querySelectorAll('.taskCard.isDragging,.lane.dragOver').forEach(el=>{
    el.classList.remove('isDragging','dragOver')
  })
})
document.addEventListener('dragover',event=>{
  if(!dragTask)return
  const lane=event.target.closest?.('.lane[data-lane-stage]')
  if(!lane)return
  event.preventDefault()
  event.dataTransfer.dropEffect='move'
  document.querySelectorAll('.lane.dragOver').forEach(el=>{if(el!==lane)el.classList.remove('dragOver')})
  lane.classList.add('dragOver')
})
document.addEventListener('drop',event=>{
  if(!dragTask)return
  const lane=event.target.closest?.('.lane[data-lane-stage]')
  if(!lane)return
  event.preventDefault()
  const nextStage=lane.dataset.laneStage
  const moved=dragTask
  dragTask=null
  document.querySelectorAll('.lane.dragOver').forEach(el=>el.classList.remove('dragOver'))
  if(!stages.includes(nextStage))return
  try{
    if(moved.isIssue)saveIssueProgress(moved.id,{stage:nextStage})
    else storeItem({stage:nextStage},moved.id)
  }catch(err){render();report(err)}
})
function taskForm(t={},stage='Queued'){
  show(t.id?'Local task':'New local task',`<form id="taskForm">${fieldId(t)}
    <p class="muted">${h(project.name)}</p>
    <label>Title<input name="title" required maxlength="160" value="${h(t.title)}"></label>
    <label>Description<textarea name="body" rows="5" maxlength="12000">${h(t.body)}</textarea></label>
    <div class="pair"><label>Local worker<input name="worker" maxlength="60" placeholder="Unassigned" list="workers" value="${h(t.worker)}"></label>
    <datalist id="workers">${['Codex','Claude','Gemini','Antigravity'].map(w=>option(w,w)).join('')}</datalist>
    <label>Progress<select name="stage">${stages.map(s=>option(s,s,t.stage||stage)).join('')}</select></label></div>
    <div class="row"><button class="cta">Save task</button>${t.id?btn('removeLocal:'+t.id,'Delete','danger'):''}</div></form>`)
}
document.addEventListener('change',event=>{
  const el=event.target
  if(el.id==='workerFilter'){workerFilter=el.value;render()}
  if(el.dataset.stage&&stages.includes(el.value)){
    try{
      if(el.hasAttribute('data-issue'))saveIssueProgress(el.dataset.stage,{stage:el.value})
      else storeItem({stage:el.value},el.dataset.stage)
    }
    catch(err){render();report(err)}
  }
})
features.board={
  view:taskBoard,
  actions:{...recordActions,newTask:i=>taskForm({},stages[i]),task:id=>taskForm(item(id))},
  forms:{taskForm:({record,title,body,worker,stage})=>{
    workerFilter=''
    storeItem({title:required(title),body,worker:worker.trim(),stage},record)
  }}
}
