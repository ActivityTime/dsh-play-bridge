// 宿主侧离线测试（不连 DSHT，用假 ctx 捕获 handler）
// 运行：node test/bridge.test.mjs   或   npm test
import { pathToFileURL } from 'node:url'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const pluginPath = join(here, '..', 'lib', 'index.js')
const mod = await import(pathToFileURL(pluginPath).href)

const handlers = new Map()
const fakeCtx = { tavern: { handle: (name, fn) => handlers.set(name, fn) } }
mod.apply(fakeCtx)

const call = async (method, args = {}) => {
  const fn = handlers.get('dsh-play-bridge/' + method)
  if (!fn) throw new Error('缺少 handler: ' + method)
  return await fn(args)
}

let pass = 0
let fail = 0
const check = (label, ok, extra = '') => {
  if (ok) { pass++; console.log('  ✅ ' + label) } else { fail++; console.log('  ❌ ' + label + '  ' + extra) }
}
const expectThrow = async (label, fn) => {
  try { await fn(); check(label, false, '（本应报错）') } catch (error) { check(label + ' → ' + error.message, true) }
}

console.log('handler 数量：' + handlers.size)

console.log('\n[1] ping')
const ping = await call('ping')
check('返回 ok 与版本 ' + ping.version, ping.ok === true && ping.version === '0.2.0')

console.log('\n[2] 入队 + 轮询 + 回执')
const a = await call('set-draft', { gameId: 'session-test', text: '（测试）只填不发' })
check('set 入队 mode=set', a.queued === true && a.mode === 'set')
const b = await call('set-draft', { gameId: 'session-test', text: '（测试）填并排队', mode: 'submit' })
check('submit 入队 mode=submit', b.mode === 'submit')
const p1 = await call('poll', {})
check('poll 拿到 2 条', p1.pending.length === 2, JSON.stringify(p1.pending))
check('顺序按 id 升序', p1.pending[0].id.endsWith('#1') && p1.pending[1].id.endsWith('#2'))
await call('ack', { id: p1.pending[0].id, ok: true })
const p2 = await call('poll', { gameId: 'session-test' })
check('回执后剩 1 条', p2.pending.length === 1 && p2.pending[0].id === p1.pending[1].id)
const p3 = await call('poll', { gameId: 'session-other' })
check('按 gameId 过滤生效', p3.pending.length === 0)

console.log('\n[3] 失败重试与丢弃')
const c = await call('set-draft', { gameId: 'session-test', text: 'x' })
for (let i = 1; i <= 2; i++) {
  const r = await call('ack', { id: c.id, ok: false, error: '这一局没有在当前页面打开' })
  check(`第 ${i} 次失败仍重试(retry=${i})`, r.retry === i, JSON.stringify(r))
}
const r3 = await call('ack', { id: c.id, ok: false, error: '第三次失败' })
check('第 3 次失败后丢弃', r3.dropped === true, JSON.stringify(r3))
const p4 = await call('poll', {})
check('丢弃后队列里没有它', p4.pending.every(item => item.id !== c.id))

console.log('\n[4] 参数校验')
await expectThrow('空白 text 被拒', () => call('set-draft', { gameId: 'session-test', text: '   ' }))
await expectThrow('缺 gameId 被拒', () => call('set-draft', { text: 'hi' }))
await expectThrow('非法 mode 被拒', () => call('set-draft', { gameId: 'session-test', text: 'hi', mode: 'send' }))
await expectThrow('超长 text 被拒', () => call('set-draft', { gameId: 'session-test', text: 'x'.repeat(20001) }))
await expectThrow('submit 传空 text 被拒', () => call('set-draft', { gameId: 'session-test', text: '', mode: 'submit' }))
await expectThrow('ack 缺 id 被拒', () => call('ack', {}))

console.log('\n[4b] 清空草稿（set + 空字符串）')
const empty = await call('set-draft', { gameId: 'session-empty', text: '', mode: 'set' })
check('set 传空字符串允许入队', empty.queued === true && empty.length === 0, JSON.stringify(empty))
const pe = await call('poll', { gameId: 'session-empty' })
check('空文本指令能被前端取走', pe.pending.length === 1 && pe.pending[0].text === '')

console.log('\n[4c] 回读回执')
const d = await call('set-draft', { gameId: 'session-readback', text: '回读' })
const ac = await call('ack', { id: d.id, ok: true, readBack: { length: 2, preview: '回读' } })
check('ack 回显 readBack', !!ac.readBack && ac.readBack.length === 2 && ac.readBack.preview === '回读', JSON.stringify(ac))
const st2 = await call('status', { gameId: 'session-readback' })
check('status 里留下回读记录', st2.games[0].recent.some(r => r.readBack && r.readBack.length === 2), JSON.stringify(st2))
const ac2 = await call('ack', { id: 'session-readback#999', ok: true })
check('ack 不存在的 id 不报错只返回 acked:false', ac2.acked === false)

console.log('\n[5] 状态与清空')
const st = await call('status', {})
check('status 含该局', Array.isArray(st.games) && st.games.some(g => g.gameId === 'session-test'), JSON.stringify(st))
const cl = await call('clear', { gameId: 'session-test' })
check('clear 清掉 1 条', cl.cleared === 1, JSON.stringify(cl))
const p5 = await call('poll', { gameId: 'session-test' })
check('清空后队列为空', p5.pending.length === 0)

console.log(`\n结果：通过 ${pass}，失败 ${fail}`)
process.exit(fail ? 1 : 0)