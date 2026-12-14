'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {launchArgs} = require('../desktop/launcher')

test('dashboard and tray launches do not start a workspace', () => {
  assert.deepEqual(launchArgs([], process.cwd()), [])
  assert.deepEqual(launchArgs(['tray'], process.cwd()), ['kin-login'])
  assert.throws(() => launchArgs(['tray','open'], process.cwd()))
})

test('workspace launch uses the calling directory and supports named folders', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'Kin project '))
  t.after(() => fs.rmSync(dir, {recursive:true,force:true}))
  const project = path.join(dir, 'another repo')
  fs.mkdirSync(project)
  assert.deepEqual(launchArgs(['open'], dir), ['open', dir])
  assert.deepEqual(launchArgs(['agents'], dir), ['open', dir, '--fullscreen'])
  assert.deepEqual(launchArgs(['open','another repo','--fullscreen'], dir), ['open', project, '--fullscreen'])
  assert.deepEqual(launchArgs(['open', project], process.cwd()), ['open', project])
  assert.throws(() => launchArgs(['open','missing'],dir), /Folder not found/)
  assert.throws(() => launchArgs(['open','--bad-flag'],dir))
  assert.throws(() => launchArgs(['open','one','two'],dir))
})
