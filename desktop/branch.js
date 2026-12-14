'use strict'
const fs = require('node:fs/promises')
const path = require('node:path')

// OSC working-directory reports are untrusted. Read small Git metadata files only,
// without running a command in a directory supplied by terminal output.
const local = dir => typeof dir === 'string' && /^[a-z]:[\\/]/i.test(dir) && !dir.slice(2).includes(':')
async function line(file) {
  const handle = await fs.open(file, 'r')
  try {
    const buffer = Buffer.alloc(4096)
    const {bytesRead} = await handle.read(buffer)
    return buffer.toString('utf8',0,bytesRead).split(/\r?\n/)[0]
  } finally { await handle.close() }
}
async function branch(dir) {
  if (!local(dir)) return ''
  try {
    for (;;) {
      let git = path.join(dir,'.git')
      const info = await fs.stat(git).catch(() => null)
      if (info) {
        if (info.isFile()) {
          const pointer = await line(git)
          if (!pointer.startsWith('gitdir: ')) return ''
          git = path.resolve(dir,pointer.slice(8))
          if (!local(git)) return ''
        }
        const head = await line(path.join(git,'HEAD'))
        if (head.startsWith('ref: refs/heads/')) return head.slice(16)
        return /^[a-f0-9]{40,64}$/i.test(head) ? 'Detached · '+head.slice(0,8) : ''
      }
      const parent = path.dirname(dir)
      if (parent === dir) return ''
      dir = parent
    }
  } catch { return '' }
}
module.exports = {branch,local}
