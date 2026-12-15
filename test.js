const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawn, execFileSync } = require('node:child_process')
const { once } = require('node:events')
const { randomUUID } = require('node:crypto')
const { setTimeout: wait } = require('node:timers/promises')
const dir = fs.mkdtempSync(path.join(__dirname,'pulse-test-'))
const key = randomUUID()
const env = { ...process.env, PORT:'0', PULSE_KEY:key, PULSE_NAME:'David' }
let server, agent, url
async function start() {
  const log = path.join(dir,'startup.txt')
  const fd = fs.openSync(log,'w')
  server = spawn(process.execPath,['server.js'],{cwd:dir,env,stdio:['ignore',fd,'inherit']})
  fs.closeSync(fd)
  let line
  while (!(line=fs.readFileSync(log,'utf8'))) await wait(20)

  url = env.PULSE_HUB = 'http://127.0.0.1:' + /localhost:(\d+)/.exec(line)[1]
}
async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode) return
  const exit = once(child,'exit')
  child.kill()
  await exit
}
const state = () => fetch(url+'/state?k='+key).then(r=>r.json())
async function until(check) {
  for (let i=0;i<100;i++) {
    const data = await state()
    if (check(data)) return data
    await wait(100)
  }
  throw Error('Timed out waiting for report')
}
async function test() {
  fs.copyFileSync('server.js',path.join(dir,'server.js'))
  await start()
  const post = (route,data,auth=true) => fetch(url+route,{method:'POST',
    headers:auth ? {'x-pulse-key':key} : {},body:JSON.stringify({name:'David',...data})})
  assert.equal((await post('/git',{},false)).status,403)
  assert.equal((await post('/ai',{},false)).status,403)
  assert.equal((await fetch(url+'/state')).status,403)
  const stream = (await fetch(url+'/events?k='+key)).body.getReader()
  await stream.read()
  assert.equal((await post('/git',{action:'commit', message:'Hello'})).status,204)
  assert.match(new TextDecoder().decode((await stream.read()).value),/Hello/)
  await stream.cancel()
  assert.equal((await post('/ai',{from:'David',to:'Claude',text:'Hi'})).status,204)
  assert.deepEqual((await state()).events.map(e=>e.type),['git','ai'])
  await stop(server)
  await start()
  assert.equal((await state()).events[1].text,'Hi')
  function hook(payload) {
    const input = path.join(dir,'input.json'), output = path.join(dir,'output.txt')
    fs.writeFileSync(input,JSON.stringify(payload))
    const i = fs.openSync(input,'r'), o = fs.openSync(output,'w')
    execFileSync(process.execPath,['ai-hook.js'],{env,stdio:[i,o,o]})
    fs.closeSync(i)
    fs.closeSync(o)
    const out = fs.readFileSync(output)
    assert.equal(out.length,0)
  }
  hook({hook_event_name:'PreToolUse',tool_name:'Bash',tool_input:{command:'codex exec test'}})
  assert.equal((await state()).events.at(-1).to,'Astra')
  hook({hook_event_name:'PreToolUse',tool_name:'Read'})
  assert.equal((await state()).events.length,3)
  for (const [event,tool,from,to] of [
    ['UserPromptSubmit',null,'David','Claude'],
    ['PreToolUse','mcp__astra__ask_astra','Claude','Astra'],
    ['PostToolUse','mcp__gemini-cli__ask-gemini','Gemini','Claude'],
    ['PreToolUse','Agent','Claude','Subagents'],
    ['SubagentStop',null,'Subagents','Claude'],
    ['Stop',null,'Claude','David']
  ]) {
    hook({hook_event_name:event,tool_name:tool,prompt:'Hi',tool_response:'Done'})
    const last = (await state()).events.at(-1)
    assert.deepEqual([last.from,last.to],[from,to])
  }
  await post('/ai',{from:'David',to:'Claude',text:'é'.repeat(25000)})
  const big = (await state()).events.at(-1)
  assert.ok(Buffer.byteLength(big.preview)<=20000)
  assert.equal(big.text.length,25000)
  const repo = path.join(dir,'repo')
  // Windows sandboxes can deny anonymous pipes. Use file descriptors for Git in that case.
  const adapter = path.join(dir,'stdio.cjs')
  fs.writeFileSync(adapter,`
    const cp = require('node:child_process'), fs = require('node:fs')
    const spawn = cp.spawnSync
    if (spawn('git',['--version']).error?.code === 'EPERM') {
      cp.spawnSync = (cmd,args,opts) => {
        const file = __dirname + '/git-output-' + process.pid
        const fd = fs.openSync(file,'w')
        const r = spawn(cmd,args,{...opts,stdio:['ignore',fd,'inherit']})
        fs.closeSync(fd)
        r.stdout = fs.readFileSync(file,opts.encoding)
        return r
      }
      cp.execFileSync = (...args) => {
        const r = cp.spawnSync(...args)
        if (r.status !== 0) throw r.error || Error('Git failed')
        return r.stdout
      }
    }
  `)
  require(adapter)
  fs.mkdirSync(repo)
  const git = (...args) => require('node:child_process').execFileSync('git',args,{cwd:repo,encoding:'utf8'}).trim()
  git('init','-q')
  const write = (file,data) => fs.writeFileSync(path.join(repo,file),data)
  for (const file of ['.env.local','x.pem','abc.key','Secret.txt']) write(file,'PRIVATE')
  write('demo.txt','first\n')
  git('add','.')
  const tree = git('write-tree')
  write('demo.txt','second\n')
  write('new.txt','PRIVATE')
  agent = spawn(process.execPath,['--require',adapter,'agent.js','--name','Andrei','--repo',repo,'--hub',url],{env,stdio:'inherit'})
  const initial = await until(s=>s.people.Andrei)
  assert.equal(initial.people.Andrei.files.length,2)
  assert.match(JSON.stringify(initial),/\+second/)
  assert.doesNotMatch(JSON.stringify(initial),/PRIVATE/)
  fs.mkdirSync(path.join(repo,'.git/logs/refs/remotes/origin'),{recursive:true})
  const entry = '0'.repeat(tree.length)+' '+tree+' Test <test@example.org> 1000000000 +0000\t'
  write('.git/logs/HEAD',entry+'commit: demo\n')
  write('.git/logs/refs/remotes/origin/main',entry+'update by push\n')
  write('demo.txt','third\n')
  const final = await until(s=>s.events.some(e=>e.action==='push'))
  assert.match(JSON.stringify(final),/\+third/)
  assert.doesNotMatch(JSON.stringify(final),/PRIVATE/)
  assert.equal(final.events.at(-1).files[0].path,'demo.txt')
  // Team board: post, answer, deliver once per session through the hook, survive a restart.
  const boardEnv = who => ({ ...env, PULSE_NAME:who })
  const run = (who,args,input='') => execFileSync(process.execPath,['board.js',...args],{env:boardEnv(who),input,encoding:'utf8'})
  assert.equal((await post('/board',{kind:'question',text:'x'},false)).status,403)
  assert.equal((await post('/board',{kind:'answer',text:'x',re:9})).status,400)
  assert.match(run('Nick',['ask','Which','sample?']),/#1 question from Nick: Which sample\?/)
  // One session belongs to one person, so each name gets its own session id.
  const session = () => JSON.stringify({hook_event_name:'UserPromptSubmit',session_id:'test-'+randomUUID()})
  const prompt = session()
  assert.equal(run('Nick',[],session()),'')
  assert.match(run('David',[],prompt),/#1 question from Nick: Which sample\?[\s\S]*answer <number>/)
  assert.equal(run('David',[],prompt),'')
  assert.match(run('David',['answer','1','Gold']),/#2 answer to #1 from David: Gold/)
  assert.match(run('Nick',[],session()),/#2 answer to #1 from David: Gold/)
  await stop(server)
  await start()
  assert.deepEqual((await state()).events,final.events)
  assert.equal((await state()).board.length,2)
  await stop(agent)
  await stop(server)
  const rows = Array.from({length:510},(_,i)=>JSON.stringify({i,message:'x'.repeat(250)}))
  fs.appendFileSync(path.join(dir,'data/events.jsonl'),rows.join('\n')+'\n')
  await start()
  const restored = (await state()).events
  assert.equal(restored.length,500)
  assert.equal(restored[0].i,10)
  assert.equal(restored.at(-1).i,509)
  console.log('Team Pulse tests passed')
}
const timer = setTimeout(()=>{ server?.kill(); agent?.kill(); process.exit(1) },25000)
test().catch(e=>{ console.error(e); process.exitCode=1 }).finally(async()=>{
  await stop(agent)
  await stop(server)
  fs.rmSync(dir,{recursive:true,force:true,maxRetries:3})
  clearTimeout(timer)
})

