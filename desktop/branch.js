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
// Group same-name history written from subdirectories without collapsing a
// separate checkout, submodule or worktree. Never rewrite the history file.
async function groupProjects(data) {
  const key=dir=>path.resolve(dir).toLowerCase()
  const roots=new Map(data.repos.filter(r=>local(r.repoPath)).map(r=>[key(r.repoPath),r]))
  const aliases=new Map()
  await Promise.all([...roots].map(async ([dir,row])=>{
    if(row.discovered)return
    let candidate=path.dirname(dir)
    while(candidate!==path.dirname(candidate)){
      const parent=roots.get(candidate)
      if(parent&&parent.name.toLowerCase()===row.name.toLowerCase()){
        for(let p=dir;p!==candidate;p=path.dirname(p)){
          try{await fs.lstat(path.join(p,'.git'));return}
          catch(error){if(error.code!=='ENOENT')return}
        }
        if(await fs.lstat(path.join(candidate,'.git')).catch(()=>null))aliases.set(dir,parent.repoPath)
        return
      }
      candidate=path.dirname(candidate)
    }
  }))
  if(!aliases.size)return
  data.repos=data.repos.filter(r=>!local(r.repoPath)||!aliases.has(key(r.repoPath)))
  for(const entry of data.entries){
    if(!local(entry.repoPath))continue
    while(aliases.has(key(entry.repoPath)))entry.repoPath=aliases.get(key(entry.repoPath))
  }
}
module.exports = {branch,local,groupProjects}
