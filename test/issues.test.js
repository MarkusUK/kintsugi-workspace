'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {publicIssues,issueURL}=require('../desktop/github')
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
