'use strict'
// Messages belong to the workspace and address immutable session IDs, never PTY input.
function sessionMail(w,slot){
  const from=w.slots[slot]
  const selection=w.terms[from].getSelection()
  for(const m of w.messages)if(m.to===from)m.read=true
  const destination=id=>(w.paneNames[w.slots.indexOf(id)]||'Parked')+' · '+sessionName(w,id)
  const recipients=w.alive.flatMap((live,id)=>live&&id!==from?[id]:[])
  const history=w.messages.filter(m=>m.from===from||m.to===from)
  show('Messages · '+sessionName(w,from),`
    <p class="muted">${hasTools(w,from)?'Kin MCP enabled · Ask this agent to check its inbox.':'Manual inbox · Copy messages to this terminal yourself.'} Messages clear when the workspace stops.</p>
    ${hasTools(w,from)&&w.alive[from]&&w.providers[from].startsWith('codex')?`<details>
      <summary>Codex inbox prompt · ${w.armed?.[from]?'armed for one message':'off'}</summary>
      <form id="armInbox">
      <p class="muted">Queue one prompt to check the inbox when the next agent message arrives. This can spend tokens. Use only this pane’s session UUID from /status. Re-arm for another prompt.</p>
      ${w.armed?.[from]?'':'<label>Codex session UUID<input required name="thread" maxlength="36"></label>'}
      <button>${w.armed?.[from]?'Turn off':'Enable once'}</button></form></details>`:''}
    <div class="mailHistory">${history.map((m,i)=>`
      <article>
        #${m.id} <strong>${h(m.sender)} → ${h(m.recipient)}</strong> · ${clock(m.time)}
        <pre>${h(m.body)}</pre>
        <div class="row">${btn('copyMail:'+i,'Copy','link')}
        ${w.alive[from]&&m.to===from&&recipients.includes(m.from)?btn('replyMail:'+i,'Reply','link'):''}
        <span class="muted">${m.agentRead?'Read by agent':m.read?'Opened in Kin':'In inbox'}${m.replyTo?' · Reply to #'+m.replyTo:''}${m.notification?' · '+h(m.notification):''}</span></div>
      </article>`).join('')}</div>
    ${w.alive[from]&&recipients.length?`<form id="sendMail">
      <label>To<select name="recipient">${recipients.map(id=>option(id,destination(id))).join('')}</select></label>
      <label>Message<textarea name="message" required rows="5" maxlength="20000"></textarea></label>
      <p class="muted">Connected agents can read these messages with get_messages. Sending does not start a turn.</p>
      <button class="cta">Send to inbox</button>
    </form>`:'<p>Two running panes are needed to send a message.</p>'}`
  )
  const arm=$('#armInbox')
  if(arm)arm.onsubmit=async event=>{
    event.preventDefault()
    event.stopPropagation()
    const thread=arm.elements.thread?.value.trim()||''
    try{
      await kin.arm(w.id,from,thread)
      w.armed??={}
      w.armed[from]=!!thread
      arm.closest('details').querySelector('summary').textContent='Codex inbox prompt · '+(thread?'armed for one message':'off')
      arm.closest('details').open=false
      modal.close()
      toast(thread?'One Codex inbox prompt enabled':'Codex inbox prompt off')
    }catch(error){report(error)}
  }
  const list=$('.mailHistory')
  list.scrollTop=list.scrollHeight
  let replyTo
  list.onclick=async event=>{
    const button=event.target.closest('[data-action]')
    if(!button)return
    event.stopPropagation()
    const [type,index]=button.dataset.action.split(':')
    const message=history[index]
    if(type==='copyMail'){
      try{await kin.copy(message.body);button.textContent='Copied'}catch(error){report(error)}
    }else{
      replyTo=message
      $('#sendMail select').value=message.from
      $('#sendMail textarea').focus()
    }
  }
  updateStrips(w)
  const form=$('#sendMail')
  if(!form)return
  const input=form.elements.message
  if(selection.length<=input.maxLength)input.value=selection
  else $('#formError').textContent='Selection exceeds 20,000 characters. Choose a shorter passage.'
  input.focus()
  form.onsubmit=event=>{
    event.preventDefault()
    event.stopPropagation()
    const to=Number(form.elements.recipient.value)
    if(!input.value.trim())return report('Write a message first.')
    if(w!==team||w.slots[slot]!==from||!w.alive[from]||!recipients.includes(to)||!w.alive[to]){
      return report('Session unavailable. Reopen Messages and choose another session.')
    }
    postMessageToSession(w,from,to,input.value,replyTo?.from===to?replyTo.id:undefined)
    modal.close()
    updateStrips(w)
    toast('Sent to '+destination(to)+' · Kin inbox')
    focusPane(slot)
  }
}

const hasTools=(w,id)=>w.connected&&/^(codex(?: · .*)?|claude)$/.test(w.providers[id])
function postMessageToSession(w,from,to,body,replyTo){
  if(!w.alive[from]||!w.alive[to]||from===to)throw Error('Choose another running session.')
  if(replyTo&&!w.messages.some(m=>m.id===replyTo&&m.to===from&&m.from===to))throw Error('Invalid reply recipient.')
  const message={id:w.messages.length+1,from,to,sender:sessionName(w,from),recipient:sessionName(w,to),
    body,replyTo,time:Date.now(),read:false,agentRead:false}
  w.messages.push(message)
  updateStrips(w)
  return message
}
async function workspaceRequest(w,id,name,args){
  if(!w||teams.get(w.id)!==w||!w.alive[id]||!hasTools(w,id))throw Error('Kin connection unavailable.')
  switch(name){
    case 'list_sessions':
      return {self:id+1,sessions:w.alive.flatMap((live,i)=>live?[{
        id:i+1,label:sessionName(w,i),pane:w.paneNames[w.slots.indexOf(i)]||'Parked',
        branch:w.branches[i]?.branch||null,inbox:hasTools(w,i)?'MCP':'manual',promptArmed:!!w.armed?.[i]
      }]:[])}
    case 'get_messages':{
      const deadline=Date.now()+1000*(args.waitSeconds||0)
      const inbox=()=>w.messages.filter(m=>m.to===id&&(args.includeRead||!m.agentRead))
      while(Date.now()<deadline&&!inbox().length){
        await new Promise(resolve=>setTimeout(resolve,250))
        if(teams.get(w.id)!==w||!w.alive[id])throw Error('Session closed.')
      }
      const messages=inbox()
      for(const m of messages)m.agentRead=true
      return messages.map(m=>({id:m.id,from:m.from+1,sender:m.sender,message:m.body,replyTo:m.replyTo,time:m.time}))
    }
    case 'send_message':{
      const to=args.to-1
      const m=postMessageToSession(w,id,to,args.message,args.replyTo)
      toast(m.sender+' → '+m.recipient+' · Kin inbox')
      if(w.armed?.[to]){
        w.armed[to]=false
        m.notification=await kin.notify(w.id,to)
        if(m.notification)toast(m.notification)
      }
      return {id:m.id,to:m.recipient,delivery:m.notification||(hasTools(w,to)?'In inbox. Recipient must call get_messages.':'Manual inbox only. Requires user handoff.')}
    }
    case 'get_project_memory':return sharedNotes(w)
    case 'save_project_memory':return appendNote(w,id,args)
    default:throw Error('Unknown Kin operation.')
  }
}
kin.onRequest(async({key,workspace,id,name,args})=>{
  try{kin.respond(key,await workspaceRequest(teams.get(workspace),id,name,args))}
  catch(error){kin.respond(key,null,error.message)}
})
