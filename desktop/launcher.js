'use strict'
const fs = require('node:fs')
const path = require('node:path')
const {spawn} = require('node:child_process')
const root = path.resolve(__dirname, '..')
const help = `Kintsugi Workspace
  kintsugi                               Open the dashboard
  kintsugi tray                          Start in the background
  kintsugi open [folder] [--fullscreen]   Preview a workspace here or in another folder
  kintsugi agents [folder]                Preview a fullscreen workspace`

function launchArgs(argv, cwd) {
  if (!argv.length) return []
  const [command, ...args] = argv
  if (command === 'tray' && !args.length) return ['kin-login']
  if (command !== 'open' && command !== 'agents') throw Error(help)
  const folders = args.filter(arg => arg !== '--fullscreen')
  if (folders.length > 1 || folders[0]?.startsWith('--')) throw Error(help)
  const folder = path.resolve(cwd, folders[0] || '.')
  if (!fs.statSync(folder, {throwIfNoEntry:false})?.isDirectory()) throw Error(`Folder not found: ${folder}`)
  return ['open', folder, ...(command === 'agents' || args.includes('--fullscreen') ? ['--fullscreen'] : [])]
}

function launch(argv) {
  if (argv.length === 1 && ['-h','--help','help'].includes(argv[0])) return console.log(help)
  // Resolve relative paths before changing the working directory to the app.
  const args = launchArgs(argv, process.cwd())
  const env = {...process.env}
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(require('electron'), [root, ...args], {
    cwd: root, env, detached: true, stdio: 'ignore', windowsHide: true
  })
  child.on('error', fail)
  child.unref()
}

function fail(error) {
  console.error('Kintsugi:', error.message)
  process.exitCode = 1
}

if (require.main === module) {
  try { launch(process.argv.slice(2)) }
  catch (error) { fail(error) }
}
module.exports = {launchArgs,launch}
