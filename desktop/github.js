'use strict'
const path=require('node:path')
const fs=require('node:fs')
const run=require('node:util').promisify(require('node:child_process').execFile)

// Never forward remote URLs (which may contain credentials) to the renderer.
function githubSlug(remote){
  const match=/^(?:https?:\/\/(?:[^/\s]*@)?github\.com\/|git@github\.com:|ssh:\/\/(?:git@)?github\.com(?::22)?\/)([^/\s]+\/[^/\s]+?)\/?$/i.exec(remote.trim())
  if(!match)return null
  try{return repository(match[1].replace(/\.git$/i,''))}catch{return null}
}
async function projectOrigin(folder){
  if(typeof folder!=='string'||!path.isAbsolute(folder)||/^[\\/]{2}/.test(folder))return null
  try{
    // Require this checkout's own .git entry, including linked worktrees.
    await fs.promises.access(path.join(folder,'.git'))
    const {stdout}=await run('git',['-C',folder,'config','--local','--no-includes','--get','remote.origin.url'],
      {windowsHide:true,timeout:4000,maxBuffer:16384})
    return githubSlug(stdout)
  }catch{return null}
}
function repository(value){
  if(typeof value!=='string'||!/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i.test(value)||
     /^\.+$/.test(value.split('/')[1]))throw Error('Enter a GitHub repository as owner/name.')
  return value
}
function issueURL(repo,number){
  if(number!=='new'&&!(Number.isSafeInteger(number)&&number>0))throw Error('Invalid issue number.')
  return `https://github.com/${repository(repo)}/issues/${number}`
}
// Only called with the fixed, validated issue endpoint constructed below.
async function requestIssues(url,options,execute=run,anonymous=fetch){
  const endpoint=url.slice('https://api.github.com/'.length)
  let stdout
  try{
    // gh handles its own authentication. Never read credentials or forward CLI diagnostics.
    ;({stdout}=await execute('gh',['api','--hostname','github.com','--method','GET','--include',endpoint],{
      windowsHide:true,timeout:12000,maxBuffer:8*1024*1024,
      env:{...process.env,GH_PROMPT_DISABLED:'1',GH_NO_UPDATE_NOTIFIER:'1',GH_PAGER:'cat'}
    }))
  }catch(error){
    if(error.code==='ENOENT'||/gh auth login|GH_TOKEN/i.test(error.stderr||''))return anonymous(url,{...options,signal:AbortSignal.timeout(12000)})
    if(/HTTP 404|HTTP 401/.test(error.stderr||''))throw Error('Repository unavailable. Check the repository and your GitHub CLI sign-in.')
    throw Error('GitHub CLI could not load issues. Check your connection, repository access and GitHub rate limit.')
  }
  const split=/\r?\n\r?\n/.exec(stdout)
  if(!split||!/^HTTP\/\S+ 200\b/.test(stdout))throw Error('Unexpected GitHub CLI response.')
  const link=stdout.slice(0,split.index).match(/^link:\s*(.+)$/im)?.[1]
  return new Response(stdout.slice(split.index+split[0].length),{headers:link?{link}:{}})
}

async function publicIssues(repo,state,page,request=fetch){
  const slug=repository(repo)
  if(!['open','closed','all'].includes(state)||!Number.isSafeInteger(page)||page<1||page>10000)throw Error('Invalid issue filter.')
  const url=`https://api.github.com/repos/${slug}/issues?state=${state}&per_page=50&page=${page}&sort=updated`
  const res=await request(url,{
    redirect:'error',signal:AbortSignal.timeout(12000),credentials:'omit',
    headers:{Accept:'application/vnd.github+json','User-Agent':'Kintsugi-Workspace'}
  })
  if(res.status===404)throw Error('Repository unavailable. Check the name or sign in with gh auth login for private issues.')
  if(res.status===403||res.status===429)throw Error('GitHub denied the read or rate limited it. Try later.')
  if(!res.ok)throw Error('GitHub returned '+res.status)
  const rows=await res.json()
  if(!Array.isArray(rows))throw Error('Unexpected issue list.')
  const issues=rows.filter(r=>!r.pull_request).map(r=>{
    if(!Number.isSafeInteger(r.id)||r.id<=0||r.html_url?.toLowerCase()!==issueURL(slug,r.number).toLowerCase()){
      throw Error('The issue identity changed. Check the repository name.')
    }
    return {id:r.id,number:r.number,title:r.title,body:r.body||'',state:r.state,updated:r.updated_at,
      assignees:r.assignees.map(a=>a.login),labels:r.labels.map(l=>l.name),milestone:r.milestone?.title}
  })
  return {slug,state,page,issues,next:res.headers.get('link')?.includes('rel="next"')||false,at:Date.now()}
}
module.exports={publicIssues,issueURL,projectOrigin,githubSlug,requestIssues}
