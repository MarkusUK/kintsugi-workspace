'use strict'
let issueSnapshot=null, issueRequest=0, issueOrigin='', issueNotice=''
const issueBoard=()=>issueSnapshot?.scope===projectKey(project)?issueSnapshot:null
function issueStatus(){
  return issueNotice?'<div class="scope" role="status"><span>'+h(issueNotice)+'</span>'+
    (issueOrigin?btn('retryIssues','Retry','link'):'')+'</div>':''
}
async function openIssueBoard(){
  const request=++issueRequest
  const scope=projectKey(project)
  issueSnapshot=null
  issueOrigin=issueNotice=workerFilter=''
  if(!project.repoPath)return
  issueNotice='Checking GitHub origin…'
  const current=()=>page==='board'&&scope===projectKey(project)&&request===issueRequest
  try{
    const slug=await kin.origin(project.repoPath)
    if(!current())return
    if(!slug){
      issueNotice='No GitHub origin found. Use GitHub Issues to choose a repository.'
      return render()
    }
    issueOrigin=slug
    issueNotice='Loading open issues from '+slug+'…'
    render()
    const result=await kin.issues(slug,'open',1)
    if(!current())return
    issueSnapshot={...result,scope}
    issueNotice=''
  }catch(err){
    if(!current())return
    issueNotice=String(err.message||err).replace(/^Error invoking remote method '[^']+': Error: /,'')
  }
  render()
}
function issueCards(remote){
  const progress=new Map(items('issueProgress').map(r=>[r.issueId,r]))
  return remote.issues.map(issue=>{
    const local=progress.get(issue.id)
    return {...issue,stage:local?.stage||'Queued',worker:local?.worker||'',record:local?.id}
  })
}
function issueCard(id){
  const entry=issueCards(issueBoard()).find(issue=>issue.id===Number(id))
  if(!entry)throw Error('Issue no longer on this page.')
  return entry
}
function saveIssueProgress(id,fields){
  const entry=issueCard(id)
  storeItem({issueId:entry.id,...fields},entry.record,'issueProgress')
}
function issueHeader(remote){
  return `<div class="scope"><div><strong>${h(remote.slug)}</strong> · ${h(remote.state)} · page ${remote.page}
    <div class="muted">${remote.issues.length} issue${remote.issues.length===1?'':'s'} · Fetched ${day(remote.at)} at ${clock(remote.at)} · pull requests omitted</div></div>
    <div class="row">${remote.page>1?btn('issuePage:-1','Previous'):''}${button('issuePage:0','Refresh','reset')}${remote.next?btn('issuePage:1','Next'):''}</div></div>`
}
function chooseIssues(){
  const r=issueBoard()
  show('GitHub Issues',`<form id="issueSource">
    <label>Repository<input name="slug" required placeholder="owner/repository" value="${h(r?.slug||issueOrigin)}"></label>
    <label>Issue state<select name="state">${['open','closed','all'].map(s=>option(s,s,r?.state)).join('')}</select></label>
    <p>Kin uses your GitHub CLI sign-in when available. GitHub receives the repository name and filters. No files or private tasks are uploaded.</p>
    <p>Keep local progress under ${h(project.name)}. Issue content stays in memory.</p><button class="cta">Load issues</button></form>`)
}
async function loadIssues({slug,state,page:pageNumber=1}){
  ++issueRequest
  issueNotice=''
  const scope=projectKey(project)
  show('Loading issues',`<p>${h(slug)} · page ${pageNumber}</p>`)
  const current=$('#dialog-title')
  try{
    const result=await kin.issues(slug.trim(),state,pageNumber)
    if(!modal.open||current!==$('#dialog-title')||scope!==projectKey(project))return
    issueSnapshot={...result,scope}
    workerFilter=''
    modal.close()
    render()
  }catch(err){
    if(modal.open&&current===$('#dialog-title')){
      show('Could not load issues',`<p>${h(slug)} · Previous results are unchanged.</p>${btn('github','Choose repository')}`)
      report(err)
    }
  }
}
function issueDetail(id){
  const issue=issueCard(id)
  show('#'+issue.number+' · '+issue.title,`<p>${h(issueBoard().slug)} · ${h(issue.state)} · updated ${day(issue.updated)}</p>
    <p>GitHub assignees · ${h(issue.assignees.join(', ')||'None')}</p><p>${h(issue.labels.join(' · '))} ${h(issue.milestone)}</p>
    <pre class="payload">${h(issue.body||'No description')}</pre>
    ${button('issueWeb:'+issue.number,'View, comment or edit on GitHub','arrow','link')}
    <form id="issueWorker"><input type="hidden" name="issue" value="${issue.id}">
    <label>Local worker<input name="worker" maxlength="60" value="${h(issue.worker)}"></label><button class="cta">Save locally</button></form>`)
}
Object.assign(features.board.actions,{
  github:chooseIssues,retryIssues:()=>{openIssueBoard();render()},
  localBoard:()=>{issueSnapshot=null;workerFilter='';render()},
  issue:issueDetail,
  issuePage:n=>loadIssues({...issueBoard(),page:issueBoard().page+Number(n)}),
  issueWeb:n=>kin.issueWeb(issueBoard().slug,n==='new'?n:Number(n))
})
Object.assign(features.board.forms,{
  issueSource:loadIssues,
  issueWorker:({issue,worker})=>saveIssueProgress(issue,{worker:worker.trim()})
})
