'use strict'
const {spawnSync} = require('node:child_process')
const path = require('node:path')
const dir = path.join(__dirname,'log')
const apply = process.argv.includes('--apply')
const fs = require('node:fs')
const paths = (process.env.PATH||'').split(path.delimiter)
if(process.env.APPDATA)paths.push(path.join(process.env.APPDATA,'npm'))
const found = paths.filter(Boolean).flatMap(dir=>['klog.cmd','klog.ps1','klog.exe','klog'].map(name=>path.join(dir.replace(/^"|"$/g,''),name))).find(file=>fs.existsSync(file))
if(found) console.log('Keeping existing klog at',found)
else {
  console.log('Install global klog, kintsugi-server and kintsugi-mcp from',dir)
  if(apply){
    if(!process.env.npm_execpath)throw Error('Run npm run setup -- --apply')
    const installed=spawnSync(process.execPath,[process.env.npm_execpath,'install','--global',dir],{stdio:'inherit'})
    if(installed.status!==0)process.exit(1)
  }
}
if(!apply) console.log('Preview only. Run npm run setup -- --apply to install and append missing instructions.')
const config=spawnSync(process.execPath,[path.join(dir,'configure-agents.js'),...(apply?[]:['--preview'])],{stdio:'inherit'})
process.exitCode=config.status??1
