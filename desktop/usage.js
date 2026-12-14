'use strict'
const fs = require('node:fs/promises')
const path = require('node:path')

// Codex persists limit snapshots alongside turns. Only inspect bounded tails
// locally. Never send a file path, prompt, command or transcript to the UI.
function latestLimit(text,now){
  for(const line of text.split('\n').reverse()){
    if(!line.includes('"token_count"')||!line.includes('"rate_limits"'))continue
    try {
      const {type,payload,timestamp}=JSON.parse(line)
      const limits=payload?.rate_limits
      if(type!=='event_msg'||payload.type!=='token_count'||limits?.limit_id!=='codex')continue
      const window=[limits.primary,limits.secondary].find(w=>w?.window_minutes===300)
      if(!window)continue
      const used=window.used_percent,reset=window.resets_at*1000,at=Date.parse(timestamp)
      if(!Number.isFinite(used)||used<0||used>100||!Number.isFinite(at)||at>now||
          !Number.isFinite(reset)||reset<=now||reset-at>305*60000)continue
      return {left:Math.floor(100-used),reset,at}
    }catch{}
  }
  return null
}
async function usage(home,now=Date.now()){
  const dates=new Set()
  for(const time of [now,now-5*3600000]){
    const d=new Date(time)
    dates.add(d.toISOString().slice(0,10).replaceAll('-','/'))
    dates.add([d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('/'))
  }
  const files=[]
  for(const date of dates){
    const dir=path.join(home,'sessions',date)
    for(const file of await fs.readdir(dir,{withFileTypes:true}).catch(()=>[])){
      if(!file.isFile()||!/^rollout-.*\.jsonl$/.test(file.name))continue
      const name=path.join(dir,file.name)
      const stat=await fs.stat(name).catch(()=>null)
      if(stat&&stat.mtimeMs>=now-5*3600000)files.push({name,stat})
    }
  }
  let latest=null
  for(const {name,stat} of files.sort((a,b)=>b.stat.mtimeMs-a.stat.mtimeMs).slice(0,5)){
    if(latest&&stat.mtimeMs<latest.at)break
    const fd=await fs.open(name,'r').catch(()=>null)
    if(!fd)continue
    try{
      const buf=Buffer.alloc(Math.min(stat.size,512*1024))
      const {bytesRead}=await fd.read(buf,0,buf.length,stat.size-buf.length)
      const result=latestLimit(buf.toString('utf8',0,bytesRead),now)
      if(result&&(!latest||result.at>latest.at))latest=result
    }finally{await fd.close()}
  }
  return latest
}
module.exports={latestLimit,usage}
