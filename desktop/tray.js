'use strict'
// A tray launch must outlive the shell that started npm.
const {spawn} = require('node:child_process')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const child = spawn(require('electron'), [root, '--kin-login'], {
  cwd: root, detached: true, stdio: 'ignore', windowsHide: true
})
child.on('error', error => {
  console.error('Could not start Kintsugi:', error.message)
  process.exitCode = 1
})
child.unref()
