'use strict'
// Messages belong to the workspace and address immutable session IDs, never PTY input.
function sessionMail(w,slot){
  const from=w.slots[slot]
  const selection=w.terms[from].getSelection()
  for(const m of w.messages)if(m.to===from)m.read=true
  const destination=id=>w.paneNames[w.slots.indexOf(id)]+' · '+sessionName(w,id)
  const recipients=w.slots.filter(id=>id!==from&&w.alive[id])
  const history=w.messages.filter(m=>m.from===from||m.to===from)
  show('Messages · '+sessionName(w,from),`
    <div class="mailHistory">${history.map((m,i)=>`
      <article>
        <strong>${h(m.sender)} → ${h(m.recipient)}</strong> · ${clock(m.time)}
        <pre>${h(m.body)}</pre>
        <div class="row">${btn('copyMail:'+i,'Copy','link')}
        ${w.alive[from]&&m.to===from&&recipients.includes(m.from)?btn('replyMail:'+i,'Reply','link'):''}
        <span class="muted">${m.read?'Opened':'In inbox'}</span></div>
      </article>`).join('')}</div>
    ${w.alive[from]&&recipients.length?`<form id="sendMail">
      <label>To<select name="recipient">${recipients.map(id=>option(id,destination(id))).join('')}</select></label>
      <label>Message<textarea name="message" required rows="5" maxlength="20000"></textarea></label>
      <p class="muted">Sends to this session’s Kin inbox. Copy and paste into the agent to share it there. Messages clear when the workspace stops.</p>
      <button class="cta">Send to inbox</button>
    </form>`:'<p>Two running panes are needed to send a message.</p>'}`
  )
  const list=$('.mailHistory')
  list.scrollTop=list.scrollHeight
  list.onclick=async event=>{
    const button=event.target.closest('[data-action]')
    if(!button)return
    event.stopPropagation()
    const [type,index]=button.dataset.action.split(':')
    const message=history[index]
    if(type==='copyMail'){
      try{await kin.copy(message.body);button.textContent='Copied'}catch(error){report(error)}
    }else{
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
    if(w!==team||w.slots[slot]!==from||!w.alive[from]||!recipients.includes(to)||!w.alive[to]||!w.slots.includes(to)){
      return report('Session unavailable. Reopen Messages and choose another session.')
    }
    w.messages.push({from,to,sender:sessionName(w,from),recipient:sessionName(w,to),body:input.value,time:Date.now(),read:false})
    modal.close()
    updateStrips(w)
    toast('Sent to '+destination(to)+' · Kin inbox')
    focusPane(slot)
  }
}
