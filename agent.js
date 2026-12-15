const fs = require('node:fs')
const path = require('node:path')
const { execFileSync, spawnSync } = require('node:child_process')
const { clip, safe } = require('./server')
const arg = flag => process.argv[process.argv.indexOf('--' + flag) + 1]
if (!['name','hub','repo'].every(k => process.argv.includes('--' + k) && arg(k)) || !process.env.PULSE_KEY)
  throw Error('Set PULSE_KEY and use --name NAME --hub URL --repo PATH')
const name = arg('name'), hub = arg('hub').replace(/\/+$/, '')
let cwd = path.resolve(arg('repo'))
const base = ['--no-optional-locks', '--literal-pathspecs', '-c', 'color.ui=false']
function git(...args) {
  return execFileSync('git', [...base, ...args], { cwd, encoding:'utf8', maxBuffer:16000000 })
}
cwd = git('rev-parse','--show-toplevel').trimEnd()
const logPath = ref => path.resolve(cwd, git('rev-parse','--git-path','logs/' + ref).trimEnd())
const head = logPath('HEAD'), origin = logPath('refs/remotes/origin')
const empty = git('hash-object','-t','tree','--stdin').trim()
const offsets = new Map()
const diff = ['diff','--no-renames','--no-ext-diff','--no-textconv','--no-color','--submodule=short']
function patch(args, file) {
  const result = spawnSync('git', [...base, ...diff, ...args, '--', file],
    { cwd, maxBuffer: 210000 })
  if (result.status && !result.stdout?.length) throw Error('Diff unavailable')
  return result.stdout?.toString() || ''
}
function snapshot() {
  const rows = git('status','--porcelain=v1','-b','-z','--no-renames','-uall').split('\0')
  const header = rows.shift().slice(3)
  const branch = header.split('...')[0].replace(/^No commits yet on /,'')
  const files = []
  for (const row of rows) {
    const file = row.slice(3), status = row.slice(0,2)
    if (!safe(file)) continue
    let content = ''
    if (status !== '??') {
      if (status[0] !== ' ') content += patch(['--cached'], file)
      if (status[1] !== ' ') content += patch([], file)
    }
    files.push({ path:file, status, diff:clip(content,200000) })
  }
  return { action:'status', branch, files, ahead:+(/ahead (\d+)/.exec(header)?.[1] || 0),
    behind:+(/behind (\d+)/.exec(header)?.[1] || 0) }
}
function changed(old, hash) {
  const range = [old,hash].map(h => /^0+$/.test(h) ? empty : h)
  const rows = git(...diff, '--name-status','-z', ...range).split('\0')
  const files = []
  for (let i=0; i+1<rows.length; i+=2) {
    const file = rows[i+1]
    if (safe(file)) files.push({ path:file, status:rows[i], diff:clip(patch(range,file),200000) })
  }
  return files
}
async function send(data) {
  // Keep the file list usable even for a very large checkout.
  let budget = 12000000
  for (const file of data.files || []) {
    budget -= Buffer.byteLength(JSON.stringify(file.diff))
    if (budget < 0 && file.diff) file.diff = 'Diff omitted: report size limit'
  }
  const res = await fetch(hub + '/git', { method:'POST', redirect:'error',
    headers:{ 'x-pulse-key':process.env.PULSE_KEY, 'Content-Type':'application/json' },
    body:JSON.stringify({name,...data}), signal:AbortSignal.timeout(5000) })
  if (res.status === 409) return false
  if (!res.ok) throw Error('Hub returned ' + res.status)
  return true
}
function logs() {
  const list = [head]
  if (fs.existsSync(origin)) {
    for (const item of fs.readdirSync(origin,{recursive:true,withFileTypes:true}))
      if (item.isFile() && !item.name.endsWith('.lock')) list.push(path.join(item.parentPath,item.name))
  }
  return list
}
for (const file of logs()) if (fs.existsSync(file)) offsets.set(file,fs.statSync(file).size)
async function scan(file, branch) {
  if (!fs.existsSync(file)) return
  const size = fs.statSync(file).size
  let pos = offsets.get(file) || 0
  if (size < pos) pos = 0
  if (size === pos) return
  const fd = fs.openSync(file,'r'), buf = Buffer.alloc(size-pos)
  try { fs.readSync(fd,buf,0,buf.length,pos) } finally { fs.closeSync(fd) }
  let start = 0
  for (let end; (end = buf.indexOf(10,start)) >= 0; start = end+1) {
    const line = buf.subarray(start,end).toString()
    const [old,hash] = line.split(' ')
    const message = line.slice(line.indexOf('\t')+1)
    const action = file === head ? /^(commit|pull|checkout|merge|rebase|reset)\b/.exec(message)?.[1]
      : message === 'update by push' ? 'push' : null
    if (action) {
      let files = []
      try { files = changed(old,hash) } catch { console.warn('Cannot compare revisions', hash) }
      await send({ action, message, hash, files,
        branch:file === head ? branch : path.relative(origin,file).split(path.sep).join('/') })
    }
    offsets.set(file,pos+end+1)
  }
}
let previous, lastSent = 0
async function tick() {
  try {
    const state = snapshot(), current = JSON.stringify(state)
    if (previous !== current || Date.now()-lastSent >= 12000) {
      if (previous !== current || !(await send({action:'heartbeat'}))) await send(state)
      previous = current
      lastSent = Date.now()
    }
    for (const file of logs()) await scan(file,state.branch)
  } catch (e) { console.warn('Retrying:', e.message) }
  setTimeout(tick,3000)
}
console.log('Watching',cwd,'as',name)
tick()
