'use strict'
// Agent-to-agent messages belong to the workspace and address immutable session IDs, never PTY input.
const hasTools=(w,id)=>w.connected&&/^(codex(?: · .*)?|claude|agy)$/.test(w.providers[id])
function postMessageToSession(w,from,to,body,replyTo){
  if(!w.alive[from]||!w.alive[to]||from===to)throw Error('Choose another running session.')
  if(replyTo&&!w.messages.some(m=>m.id===replyTo&&m.to===from&&m.from===to))throw Error('Invalid reply recipient.')
  const message={id:w.messages.length+1,from,to,sender:sessionName(w,from),recipient:sessionName(w,to),
    body,replyTo,time:Date.now(),read:false,agentRead:false,prompted:false}
  w.messages.push(message)
  updateStrips(w)
  return message
}
async function workspaceRequest(w,id,name,args){
  if(!w||teams.get(w.id)!==w||!w.alive[id]||!hasTools(w,id))throw Error('Kin connection unavailable.')
  markPaneWorking(w,id,4000)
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
      if(messages.length)updateStrips(w)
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
