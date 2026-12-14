'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const {branch,groupProjects}=require('../desktop/branch')
const {usage,latestLimit,parseAgyUsage,agyUsage,parseClaudeUsage,parseClaudeCachedUtilization,claudeUsage}=require('../desktop/usage')
const {shellOptions}=require('../desktop/providers')
const {notify}=require('../desktop/queue')
const {connectSession,call,tools}=require('../log/workspace')
const {execFileSync,execFile}=require('node:child_process')

function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'kin project '))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:5}))
  return dir
}
test('nested log folders group into their parent while distinct worktrees stay separate',{skip:process.platform!=='win32'},async t=>{
  const root=fixture(t),nested=path.join(root,'work','handoff'),other=path.join(root,'tree')
  const git=path.join(root,'.git'),metadata=path.join(git,'worktrees','tree')
  for(const p of [nested,metadata,other])fs.mkdirSync(p,{recursive:true})
  fs.writeFileSync(path.join(git,'HEAD'),'ref: refs/heads/feature/demo\n')
  fs.writeFileSync(path.join(other,'.git'),'gitdir: ../.git/worktrees/tree\n')
  fs.writeFileSync(path.join(metadata,'HEAD'),'ref: refs/heads/other\n')
  const repos=[root,nested,other].map(repoPath=>({name:'demo',repoPath}))
  const data={repos,entries:repos.map(r=>({...r}))}
  await groupProjects(data)
  assert.deepEqual(data.repos.map(r=>r.repoPath),[root,other])
  assert.deepEqual(data.entries.map(r=>r.repoPath),[root,root,other])
  assert.equal(await branch(nested),'feature/demo')
  assert.equal(await branch(other),'other')
  fs.writeFileSync(path.join(metadata,'HEAD'),'a'.repeat(40))
  assert.equal(await branch(other),'Detached · aaaaaaaa')
})
test('five hour and weekly readings include fresh Codex percentages for the chosen home',async t=>{
  const now=Date.now(),stamp=new Date(now).toISOString()
  const reset5h=(Math.floor(now/1000)+1000)*1000
  const reset7d=(Math.floor(now/1000)+86400*3)*1000
  function record(used,minutes=300,reset=minutes===300?reset5h:reset7d,secondary=null,at=stamp){
    const rate_limits={limit_id:'codex',primary:{used_percent:used,window_minutes:minutes,resets_at:reset/1000}}
    if(secondary)rate_limits.secondary=secondary
    return JSON.stringify({timestamp:at,type:'event_msg',payload:{type:'token_count',rate_limits}})
  }
  for(const value of [10,82,100]){
    const home=fixture(t),dir=path.join(home,'sessions',...stamp.slice(0,10).split('-'))
    fs.mkdirSync(dir,{recursive:true})
    fs.writeFileSync(path.join(dir,'rollout-test.jsonl'),[
      record(20),
      record(value,300,reset5h,{used_percent:36,window_minutes:10080,resets_at:reset7d/1000}),
      'invalid'
    ].join('\n'))
    assert.deepEqual(await usage(home,now),{
      fiveHour:{left:100-value,reset:reset5h,at:now},
      weekly:{left:64,reset:reset7d,at:now}
    })
  }
  // Weekly reading from 2 days ago survives even when the 5h window has expired.
  const older=now-2*86400000,olderStamp=new Date(older).toISOString()
  const homeOld=fixture(t),dirOld=path.join(homeOld,'sessions',...olderStamp.slice(0,10).split('-'))
  fs.mkdirSync(dirOld,{recursive:true})
  fs.writeFileSync(path.join(dirOld,'rollout-older.jsonl'),record(40,300,older+3600000,{used_percent:25,window_minutes:10080,resets_at:reset7d/1000},olderStamp))
  assert.deepEqual(await usage(homeOld,now),{
    fiveHour:null,
    weekly:{left:75,reset:reset7d,at:older}
  })
  // Resumed sessions live under their original creation date folder and must still be found past empty idle rollouts.
  const homeResumed=fixture(t)
  const resumedDir=path.join(homeResumed,'sessions','2025','01','10')
  const todayDir=path.join(homeResumed,'sessions',...stamp.slice(0,10).split('-'))
  fs.mkdirSync(resumedDir,{recursive:true})
  fs.mkdirSync(todayDir,{recursive:true})
  fs.writeFileSync(path.join(resumedDir,'rollout-resumed.jsonl'),record(15,300,reset5h,{used_percent:40,window_minutes:10080,resets_at:reset7d/1000}))
  for(let i=0;i<10;i++)fs.writeFileSync(path.join(todayDir,`rollout-idle-${i}.jsonl`),'{"type":"session_meta"}\n')
  assert.deepEqual(await usage(homeResumed,now),{
    fiveHour:{left:85,reset:reset5h,at:now},
    weekly:{left:60,reset:reset7d,at:now}
  })
  assert.equal(latestLimit(record(101),now),null)
  assert.equal(latestLimit(record(30,300,reset5h),reset5h),null)
})
test('Antigravity usage parser extracts 5h and weekly limits across model groups',async t=>{
  const now=Date.parse('2026-12-14T11:00:00Z')
  const sample=JSON.stringify({
    status:'SUCCESS',
    command:{name:'usage',data:{groups:[
      {name:'Gemini Models',buckets:[
        {window:'weekly',remaining_fraction:0.755,reset_time:'2026-12-20T08:48:40Z'},
        {window:'5h',remaining_fraction:0.767,reset_time:'2026-12-14T13:55:14Z'}
      ]},
      {name:'Claude and GPT models',buckets:[
        {window:'weekly',remaining_fraction:1},
        {window:'5h',remaining_fraction:1}
      ]}
    ]}}
  })
  const parsed=parseAgyUsage('noise line\n'+sample,now)
  assert.equal(parsed.provider,'Antigravity')
  assert.equal(parsed.group,'Gemini Models')
  assert.equal(parsed.fiveHour.left,76)
  assert.equal(parsed.weekly.left,75)
  assert.equal(parsed.groups.length,2)
  assert.equal(parsed.groups[1].fiveHour.left,100)
  assert.equal(parsed.groups[1].fiveHour.reset,null)
  const dir=fixture(t),bin=path.join(dir,'agy','bin')
  fs.mkdirSync(bin,{recursive:true})
  fs.writeFileSync(path.join(bin,'agy.exe'),'')
  const fetched=await agyUsage({LOCALAPPDATA:dir,Path:''},async (exe,args)=>{
    assert.equal(exe,path.join(bin,'agy.exe'))
    assert.deepEqual(args,['usage','--json'])
    return {stdout:sample}
  },now)
  assert.equal(fetched.fiveHour.left,76)
  assert.equal(fetched.weekly.left,75)
})
test('Claude statusLine receiver persists 5h and 7d rate limits for claudeUsage',async t=>{
  const dir=fixture(t)
  const file=path.join(dir,'claude-usage.json')
  const now=Date.now()
  const reset5h=Math.floor(now/1000)+3600
  const reset7d=Math.floor(now/1000)+86400*4
  execFileSync(process.execPath,[path.resolve('desktop/claude-usage.js')],{
    env:{...process.env,KIN_CLAUDE_USAGE_FILE:file},
    input:JSON.stringify({
      model:{display_name:'Claude'},
      rate_limits:{
        five_hour:{used_percentage:34.2,resets_at:reset5h},
        seven_day:{used_percentage:12.8,resets_at:reset7d}
      }
    }),
    encoding:'utf8'
  })
  const reading=await claudeUsage(file)
  assert.equal(reading.provider,'Claude')
  assert.equal(reading.fiveHour.left,65)
  assert.equal(reading.fiveHour.reset,reset5h*1000)
  assert.equal(reading.weekly.left,87)
  assert.equal(reading.weekly.reset,reset7d*1000)
  assert.equal(parseClaudeUsage(JSON.stringify({at:now,five_hour:{used_percentage:20,resets_at:Math.floor(now/1000)-10}}),now),null)
  // Partial update preserves existing non-expired weekly window and supports ISO reset timestamps.
  const reset5hNext=Math.floor(now/1000)+7200
  execFileSync(process.execPath,[path.resolve('desktop/claude-usage.js')],{
    env:{...process.env,KIN_CLAUDE_USAGE_FILE:file},
    input:JSON.stringify({
      rate_limits:{
        five_hour:{used_percentage:40,resets_at:new Date(reset5hNext*1000).toISOString()}
      }
    }),
    encoding:'utf8'
  })
  const merged=await claudeUsage(file)
  assert.equal(merged.fiveHour.left,60)
  assert.equal(merged.fiveHour.reset,reset5hNext*1000)
  assert.equal(merged.weekly.left,87)
  assert.equal(merged.weekly.reset,reset7d*1000)
  // Fallback and freshest-window merge with ~/.claude.json cachedUsageUtilization.
  const claudeCfg=path.join(dir,'claude.json')
  const cacheReset5h=new Date(now+5400*1000).toISOString()
  const cacheReset7d=new Date(now+5*86400*1000).toISOString()
  fs.writeFileSync(claudeCfg,JSON.stringify({
    cachedUsageUtilization:{
      fetchedAtMs:now+1000,
      utilization:{
        five_hour:{utilization:24,utilization_precise:23.4,resets_at:cacheReset5h},
        seven_day:{utilization:50,utilization_precise:49.2,resets_at:cacheReset7d}
      }
    }
  }))
  const parsedCache=parseClaudeCachedUtilization(fs.readFileSync(claudeCfg,'utf8'),now)
  assert.equal(parsedCache.fiveHour.left,76)
  assert.equal(parsedCache.weekly.left,50)
  const fallbackOnly=await claudeUsage(path.join(dir,'missing.json'),now,claudeCfg)
  assert.equal(fallbackOnly.provider,'Claude')
  assert.equal(fallbackOnly.fiveHour.left,76)
  assert.equal(fallbackOnly.weekly.left,50)
  const {args}=shellOptions({command:'claude'},{...process.env,KINTSUGI_DATA_DIR:dir})
  assert.match(args.at(-1),/--settings/)
  const cfg=JSON.parse(fs.readFileSync(path.join(dir,'claude-statusline.json'),'utf8'))
  assert.equal(cfg.statusLine.type,'command')
  assert.equal(cfg.statusLine.refreshInterval,10)
  assert.match(cfg.statusLine.command,/claude-usage\.js/)
})
test('Kin tools authenticate a particular session, reject spoofing and revoke on stop',async t=>{
  const received=[]
  const session=connectSession((name,args)=>{received.push({name,args});return 'delivered'})
  t.after(session.close)
  assert.deepEqual(tools.map(t=>t.name),['list_sessions','send_message','get_messages','get_project_memory','save_project_memory'])
  const input={to:2,message:'Review X'}
  assert.equal(await call(session.key,'send_message',input),'delivered')
  await assert.rejects(call(session.key,'send_message',{...input,from:1}),/Unknown field/)
  await assert.rejects(call(session.key,'get_project_memory',{path:'elsewhere'}),/Unknown field/)
  await assert.rejects(call(session.key,'save_project_memory',{title:'Test',body:' '}),/Invalid/)
  await assert.rejects(call(session.key,'get_messages',{waitSeconds:80}),/Invalid/)
  await assert.rejects(call(session.key.split('.')[0]+'.'+'0'.repeat(48),'list_sessions',{}),/disconnected/)
  session.close()
  await assert.rejects(call(session.key,'get_messages',{}),/disconnected/)
  assert.equal(received.length,1)
})
test('Antigravity Kin MCP supports --workspace-optional and KIN_MCP_EMBED fallback',async t=>{
  const home=fixture(t)
  const {env:embedEnv}=shellOptions({command:'agy'},{...process.env,USERPROFILE:home,HOME:home},'agy-session')
  assert.equal(embedEnv.KIN_SESSION,'agy-session')
  assert.equal(embedEnv.KIN_MCP_EMBED,'1')
  const agyMcp=path.join(home,'.gemini','config','mcp_config.json')
  fs.mkdirSync(path.dirname(agyMcp),{recursive:true})
  fs.writeFileSync(agyMcp,JSON.stringify({mcpServers:{kin:{command:'node',args:['mcp-server.js','--workspace-optional']}}}))
  const {env:dedicatedEnv}=shellOptions({command:'agy'},{...process.env,USERPROFILE:home,HOME:home},'agy-session')
  assert.equal(dedicatedEnv.KIN_SESSION,'agy-session')
  assert.equal(dedicatedEnv.KIN_MCP_EMBED,undefined)
  const rpc=async (args,env,messages)=>{
    const child=execFile(process.execPath,[path.resolve('log/mcp-server.js'),...args],{env,encoding:'utf8'})
    let stdout=''
    child.stdout.on('data',d=>{stdout+=d})
    child.stdin.end(messages.map(m=>JSON.stringify(m)).join('\n')+'\n')
    await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve)})
    return stdout.trim().split(/\r?\n/).filter(Boolean).map(l=>JSON.parse(l))
  }
  const baseEnv={...process.env}
  delete baseEnv.KIN_SESSION
  delete baseEnv.KIN_MCP_EMBED
  const idle=await rpc(['--workspace-optional'],baseEnv,[
    {jsonrpc:'2.0',id:1,method:'initialize',params:{}},
    {jsonrpc:'2.0',id:2,method:'tools/list',params:{}}
  ])
  assert.equal(idle[0].result.serverInfo.name,'kin')
  assert.deepEqual(idle[1].result.tools,[])
  const received=[]
  const session=connectSession((name,args)=>{received.push({name,args});return {self:1,sessions:[]}})
  t.after(session.close)
  const active=await rpc(['--workspace-optional'],{...baseEnv,KIN_SESSION:session.key},[
    {jsonrpc:'2.0',id:1,method:'tools/list',params:{}},
    {jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'list_sessions',arguments:{}}}
  ])
  assert.deepEqual(active[0].result.tools.map(t=>t.name),tools.map(t=>t.name))
  assert.equal(JSON.parse(active[1].result.content[0].text).self,1)
  const embedded=await rpc([],{...baseEnv,KIN_SESSION:session.key,KIN_MCP_EMBED:'1'},[
    {jsonrpc:'2.0',id:1,method:'tools/list',params:{}},
    {jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'list_sessions',arguments:{}}}
  ])
  assert.ok(embedded[0].result.tools.some(t=>t.name==='log_agent_work'))
  assert.ok(embedded[0].result.tools.some(t=>t.name==='get_messages'))
  assert.equal(JSON.parse(embedded[1].result.content[0].text).self,1)
  assert.equal(received.length,2)
})
test('Codex and Claude receive per-launch configuration without putting the credential in arguments',{skip:process.platform!=='win32'},t=>{
  const home=fixture(t)
  const parent={...process.env,KIN_SESSION:'old'}
  assert.equal(shellOptions({command:'PowerShell'},parent).env.KIN_SESSION,undefined)
  for(const command of ['codex','claude']){
    const {env,args}=shellOptions({command,codexHome:command==='codex'?home:undefined},parent,'test-session')
    assert.equal(env.KIN_SESSION,'test-session')
    assert.ok(!args.join(' ').includes('test-session'))
    const script='function '+command+' { & '+ "'"+process.execPath.replaceAll("'","''")+"'"+' -p '+ "'JSON.stringify(process.argv.slice(1))' -- @args }; "+args.at(-1)
    const params=JSON.parse(execFileSync('powershell.exe',['-NoProfile','-Command',script],{env,encoding:'utf8'}))
    if(command==='claude'){
      assert.equal(params[0],'--mcp-config')
      assert.equal(JSON.parse(params[1]).mcpServers.kin.args[1],'--workspace')
    }else{
      assert.ok(params.includes("mcp_servers.kin.env_vars=['KIN_SESSION']"))
      assert.ok(params.some(v=>v.includes("mcp-server.js','--workspace']")))
      assert.equal(env.CODEX_HOME,home)
    }
  }
})
test('only a user-selected thread UUID and a fixed prompt reach the Codex queue',async t=>{
  const home=fixture(t)
  const id='aaaa0000-0000-0000-0000-000000000000'
  fs.writeFileSync(path.join(home,'codex.exe'),'')
  let calls=0
  const exec=async (exe,args,options)=>{
    assert.equal(exe,path.join(home,'codex.exe'))
    assert.equal(options.env.CODEX_HOME,home)
    assert.deepEqual(args.slice(0,4),['queue','--thread',id,'--message'])
    assert.match(args[4],/get_messages/)
    assert.equal(args.length,5)
    calls++
  }
  await assert.rejects(notify(id+'; extra',home,{PATH:home},exec),/Invalid/)
  await notify(id,home,{PATH:home},exec)
  assert.equal(calls,1)
})
