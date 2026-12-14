'use strict'
// Run with npm run install:launcher. No PowerShell profile or PATH edits.
const {app, nativeImage, shell} = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const {trayIcon} = require('./background')
const root = path.resolve(__dirname, '..')
const marker = '@rem Kintsugi Workspace launcher'
const description = 'Open Kintsugi Workspace'

// A Windows ICO directory containing the same 32px PNG as the tray.
function iconFile() {
  const png = trayIcon(nativeImage).toPNG()
  const header = Buffer.alloc(22)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(1, 4)
  header[6] = header[7] = 32
  header.writeUInt16LE(1, 10)
  header.writeUInt16LE(32, 12)
  header.writeUInt32LE(png.length, 14)
  header.writeUInt32LE(header.length, 18)
  return Buffer.concat([header, png])
}

function install() {
  if (process.platform !== 'win32') throw Error('This launcher requires Windows.')
  const {npm_config_global_prefix:bin, npm_node_execpath:node} = process.env
  if (!bin || !node || !path.isAbsolute(bin) || !path.isAbsolute(node)) {
    throw Error('Run npm run install:launcher from the Workspace checkout.')
  }
  const programs = path.join(app.getPath('appData'), 'Microsoft/Windows/Start Menu/Programs')
  const shortcuts = [path.join(programs, 'Kintsugi.lnk')]
  if (process.argv.includes('--desktop')) shortcuts.push(path.join(app.getPath('desktop'), 'Kintsugi.lnk'))
  const file = path.join(bin, 'kintsugi.cmd')
  const launcher = path.join(__dirname, 'launcher.js')
  const icon = path.join(root, '.local', 'kintsugi.ico')
  for (const ext of ['.exe','.com','.bat','.ps1','.cmd','']) {
    const candidate = path.join(bin, 'kintsugi' + ext)
    if (!fs.existsSync(candidate)) continue
    if (candidate !== file || !fs.readFileSync(file, 'utf8').startsWith(marker + '\r\n')) {
      throw Error('Existing command left unchanged: ' + candidate)
    }
  }
  for (const link of shortcuts) {
    if (fs.existsSync(link) && shell.readShortcutLink(link).description !== description) {
      throw Error('Existing shortcut left unchanged: ' + link)
    }
  }
  const quote = value => '"' + value.replaceAll('%','%%') + '"'
  const command = `${marker}\r\n@setlocal DisableDelayedExpansion\r\n@${quote(node)} ${quote(launcher)} %*\r\n`
  fs.mkdirSync(bin, {recursive:true})
  fs.mkdirSync(path.dirname(icon), {recursive:true})
  fs.writeFileSync(icon, iconFile())
  fs.writeFileSync(file, command)
  console.log('Command:', file)
  for (const link of shortcuts) {
    fs.mkdirSync(path.dirname(link), {recursive:true})
    const options = {target:process.execPath, args:`"${root}"`, cwd:root, icon, iconIndex:0, description}
    if (!shell.writeShortcutLink(link, 'create', options)) throw Error('Cannot create ' + link)
    const saved = shell.readShortcutLink(link)
    if (saved.target !== options.target || saved.args !== options.args) throw Error('Check shortcut: ' + link)
    console.log('Shortcut:', link)
  }
}
app.whenReady().then(() => {
  try { install(); app.quit() }
  catch (error) { console.error(error.message); app.exit(1) }
})
