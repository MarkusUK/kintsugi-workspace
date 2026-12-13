'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path')
const os=require('node:os')
const fs=require('node:fs')
const {preferences}=require('../desktop/background')

test('tray preference survives a restart and login is explicitly enabled per app',t=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'kin background-'))
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}))
  const writes=[]
  const app={
    isPackaged:false,getPath:()=>home,getAppPath:()=>home,
    setLoginItemSettings:settings=>writes.push(settings),
    getLoginItemSettings:({path,args})=>{
      const latest=writes.at(-1)
      if(latest){
        assert.equal(latest.path,path)
        assert.deepEqual(latest.args,args)
      }
      return {openAtLogin:latest?.openAtLogin||false}
    }
  }
  const first=preferences(app,'electron.exe')
  assert.deepEqual(first.state(),{runInTray:true,startWithWindows:false})
  first.saveTray(false)
  const second=preferences(app,'electron.exe')
  assert.equal(second.state().runInTray,false)
  assert.equal(writes.length,0)
  second.setStartup(true)
  assert.deepEqual(writes[0],{
    name:'KintsugiWorkspace',openAtLogin:true,path:'electron.exe',args:[`"${home}"`,'--kin-login']
  })
  assert.equal(second.state().startWithWindows,true)
  second.setStartup(false)
  assert.equal(second.state().startWithWindows,false)
  assert.throws(()=>second.setStartup('true'))
  assert.throws(()=>second.saveTray(1))
  assert.equal(writes.length,2)
})
