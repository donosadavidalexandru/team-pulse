const fs = require('node:fs')
const path = require('node:path')
const done = () => process.exit(0)
process.on('uncaughtException', done)
process.on('unhandledRejection', done)
setTimeout(done, 1800).unref()

async function run() {
  let config = {}
  try { config = JSON.parse(fs.readFileSync(path.join(__dirname,'pulse.json'),'utf8')) } catch {}
  const get = k => process.env[k] || config[k]
  const hub = get('PULSE_HUB'), name = get('PULSE_NAME'), key = get('PULSE_KEY')
  if (!hub || !name || !key) return
  let input = ''
  process.stdin.setEncoding('utf8')
  for await (const part of process.stdin) input += part
  const { hook_event_name:event, session_id:session, prompt, tool_name:tool,
    tool_input:args, tool_response:response, last_assistant_message:last } = JSON.parse(input)
  let from = name, to = 'Claude', text = prompt, action = 'Prompt'
  if (event === 'Stop' || event === 'SubagentStop') {
    const sub = event === 'SubagentStop'
    from = sub ? 'Subagents' : 'Claude'
    to = sub ? 'Claude' : name
    action = sub ? 'Subagent done' : 'Turn done'
    text = last || action
  } else if (['PreToolUse','PostToolUse'].includes(event)) {
    const build = tool === 'Bash' && /\bcodex\s+exec\b/.test(args?.command)
    const target = build || tool === 'mcp__astra__ask_astra' ? 'Astra'
      : tool?.startsWith('mcp__gemini-cli__') ? 'Gemini' : tool === 'Agent' ? 'Subagents' : null
    if (!target) return
    const pre = event === 'PreToolUse'
    from = pre ? 'Claude' : target
    to = pre ? target : 'Claude'
    action = (build ? 'Build ' : '') + (pre ? 'Request' : 'Response')
    text = pre ? (build ? args.command : args) : response
  } else if (event !== 'UserPromptSubmit') return
  if (typeof text !== 'string') text = JSON.stringify(text ?? action,null,2)
  await fetch(hub.replace(/\/+$/,'') + '/ai', { method:'POST', redirect:'error',
    headers:{ 'x-pulse-key':key, 'Content-Type':'application/json' },
    body:JSON.stringify({name,from,to,action,text,session}), signal:AbortSignal.timeout(1500) })
}
run().then(done,done)
