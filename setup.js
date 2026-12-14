'use strict'
const {execFileSync} = require('node:child_process')
const path = require('node:path')
const os = require('node:os')
const fs = require('node:fs')

const dir = path.join(__dirname, 'log')
const migrate = process.argv.includes('--migrate')
const apply = process.argv.includes('--apply')
const paths = (process.env.PATH || '').split(path.delimiter)
if (process.env.APPDATA) paths.push(path.join(process.env.APPDATA,'npm'))
const found = paths.filter(Boolean)
  .flatMap(folder => ['klog.cmd','klog.ps1','klog.exe','klog'].map(name => path.join(folder.replace(/^"|"$/g,''),name)))
  .find(file => fs.existsSync(file))

function npm(...args) {
  if (!process.env.npm_execpath) throw Error('Run this command through npm run setup.')
  return execFileSync(process.execPath, [process.env.npm_execpath, ...args,
    '--offline','--ignore-scripts','--no-fund','--no-audit'], {encoding:'utf8', windowsHide:true}).trim()
}

function install() {
  const prefix = npm('prefix','--global')
  const location = path.join(prefix, 'node_modules', 'kintsugi-log')
  if (found) {
    const manifest = JSON.parse(fs.readFileSync(path.join(location,'package.json'),'utf8'))
    if (path.relative(prefix,path.dirname(found)) !== '' || manifest.name !== 'kintsugi-log' ||
        !manifest.bin?.klog || !fs.readFileSync(found,'utf8').replaceAll('\\','/').includes('node_modules/kintsugi-log/')) {
      throw Error('This klog is not the npm-installed Kintsugi Log. No changes made.')
    }
    console.log('Replacing global command package from', fs.realpathSync(location))
  }
  // Install a packed copy. npm's default folder junction would break if either
  // checkout moved or was switched to a branch without the Log sources.
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),'kin-tools-'))
  try {
    const [pkg] = JSON.parse(npm('pack',dir,'--pack-destination',temp,'--json'))
    if (pkg.name !== 'kintsugi-log') throw Error('Unexpected Log package.')
    npm('install','--global',path.join(temp,pkg.filename))
    if (fs.lstatSync(location).isSymbolicLink()) throw Error('The global installation is still linked.')
    const normalize = file => fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
    for (const file of ['bin/klog.js','mcp-server.js','server.js','entries.js','workspace.js','hooks/hook-bridge.js']) {
      if (normalize(path.join(dir,file)) !== normalize(path.join(location,file))) {
        throw Error('Failed to verify ' + file)
      }
    }
    console.log('Verified independent Log commands in', location)
    return path.join(location, 'mcp-server.js')
  } finally {
    fs.rmSync(temp,{recursive:true,force:true,maxRetries:4})
  }
}

if (migrate && apply) throw Error('Use --migrate for the commands or --apply for a new machine.')
if (migrate) {
  install()
  console.log('History, agent instructions and running services are unchanged. Restart existing MCP clients.')
} else {
  let mcpScript = ''
  if (found) {
    console.log('Keeping existing klog at',found)
    const location = path.join(path.dirname(found),'node_modules','kintsugi-log')
    if (fs.existsSync(path.join(location, 'mcp-server.js'))) mcpScript = path.join(location, 'mcp-server.js')
    if (fs.existsSync(location) && fs.lstatSync(location).isSymbolicLink()) {
      console.log('Linked to',fs.realpathSync(location))
      console.log('Use npm run setup -- --migrate before removing the linked checkout.')
    }
  } else {
    console.log('Install global klog, kintsugi-server and kintsugi-mcp from',dir)
    if (apply) mcpScript = install()
  }
  if (!apply) console.log('Preview only. Run npm run setup -- --apply to install and append missing instructions.')
  const configArgs = [...(apply?[]:['--preview']), ...(mcpScript?['--mcp-script', mcpScript]:[])]
  execFileSync(process.execPath,[path.join(dir,'configure-agents.js'),...configArgs],{stdio:'inherit'})
}
