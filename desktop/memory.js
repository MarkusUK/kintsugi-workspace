'use strict'
const noteTypes=['Decision','Working note','Convention','Open question']
let memoFilter='all'
function memory(){
  const allNotes=items().sort((a,b)=>Number(b.pinned)-Number(a.pinned))
  const sharedCount=allNotes.filter(n=>n.shared).length
  const pinnedCount=allNotes.filter(n=>n.pinned).length
  if((memoFilter==='shared'&&!sharedCount)||(memoFilter==='pinned'&&!pinnedCount))memoFilter='all'
  const notes=allNotes.filter(n=>{
    if(memoFilter==='shared'&&!n.shared)return false
    if(memoFilter==='pinned'&&!n.pinned)return false
    return true
  })
  const searchHtml=`<div class="repoSearchWrap memoSearchWrap">${icon('search')}<input type="search" id="findMemo" aria-label="Search notes" placeholder="Search notes, sources and authors…"></div>`
  return titleRow('Memory',button('brief','Preview briefing','send','plain')+button('newMemo','New note','plus','cta'))+
    projectHeader('Private by default · shared notes sync via Kin MCP',searchHtml)+
    (allNotes.length?`<div class="row repoFilterPills memoFilterRow">
      ${btn('memoFilter:all',`All (${allNotes.length})`,'plain'+(memoFilter==='all'?' current':''))}
      ${sharedCount?btn('memoFilter:shared',`Shared with agents (${sharedCount})`,'plain'+(memoFilter==='shared'?' current':'')):''}
      ${pinnedCount?btn('memoFilter:pinned',`Pinned (${pinnedCount})`,'plain'+(memoFilter==='pinned'?' current':'')):''}
    </div>`:'')+
    `<div class="memoGrid">${notes.map(n=>`<article class="slip memoCard${n.pinned?' isPinned':''}${n.shared?' isShared':''}" data-memo="${n.id}">
      <div class="memoCardHead">
        <div class="repoMetaGroup">
          <span class="popStatusTag">${h(n.type||'Note')}</span>
          ${n.shared?'<span class="popStatusTag accent">Shared</span>':''}
        </div>
        ${button('pinMemo:'+n.id,n.pinned?'Unpin':'Pin','pin','plain memoPinBtn'+(n.pinned?' isPinned':''))}
      </div>
      <h3>${h(n.title)}</h3>
      <p class="memoBody">${h(n.body)}</p>
      <p class="memoMeta">${h(n.author)} · ${day(n.updated)}${n.origin?' · '+h(n.origin):''}</p>
      <div class="memoFoot"><label class="memoIncludeLabel"><input type="checkbox" value="${n.id}" name="include"> Include in briefing</label>${btn('memo:'+n.id,'Edit','link')}</div>
      </article>`).join('')}</div>
      <div class="empty repoEmpty" id="noNotes" ${notes.length?'hidden':''}>
        <p>${allNotes.length?'No matching notes.':'Keep project decisions, conventions, and open questions here. Shared notes are automatically readable by connected agents via Kin MCP.'}</p>
        ${allNotes.length?'':button('newMemo','Create first note','plus','cta')}
      </div>`
}
document.addEventListener('input',event=>{
  if(event.target.id!=='findMemo')return
  const text=event.target.value.toLowerCase()
  for(const el of document.querySelectorAll('[data-memo]')){
    el.hidden=!el.textContent.toLowerCase().includes(text)
    if(el.hidden)el.querySelector('input').checked=false
  }
  $('#noNotes').hidden=!!$('[data-memo]:not([hidden])')
})
function memoForm(n={}){
  show(n.id?'Edit note':'New project note',`<form id="memoForm">${fieldId(n)}
    <label>Title<input name="title" maxlength="160" required value="${h(n.title)}"></label>
    <label>Note<textarea name="body" rows="6" required maxlength="12000">${h(n.body)}</textarea></label>
    <div class="pair"><label>Type<select name="type">${noteTypes.map(t=>option(t,t,n.type)).join('')}</select></label>
    <label>Author<input name="author" maxlength="80" required value="${h(n.author||'Me')}"></label></div>
    <label>Source or revision · optional<input name="origin" maxlength="200" value="${h(n.origin)}"></label>
    ${project===inbox?'':`<label><input type="checkbox" name="shared" ${n.shared?'checked':''}> Share with connected agents in this project</label>`}
    <div class="row"><button class="cta">Save note</button>${n.id?btn('removeLocal:'+n.id,'Delete','danger'):''}</div></form>`)
}
function briefing(){
  const notes=[...document.querySelectorAll('[data-memo]:not([hidden]) input:checked')].map(el=>item(el.value))
  if(!notes.length)return toast('Select one or more notes to include.')
  const text=[`Project notes for ${project.name}. Check against the current checkout.`,
    ...notes.map(n=>`## ${n.title}\n${n.type} · ${n.author} · ${day(n.updated)}${n.origin?' · '+n.origin:''}\n${n.body}`)].join('\n\n')
  show('Briefing preview',`<p>Check the selected notes for conflicts and private details before sharing.</p>
    <pre class="payload">${h(text)}</pre><button id="copyBrief" class="cta">Copy briefing</button>`)
  $('#copyBrief').onclick=async()=>{
    try{await kin.copy(text);modal.close();toast('Briefing copied')}catch(err){report(err)}
  }
}
features.memory={
  view:memory,
  actions:{...recordActions,newMemo:()=>memoForm(),memo:id=>memoForm(item(id)),brief:briefing,
    memoFilter:v=>{memoFilter=v||'all';render()},
    pinMemo:id=>storeItem({pinned:!item(id).pinned},id)},
  forms:{memoForm:({record,title,body,type,author,origin,shared})=>{
    required(body)
    storeItem({title:required(title),body,type,author:required(author),origin:origin.trim(),shared:!!shared,pinned:record?item(record).pinned:false},record)
  }}
}

function sharedNotes(w){
  const scope=projectKey(teamProject(w))
  return records().filter(n=>n.kind==='memory'&&n.scope===scope&&n.shared===true)
    .sort((a,b)=>Number(b.pinned)-Number(a.pinned)||b.updated-a.updated)
    .map(({title,body,type,author,updated,origin,pinned})=>({title,body,type,author,updated,origin,pinned}))
}
function appendNote(w,id,{title,body}){
  const rows=records(), target=teamProject(w),now=Date.now()
  const note={kind:'memory',id:crypto.randomUUID(),project:target,scope:projectKey(target),title:title.trim(),
    body,type:'Working note',author:sessionName(w,id),origin:'Kin MCP',shared:true,pinned:false,created:now,updated:now}
  rows.push(note)
  kinStore.set('kin.projects.v1',JSON.stringify(rows))
  if(page==='memory'&&!modal.open&&projectKey(project)===note.scope&&!$('#findMemo')?.value&&!$('[data-memo] input:checked'))render()
  toast(note.author+' added a shared note to '+target.name)
  return {saved:true,title:note.title}
}
