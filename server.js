const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { networkInterfaces } = require('node:os')

function clip(value, limit) {
  const b = Buffer.from(String(value ?? ''))
  if (b.length <= limit) return b.toString()
  return b.subarray(0, limit - 24).toString() + '\n… [truncated]'
}
function safe(file) {
  return typeof file === 'string' && file.length > 0 &&
    !/(^|[\\/])(\.env[^\\/]*|pulse\.json|[^\\/]*\.(key|pem))([\\/]|$)|secret/i.test(file)
}
module.exports = { clip, safe }
if (require.main === module) start()

function start() {
  const key = process.env.PULSE_KEY
  if (!key?.trim()) throw Error('Set PULSE_KEY before starting Team Pulse')
  const history = path.join(__dirname, 'data', 'events.jsonl')
  fs.mkdirSync(path.dirname(history), { recursive: true })
  const events = [], people = Object.create(null), clients = new Set()
  // Read backwards in chunks so a long hackathon doesn't load the entire log.
  if (fs.existsSync(history)) {
    const fd = fs.openSync(history, 'r')
    let end = fs.fstatSync(fd).size, rest = Buffer.alloc(0)
    while (end && events.length < 500) {
      const buf = Buffer.alloc(Math.min(end, 65536))
      end -= buf.length
      fs.readSync(fd, buf, 0, buf.length, end)
      const block = Buffer.concat([buf, rest])
      let i = block.length
      while (i > 0 && events.length < 500) {
        const j = block.lastIndexOf(10, i - 1)
        if (j < 0 && end) break
        if (i > j + 1) {
          try { events.unshift(JSON.parse(block.subarray(j + 1, i))) } catch {}
        }
        i = j
      }
      rest = block.subarray(0, Math.max(i, 0))
    }
    fs.closeSync(fd)
  }
  // shortcut: the board is kept whole in memory and on disk, fine for a few hundred items over one event.
  const boardFile = path.join(__dirname, 'data', 'board.jsonl'), board = []
  if (fs.existsSync(boardFile))
    for (const row of fs.readFileSync(boardFile, 'utf8').split('\n')) try { board.push(JSON.parse(row)) } catch {}
  const state = () => ({ people, events, board })
  const packet = data => 'data: ' + JSON.stringify(data) + '\n\n'
  function broadcast(data) {
    const frame = packet(data)
    for (const client of clients) client.write(frame)
  }
  setInterval(() => {
    for (const client of clients) client.write(': ping\n\n')
  }, 15000).unref()

  function report(type, body) {
    const name = clip(body.name, 80).trim(), time = Date.now()
    if (!name) throw Error()
    if (type === 'board') {
      const kind = ['question', 'decision', 'answer'].find(k => k === body.kind), text = clip(body.text, 4000).trim()
      const re = kind === 'answer' ? Number(body.re) : undefined
      if (!kind || !text || (kind === 'answer' && !board.some(b => b.n === re && b.kind === 'question'))) throw Error()
      const item = { n: board.length + 1, kind, name, text, re, time }
      fs.appendFileSync(boardFile, JSON.stringify(item) + '\n')
      board.push(item)
      broadcast({ board: item })
      return 204
    }
    const event = { type, name, time, id: randomUUID() }
    if (type === 'ai') {
      const text = String(body.text ?? '')
      Object.assign(event, { from: clip(body.from, 80), to: clip(body.to, 80),
        action: clip(body.action, 80), session: clip(body.session, 128),
        text, preview: clip(text, 20000) })
    } else {
      if (body.action === 'heartbeat') {
        if (!people[name]) return 409
        people[name].time = time
        broadcast({ name, time })
        return 204
      }
      const files = (body.files || []).filter(f => safe(f.path)).map(f => ({
        path: f.path, status: clip(f.status, 2),
        diff: f.status?.includes('?') ? '' : clip(f.diff, 200000)
      }))
      const branch = clip(body.branch, 256)
      if (body.action === 'status') {
        const person = people[name] = { name, time, branch, files,
          ahead: Number(body.ahead) || 0, behind: Number(body.behind) || 0 }
        broadcast({ person })
        return 204
      }
      Object.assign(event, { action: clip(body.action, 80), branch, files,
        message: clip(body.message, 4096), hash: clip(body.hash, 64) })
    }
    fs.appendFileSync(history, JSON.stringify(event) + '\n')
    events.push(event)
    if (events.length > 500) events.shift()
    broadcast({ event })
    return 204
  }

  const server = http.createServer(async (req, res) => {
    function finish(code, body = '', mime = 'text/plain') {
      res.writeHead(code, { 'Content-Type': mime + '; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(body)
    }
    const url = req.url.split('?')[0]
    if (req.method === 'POST') {
      if (req.headers['x-pulse-key'] !== key) return finish(403)
      if (!['/git', '/ai', '/board'].includes(url)) return finish(404)
      try {
        const chunks = []
        let size = 0
        for await (const chunk of req) {
          if ((size += chunk.length) > 16000000) return finish(413)
          chunks.push(chunk)
        }
        return finish(report(url.slice(1), JSON.parse(Buffer.concat(chunks).toString())))
      } catch (e) { return finish(e.code ? 500 : 400) }
    }
    if (req.method !== 'GET') return finish(405)
    // Reads need the key too: eduroam is not a private network. ?k= sets a cookie so the page's own requests pass.
    const cookie = 'pulse=' + encodeURIComponent(key)
    if (new URL(req.url, 'http://x').searchParams.get('k') === key)
      res.setHeader('Set-Cookie', cookie + '; HttpOnly; SameSite=Strict; Path=/')
    else if (req.headers['x-pulse-key'] !== key && !(req.headers.cookie || '').split('; ').includes(cookie))
      return finish(403, 'Open this page with ?k=<team key> at the end of the link')
    if (url === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache',
        'X-Accel-Buffering': 'no' })
      clients.add(res)
      res.on('close', () => clients.delete(res))
      return res.write(packet(state()))
    }
    if (url === '/state') return finish(200, JSON.stringify(state()), 'application/json')
    if (url === '/board') return finish(200, JSON.stringify(board), 'application/json')
    if (url === '/' || url === '/index.html')
      return finish(200, fs.readFileSync(path.join(__dirname, 'public', 'index.html')), 'text/html')
    finish(404)
  })
  server.listen(Number(process.env.PORT ?? 4321), '0.0.0.0', () => {
    const port = server.address().port
    console.log('Team Pulse http://localhost:' + port)
    for (const addr of Object.values(networkInterfaces()).flat())
      if (addr.family === 'IPv4' && !addr.internal) console.log('http://' + addr.address + ':' + port)
  })
}
