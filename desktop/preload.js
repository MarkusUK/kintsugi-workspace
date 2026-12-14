const { contextBridge, ipcRenderer } = require('electron')
const call = channel => (...args) => ipcRenderer.invoke(channel, ...args)
const listen = channel => fn => { ipcRenderer.on(channel, (_event, data) => fn(data)) }
contextBridge.exposeInMainWorld('kin', {
  origin: call('issues:origin'), issues: call('issues:list'), issueWeb: call('issues:web'),
  openLink: call('link:open'),
  projectGithub: call('project:github'),
  background: call('background:change'), quit: call('app:quit'),
  initial: call('initial'), list: call('log:list'), change: call('log:change'),
  onRequest: listen('workspace:request'),
  respond: (key,result,error) => ipcRenderer.send('workspace:response',key,result,error),
  onConfirm: listen('confirm:open'),
  confirmResult: (key,accepted) => ipcRenderer.send('confirm:result',key,accepted),
  usage: call('usage'), branches: call('branches'),
  directory: (workspace, id, dir) => ipcRenderer.send('pty:directory', workspace, id, dir),
  resolveFolder: call('resolveFolder'), folder: call('folder'), copy: call('copy'), paste: call('paste'), fullscreen: call('fullscreen'),
  newSession: call('session:new'), endSession: call('session:stop'),
  start: call('start'), quickTerminal: call('terminal:start'), stop: call('stop'), powershell: call('powershell'),
  fullscreenChanged: listen('fullscreen:changed'),
  input: (workspace, id, data) => ipcRenderer.send('pty:input', workspace, id, data),
  ack: (workspace, id, bytes) => ipcRenderer.send('pty:ack', workspace, id, bytes),
  resize: (workspace, id, cols, rows) => ipcRenderer.send('pty:resize', workspace, id, cols, rows),
  changed: listen('log:changed'), usageChanged: listen('usage:changed'), output: listen('pty:data'), exit: listen('pty:exit'), open: listen('open')
})
