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
      const unrelated={name:'AnotherApp',path,args,scope:'user',enabled:true}
      const launchItems=[unrelated]
      if(latest?.openAtLogin)launchItems.push({...latest,scope:'user',enabled:true})
      return {openAtLogin:false,launchItems}
    }
  }
  const first=preferences(app,'electron.exe')
  assert.deepEqual(first.state(),{runInTray:true,startWithWindows:false,keepAwakeWhileRunning:true})
  first.saveTray(false)
  first.saveKeepAwake(false)
  const second=preferences(app,'electron.exe')
  assert.equal(second.state().runInTray,false)
  assert.equal(second.state().keepAwakeWhileRunning,false)
  assert.throws(()=>second.saveKeepAwake('yes'))
  assert.equal(writes.length,0)
  second.setStartup(true)
  assert.deepEqual(writes[0],{
    name:'KintsugiWorkspace',openAtLogin:true,path:'electron.exe',args:[home,'kin-login']
  })
  assert.equal(second.state().startWithWindows,true)
  second.setStartup(false)
  assert.equal(second.state().startWithWindows,false)
  assert.throws(()=>second.setStartup('true'))
  assert.throws(()=>second.saveTray(1))
  assert.equal(writes.length,2)
})

test('ignore disabled and incorrectly quoted Windows startup registrations',()=>{
  const target = {name:'KintsugiWorkspace',path:'electron.exe',args:['Kin workspace','kin-login'],scope:'user',enabled:true}
  const app={
    getPath:()=>os.tmpdir(),getAppPath:()=>target.args[0],
    getLoginItemSettings:()=>({openAtLogin:true,launchItems:[
      {...target,enabled:false},
      {...target,args:['"Kin workspace"','kin-login']},
      {...target,scope:'machine'},
      {...target,name:'OtherApp'}
    ]})
  }
  assert.equal(preferences(app,target.path).state().startWithWindows,false)
})
