'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {execFile} = require('node:child_process')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const fs = require('node:fs')
const {setTimeout:pause} = require('node:timers/promises')
const {createEntry} = require('../log/entries')

async function fixture(t, handler) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kin-log-'))
  const server=http.createServer(handler)
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const port=String(server.address().port)
  if(!handler)await new Promise(resolve=>server.close(resolve))
  const env={...process.env,KINTSUGI_DATA_DIR:dir,KINTSUGI_PORT:port}
  delete env.KIN_SESSION
  t.after(()=>{
    server.close()
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:5})
  })
  function run(file,args,input=''){
    return new Promise((resolve,reject)=>{
      const child=execFile(process.execPath,[path.resolve(file),...args],{env,cwd:dir,timeout:15000},(error,out)=>error?reject(error):resolve(out.trim()))
      child.stdin.end(input)
    })
  }
  const entries=path.join(dir,'entries.jsonl')
  const rpc=async calls=>{
    const lines=calls.map(([name,args],id)=>JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',params:{name,arguments:args}}))
    return (await run('log/mcp-server.js',[],lines.join('\n')+'\n')).split('\n').map(s=>JSON.parse(s)).sort((a,b)=>a.id-b.id)
  }
  return {env,dir,entries,run,rpc,server}
}

test('offline CLI and MCP persist the same canonical fields as the server',async t=>{
  const {entries,run,rpc}=await fixture(t)
  const payload={agent:'Claude Code',title:'x'.repeat(230),summary:' Summary ',repo:'sample',filesChanged:[' src/a ']}
  const cli={...payload,id:'bad',timestamp:'bad',repo:5}
  await run('log/bin/klog.js',['--json','--no-git'],JSON.stringify(cli))
  assert.ok((await rpc([['log_agent_work',payload]]))[0].result)
  const rows=fs.readFileSync(entries,'utf8').trim().split('\n').map(s=>JSON.parse(s))
  assert.equal(rows.length,2)
  assert.equal(rows[0].repo,'5')
  assert.notEqual(rows[0].id,'bad')
  assert.ok(Date.parse(rows[0].timestamp))
  for(const row of rows)for(const key of ['agent','title','summary','filesChanged','status']){
    assert.deepEqual(row[key],createEntry(payload)[key])
  }
})
test('invalid tool calls and failed writes leave the MCP server responsive',async t=>{
  const {rpc,entries}=await fixture(t)
  fs.mkdirSync(entries)
  const replies=await rpc([['get_recent_work',{repo:2}],['get_recent_work',{limit:26}],['log_agent_work',{title:'x'}],
    ['log_agent_work',{agent:'test',title:'x',summary:'test'}],['unknown',{}]])
  assert.deepEqual(replies.map(r=>r.error.code),[-32602,-32602,-32602,-32603,-32601])
})
test('HTTP errors and timeouts never retry as offline appends',async t=>{
  let posts=0
  const {entries,run,rpc}=await fixture(t,(req,res)=>{
    req.resume()
    if(++posts===1)res.writeHead(400).end('refused')
    else setTimeout(()=>res.end('{"ok":true}'),3000).unref()
  })
  await assert.rejects(run('log/bin/klog.js',['--title','test','--no-git']),/HTTP 400/)
  assert.match((await rpc([['log_agent_work',{agent:'test',title:'x',summary:'test'}]]))[0].error.message,/timed out/)
  assert.equal(posts,2)
  assert.equal(fs.existsSync(entries),false)
})
test('native hook emits only JSON and skips short turns',async t=>{
  const received=[]
  const {run}=await fixture(t,(req,res)=>{
    let data=''
    req.on('data',chunk=>data+=chunk)
    req.on('end',()=>{received.push(JSON.parse(data));res.end('{}')})
  })
  for(const summary of ['Hi','Test work '.repeat(10)])
    assert.equal(await run('log/hooks/hook-bridge.js',['--source','claude'],JSON.stringify({summary})),'{}')
  assert.equal(received.length,1)
  assert.equal(received[0].source,'claude-hook')
})
test('LogClient starts, reports validation errors, guards history and stops its child',async t=>{
  const {env,entries,dir}=await fixture(t)
  fs.writeFileSync(path.join(dir,'settings.json'),JSON.stringify({autoScan:false,scanDirs:[]}))
  const port=process.env.KINTSUGI_PORT, data=process.env.KINTSUGI_DATA_DIR
  process.env.KINTSUGI_PORT=env.KINTSUGI_PORT
  process.env.KINTSUGI_DATA_DIR=dir
  t.after(()=>{
    if(port)process.env.KINTSUGI_PORT=port
    else delete process.env.KINTSUGI_PORT
    if(data)process.env.KINTSUGI_DATA_DIR=data
    else delete process.env.KINTSUGI_DATA_DIR
  })
  const {LogClient}=require('../desktop/log-client')
  let notifications=0
  const client=new LogClient(()=>notifications++)
  try{
    const snap1=await client.snapshot()
    assert.ok(snap1.managed)
    assert.ok(snap1.etag)
    const etagRes=await fetch(`http://127.0.0.1:${env.KINTSUGI_PORT}/api/entries`,{headers:{'If-None-Match':snap1.etag}})
    assert.equal(etagRes.status,304)
    const entry={id:'forged',title:'test',summary:'summary',repo:'sample'}
    const a=(await client.change('add',entry)).entry
    const b=(await client.change('add',entry)).entry
    assert.notEqual(a.id,b.id)
    await client.change('update',{id:a.id,pinned:true})
    const snap2=await client.snapshot()
    assert.notEqual(snap2.etag,snap1.etag)
    assert.ok(snap2.entries.find(x=>x.id===a.id).pinned)
    for(let i=0;!notifications&&i<30;i++)await pause(50)
    assert.ok(notifications)
    fs.writeFileSync(entries+'.lock','busy')
    await assert.rejects(client.change('delete',{id:a.id}),/busy/)
    // Stale locks (older than 10s or from an exited PID) recover automatically.
    const old=new Date(Date.now()-15000)
    fs.utimesSync(entries+'.lock',old,old)
    await client.change('delete',{id:b.id})
    assert.equal(fs.existsSync(entries+'.lock'),false)
    fs.appendFileSync(entries,JSON.stringify(a)+'\n')
    const before=fs.readFileSync(entries,'utf8')
    await assert.rejects(client.change('delete',{id:a.id}),/Repair malformed history/)
    assert.equal(fs.readFileSync(entries,'utf8'),before)
  }finally{
    const child=client.child
    client.close()
    if(child&&child.exitCode===null)await new Promise(resolve=>child.once('exit',resolve))
  }
  assert.ok(!fs.existsSync(path.join(dir,'server.pid')))
})
test('klog preserves Windows paths in --summary and recovers dead-PID history locks',async t=>{
  const {entries,run}=await fixture(t)
  const deadPid=await new Promise((resolve,reject)=>{
    const child=execFile(process.execPath,['-e','process.exit(0)'],err=>err?reject(err):resolve(child.pid))
  })
  fs.writeFileSync(entries+'.lock',String(deadPid))
  await run('log/bin/klog.js',['--agent','codex','--title','Win path','--summary','Line 1\\nUpdated C:\\new\\notes.txt','--no-git'])
  const rows=fs.readFileSync(entries,'utf8').trim().split('\n').map(s=>JSON.parse(s))
  assert.equal(rows.length,1)
  assert.equal(rows[0].summary,'Line 1\nUpdated C:\\new\\notes.txt')
  assert.equal(fs.existsSync(entries+'.lock'),false)
})
