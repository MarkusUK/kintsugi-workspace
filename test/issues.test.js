'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {publicIssues,issueURL,githubSlug,requestIssues}=require('../desktop/github')
test('detect GitHub origin without exposing embedded credentials or using another host',()=>{
  for(const remote of ['git@github.com:team/sample.git','https://github.com/team/sample/',
    'ssh://git@github.com/team/sample.git','https://test:example@github.com/team/sample.git']){
    assert.equal(githubSlug(remote),'team/sample')
  }
  for(const remote of ['https://github.com.example.org/a/b','https://github.com@elsewhere.org/a/b',
    'git@gitlab.com:a/b.git','https://github.com/a/b?token=x','https://github.com/a/b/extra','C:/project']){
    assert.equal(githubSlug(remote),null)
  }
})
test('use a read-only GitHub CLI request, preserve pagination and fall back when missing',async()=>{
  const response=await publicIssues('team/sample','open',1,(url,opts)=>requestIssues(url,opts,async(cmd,args)=>{
    assert.equal(cmd,'gh')
    assert.deepEqual(args,['api','--hostname','github.com','--method','GET','--include','repos/team/sample/issues?state=open&per_page=50&page=1&sort=updated'])
    return {stdout:'HTTP/2.0 200 OK\r\nLink: <next>; rel="next"\r\n\r\n[]'}
  }))
  assert.equal(response.next,true)
  const missing=async()=>{throw Object.assign(Error(),{code:'ENOENT'})}
  const result=await publicIssues('team/sample','open',1,(url,opts)=>requestIssues(url,opts,missing,async()=>Response.json([])))
  assert.deepEqual(result.issues,[])
})
test('only fixed GitHub issue destinations are allowed',()=>{
  assert.equal(issueURL('example/repo','new'),'https://github.com/example/repo/issues/new')
  for(const name of ['https://example.com','a/b/c','../x','a/..','a/b?query','a/x#','acct/@x','x/%2F','a\\b']){
    assert.throws(()=>issueURL(name,1))
  }
  assert.throws(()=>issueURL('a/b','1/../../'))
})
test('read only public issues, skip pull requests and preserve provenance',async()=>{
  const result=await publicIssues('a/b','open',2,async(url,options)=>{
    assert.equal(url,'https://api.github.com/repos/a/b/issues?state=open&per_page=50&page=2&sort=updated')
    assert.equal(options.redirect,'error')
    assert.equal(options.credentials,'omit')
    assert.equal(options.method,undefined)
    return Response.json([{pull_request:{}},{id:14,number:3,html_url:issueURL('a/b',3),assignees:[],labels:[]}],{headers:{link:'<page>; rel="next"'}})
  })
  assert.deepEqual(result.issues.map(r=>r.id),[14])
  assert.ok(result.next)
  await assert.rejects(publicIssues('a/b','open',1,async()=>new Response('',{status:429})),/rate limited/)
})
