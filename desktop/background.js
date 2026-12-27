'use strict'
const fs = require('node:fs')
const path = require('node:path')

// The development executable is shared by Electron apps. Include this application's
// absolute directory and a distinct Run entry so toggling login affects only Kin.
// Electron quotes the checkout path itself. Windows login item queries report
// positional arguments, so use a positional marker instead of a --switch.
function loginTarget(app, executable) {
  return {
    path: executable,
    args: [...(app.isPackaged ? [] : [app.getAppPath()]), 'kin-login']
  }
}

function preferences(app, executable = process.execPath) {
  const file = path.join(app.getPath('userData'), 'background.json')
  let runInTray = true
  let keepAwakeWhileRunning = true
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    runInTray = parsed.runInTray === true
    if (typeof parsed.keepAwakeWhileRunning === 'boolean') {
      keepAwakeWhileRunning = parsed.keepAwakeWhileRunning
    }
  } catch (error) {
    // Keep the window accessible if the saved preference is unreadable.
    if (error.code !== 'ENOENT') runInTray = false
  }

  function persist() {
    const tmp = file + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify({ runInTray, keepAwakeWhileRunning }) + '\n', { flush: true })
    fs.renameSync(tmp, file)
  }

  function state() {
    const target = loginTarget(app, executable)
    // With a custom Run entry name, Electron can report openAtLogin=false
    // while the corresponding Windows launch item is present and enabled.
    const { launchItems } = app.getLoginItemSettings(target)
    const startWithWindows = launchItems.some(item =>
      item.scope === 'user' && item.name === 'KintsugiWorkspace' && item.enabled &&
      path.relative(item.path, target.path) === '' &&
      item.args.length === target.args.length &&
      item.args.every((arg, i) => arg === target.args[i]))
    return { runInTray, startWithWindows, keepAwakeWhileRunning }
  }

  function saveTray(value) {
    if (typeof value !== 'boolean') throw Error('Invalid tray preference.')
    runInTray = value
    persist()
  }

  function saveKeepAwake(value) {
    if (typeof value !== 'boolean') throw Error('Invalid keep-awake preference.')
    keepAwakeWhileRunning = value
    persist()
  }

  function setStartup(value) {
    if (typeof value !== 'boolean') throw Error('Invalid startup preference.')
    app.setLoginItemSettings({
      ...loginTarget(app, executable), name: 'KintsugiWorkspace', openAtLogin: value
    })
    if (state().startWithWindows !== value) {
      throw Error('Windows did not apply this change. Check Startup apps in Windows Settings.')
    }
  }

  return { state, saveTray, saveKeepAwake, setStartup }
}

// A gold disk with the same branching seam as the Kin sidebar.
function trayIcon(nativeImage, size = 32) {
  const rgba = Buffer.alloc(size * size * 4)
  const scale = size / 32
  const half = (size - 1) / 2
  const radius = size / 2 - 0.5
  const seamWidth = Math.max(1, scale)
  const seams = [[8,3,12,12],[12,12,22,10],[22,10,21,2],[22,10,31,13],
    [12,12,16,17],[16,17,9,23],[9,23,1,26],[16,17,22,31]]
    .map(([a,b,c,d]) => [a * scale, b * scale, c * scale, d * scale])
  for (let y=0; y<size; y++) for (let x=0; x<size; x++) {
    if (Math.hypot(x-half,y-half)>radius) continue
    const dark = seams.some(([a,b,c,d])=>{
      const u=c-a, v=d-b
      const t=Math.min(1,Math.max(0,((x-a)*u+(y-b)*v)/(u*u+v*v)))
      return Math.hypot(x-a-u*t,y-b-v*t)<seamWidth
    })
    rgba.writeUInt32LE(dark ? 0xff211c17 : 0xffe9c179, (y*size+x)*4)
  }
  return nativeImage.createFromBitmap(rgba,{width:size,height:size})
}

module.exports = {preferences, trayIcon}
