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
  return titleRow('Task board',button('github',remote?'Issue settings':'GitHub Issues','branch')+
    (remote?btn('localBoard','Local only')+button('issueWeb:new','New on GitHub','arrow'):'')+button('newTask','New task','plus','cta'))+
    projectHeader(remote?'Progress is local · issue state stays on GitHub':'Private to this desktop')+
    (remote?issueHeader(remote):issueStatus())+
    `<div class="scope"><span>${visible.length} ${remote?'item':'local task'}${visible.length===1?'':'s'}</span><select id="workerFilter" aria-label="Filter by worker">${option('','All workers')}${workers.map(w=>option(w,w,workerFilter)).join('')}</select></div>
    <div class="lanes">${stages.map((stage,i)=>{
      const lane=visible.filter(r=>r.stage===stage)
      return `<section class="lane"><h3>${stage} <em>${lane.length}</em></h3>
        ${lane.map(t=>`<article class="slip">${btn((t.number?'issue:':'task:')+t.id,`<small>${t.number?'#'+t.number+' · '+h(t.state)+' · ':remote?'Local · ':''}${h(t.worker||'Unassigned')}</small><strong>${h(t.title)}</strong><span class="excerpt">${h(t.body)}</span>`,'openTask')}
        <select aria-label="Progress for ${h(t.title)}" data-stage="${t.id}" ${t.number?'data-issue':''}>${stages.map(s=>option(s,s,t.stage)).join('')}</select></article>`).join('')}
        ${remote?'':button('newTask:'+i,'Add task','plus','link')}</section>`
    }).join('')}</div>`
}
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
