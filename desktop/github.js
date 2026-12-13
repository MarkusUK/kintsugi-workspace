'use strict'
function repository(value){
  if(typeof value!=='string'||!/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i.test(value)||
     /^\.+$/.test(value.split('/')[1]))throw Error('Enter a GitHub repository as owner/name.')
  return value
}
function issueURL(repo,number){
  if(number!=='new'&&!(Number.isSafeInteger(number)&&number>0))throw Error('Invalid issue number.')
  return `https://github.com/${repository(repo)}/issues/${number}`
}
// This adapter has no token, cookie jar, user-provided URL or mutation method.
async function publicIssues(repo,state,page,request=fetch){
  const slug=repository(repo)
  if(!['open','closed','all'].includes(state)||!Number.isSafeInteger(page)||page<1||page>10000)throw Error('Invalid issue filter.')
  const url=`https://api.github.com/repos/${slug}/issues?state=${state}&per_page=50&page=${page}&sort=updated`
  const res=await request(url,{
    redirect:'error',signal:AbortSignal.timeout(12000),credentials:'omit',
    headers:{Accept:'application/vnd.github+json','User-Agent':'Kintsugi-Workspace'}
  })
  if(res.status===404)throw Error('Repository unavailable. Check the name and public visibility.')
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
module.exports={publicIssues,issueURL}
