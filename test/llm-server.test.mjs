// 内置 LLM 模型桥离线测试（不连 DSHT，只测 OpenAI 兼容服务器本身）
// 运行：node test/llm-server.test.mjs
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createLlmBridgeServer } from '../lib/llm-server.js'
import { apply as applyBridge } from '../lib/index.js'

let pass = 0
let fail = 0
const check = (label, ok, extra = '') => {
  if (ok) { pass++; console.log('  ✅ ' + label) } else { fail++; console.log('  ❌ ' + label + '  ' + extra) }
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

const silentLogger = { log() {}, warn() {}, error() {} }
const madeDirs = []

async function startServer(options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-llm-bridge-test-'))
  madeDirs.push(dir)
  const server = createLlmBridgeServer({
    port: 0,
    host: '127.0.0.1',
    dataDir: dir,
    timeoutMs: 3000,
    logger: silentLogger,
    ...options
  })
  await server.start()
  return { server, dir, base: `http://127.0.0.1:${server.port}` }
}

async function waitForPending(base, predicate = list => list.length > 0, timeoutMs = 2500) {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    try {
      const response = await fetch(base + '/v1/bridge/requests?status=waiting')
      const data = await response.json()
      const list = Array.isArray(data.requests) ? data.requests : []
      if (predicate(list)) return list
    } catch {}
    await sleep(30)
  }
  throw new Error('等待 pending 超时')
}

try {
  const { server, dir, base } = await startServer()
  console.log(`测试服务器: ${base}`)
  console.log(`数据目录: ${dir}`)

  console.log('\n[1] /v1/models')
  const models = await (await fetch(base + '/v1/models')).json()
  check('返回模型列表', models.object === 'list' && Array.isArray(models.data) && models.data.length === 1, JSON.stringify(models))
  check('模型 ID 是 dsh-external-agent', models.data[0].id === 'dsh-external-agent', JSON.stringify(models.data[0]))

  console.log('\n[2] 非流式 + HTTP 回复接口')
  const chatPromise = fetch(base + '/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'dsh-external-agent',
      stream: false,
      temperature: 0.7,
      messages: [
        { role: 'system', content: '系统提示ABC' },
        { role: 'user', content: '用户问题XYZ' }
      ]
    })
  }).then(response => response.json())

  const pending1 = await waitForPending(base)
  const id1 = pending1[0].id
  check('请求进入 pending', pending1.length === 1 && typeof id1 === 'string', JSON.stringify(pending1))
  const latestPath = path.join(dir, 'requests', 'latest.txt')
  const latest = fs.existsSync(latestPath) ? fs.readFileSync(latestPath, 'utf8') : ''
  check('请求文本 latest.txt 已生成', latest.includes('用户问题XYZ') && latest.includes('系统提示ABC'), latest.slice(0, 200))
  check('请求文本含回复指引', latest.includes(`/v1/bridge/requests/${id1}/reply`) && latest.includes(`replies/${id1}.txt`), latest.slice(-400))
  check('请求分文件 requests/<id>.txt 存在', fs.existsSync(path.join(dir, 'requests', `${id1}.txt`)))
  check('请求 JSON requests/<id>.json 存在', fs.existsSync(path.join(dir, 'requests', `${id1}.json`)))
  const pendingTxt = fs.readFileSync(path.join(dir, 'requests', 'pending.txt'), 'utf8')
  check('pending.txt 列出等待中的请求', pendingTxt.includes(id1), pendingTxt)

  const reply1 = await (await fetch(`${base}/v1/bridge/requests/${id1}/reply`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: '外部回复：你好喵～' })
  })).json()
  check('HTTP 回复被交付', reply1.ok === true && reply1.delivered === true, JSON.stringify(reply1))
  const data1 = await chatPromise
  check('返回 chat.completion 对象', data1.object === 'chat.completion' && data1.choices?.[0]?.message?.role === 'assistant', JSON.stringify(data1).slice(0, 300))
  check('正文原样传回 DSHT', data1.choices?.[0]?.message?.content === '外部回复：你好喵～', JSON.stringify(data1.choices))
  check('usage 字段存在且为正整数', Number.isInteger(data1.usage?.prompt_tokens) && data1.usage.prompt_tokens > 0 && data1.usage.completion_tokens > 0 && data1.usage.total_tokens === data1.usage.prompt_tokens + data1.usage.completion_tokens, JSON.stringify(data1.usage))
  check('响应文件已落盘', fs.existsSync(path.join(dir, 'responses', `${id1}.txt`)) && fs.readFileSync(path.join(dir, 'responses', `${id1}.txt`), 'utf8') === '外部回复：你好喵～')

  const detail1 = await (await fetch(`${base}/v1/bridge/requests/${id1}`)).json()
  check('请求详情状态为 answered', detail1.status === 'answered' && detail1.content === '外部回复：你好喵～', JSON.stringify({ status: detail1.status, content: detail1.content }))
  check('请求详情含消息与请求文本', Array.isArray(detail1.messages) && detail1.messages.length === 2 && detail1.requestText.includes('用户问题XYZ'))

  console.log('\n[3] 流式 SSE + 回复文件')
  const streamResponsePromise = fetch(base + '/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'dsh-external-agent',
      stream: true,
      stream_options: { include_usage: true },
      messages: [{ role: 'user', content: '流式测试请求' }]
    })
  })
  const pending2 = await waitForPending(base, list => list.some(item => item.preview.includes('流式测试请求')))
  const id2 = pending2.find(item => item.preview.includes('流式测试请求')).id
  const replyText = '文件回复：第一段。\n\n第二段，结束喵～'
  fs.writeFileSync(path.join(dir, 'replies', `${id2}.txt`), replyText, 'utf8')
  const streamResponse = await streamResponsePromise
  check('流式响应 HTTP 200 + SSE', streamResponse.status === 200 && String(streamResponse.headers.get('content-type')).includes('text/event-stream'), String(streamResponse.headers.get('content-type')))
  const sseText = await streamResponse.text()
  const events = sseText.split(/\n\n+/).map(block => block.trim()).filter(Boolean)
  let content = ''
  let sawDone = false
  let sawStop = false
  let sawRole = false
  let usageChunk = null
  for (const block of events) {
    if (block.startsWith(':')) continue
    if (!block.startsWith('data:')) continue
    const data = block.slice(5).trim()
    if (data === '[DONE]') { sawDone = true; continue }
    const parsed = JSON.parse(data)
    if (parsed.object !== 'chat.completion.chunk') continue
    const choice = parsed.choices && parsed.choices[0]
    if (choice?.delta?.role === 'assistant') sawRole = true
    if (choice?.delta?.content) content += choice.delta.content
    if (choice?.finish_reason === 'stop') sawStop = true
    if (parsed.usage) usageChunk = parsed.usage
  }
  check('首块带 assistant role', sawRole, sseText.slice(0, 200))
  check('流式分块拼回完整回复', content === replyText, JSON.stringify(content))
  check('有 finish_reason=stop 与 [DONE]', sawStop && sawDone)
  check('include_usage 时附带 usage 块', !!usageChunk && usageChunk.total_tokens > 0, JSON.stringify(usageChunk))
  check('回复文件被消费后移入 used/', !fs.existsSync(path.join(dir, 'replies', `${id2}.txt`)) && fs.readdirSync(path.join(dir, 'replies', 'used')).length >= 1)

  console.log('\n[4] 长轮询 /wait + 纯文本回复')
  const waitPromise = fetch(`${base}/v1/bridge/wait?timeoutMs=3000`).then(response => response.json())
  await sleep(80)
  const chat3Promise = fetch(base + '/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'dsh-external-agent', stream: false, messages: [{ role: 'user', content: '长轮询测试' }] })
  }).then(response => response.json())
  const waited = await waitPromise
  check('长轮询拿到新请求', waited.ok === true && waited.request && waited.request.preview.includes('长轮询测试'), JSON.stringify(waited).slice(0, 300))
  const id3 = waited.request.id
  const reply3 = await (await fetch(`${base}/v1/bridge/requests/${id3}/reply`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    body: '纯文本回复内容'
  })).json()
  check('text/plain 回复也能交付', reply3.delivered === true, JSON.stringify(reply3))
  const data3 = await chat3Promise
  check('纯文本回复原样返回', data3.choices?.[0]?.message?.content === '纯文本回复内容', JSON.stringify(data3.choices))
  const waitEmpty = await fetch(`${base}/v1/bridge/wait?timeoutMs=150`).then(response => response.json())
  check('无待处理时 /wait 超时返回 request:null', waitEmpty.ok === true && waitEmpty.request === null, JSON.stringify(waitEmpty))

  console.log('\n[5] 错误处理')
  const notFound = await fetch(`${base}/v1/bridge/requests/req-nope/reply`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'x' })
  })
  check('回复不存在的请求返回 404', notFound.status === 404, String(notFound.status))
  const badBody = await fetch(base + '/v1/chat/completions', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{oops'
  })
  check('非法 JSON 返回 400 OpenAI 错误格式', badBody.status === 400 && typeof (await badBody.json()).error?.message === 'string')
  const noMessages = await fetch(base + '/v1/chat/completions', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'x' })
  })
  check('缺少 messages 返回 400', noMessages.status === 400)

  const st = await (await fetch(base + '/v1/bridge/status')).json()
  check('status 汇总正确', st.ok === true && st.running === true && st.pendingCount === 0 && st.endpoints.chatCompletions.endsWith('/v1/chat/completions'), JSON.stringify(st).slice(0, 300))
  await server.stop()

  console.log('\n[6] 超时占位 + 迟到回复')
  const timeoutServer = await startServer({ timeoutMs: 300, timeoutText: record => `超时占位:${record.id}` })
  const timeoutStart = Date.now()
  const timeoutData = await (await fetch(timeoutServer.base + '/v1/chat/completions', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'dsh-external-agent', stream: false, messages: [{ role: 'user', content: '超时测试' }] })
  })).json()
  const elapsed = Date.now() - timeoutStart
  check('超时后返回占位回复（而非报错）', timeoutData.choices?.[0]?.message?.content?.startsWith('超时占位:') === true, JSON.stringify(timeoutData).slice(0, 300))
  check('超时等待约 300ms', elapsed >= 250 && elapsed < 2000, String(elapsed))
  const listAfterTimeout = await (await fetch(timeoutServer.base + '/v1/bridge/requests?status=timeout')).json()
  check('请求状态记为 timeout', listAfterTimeout.requests.length === 1 && listAfterTimeout.requests[0].status === 'timeout', JSON.stringify(listAfterTimeout).slice(0, 300))
  const timeoutId = listAfterTimeout.requests[0].id
  const late = await (await fetch(`${timeoutServer.base}/v1/bridge/requests/${timeoutId}/reply`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: '迟到的回复' })
  })).json()
  check('迟到回复返回 late:true 并落盘', late.ok === true && late.late === true && late.delivered === false && fs.existsSync(path.join(timeoutServer.dir, 'responses', `${timeoutId}.late.txt`)), JSON.stringify(late))
  await timeoutServer.server.stop()

  console.log('\n[7] 插件宿主集成（自动启动 + llm-* 宿主方法）')
  const integrationDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-llm-bridge-host-'))
  madeDirs.push(integrationDir)
  const savedEnv = {
    port: process.env.DSH_PLAY_BRIDGE_LLM_PORT,
    data: process.env.DSH_PLAY_BRIDGE_LLM_DATA,
    autostart: process.env.DSH_PLAY_BRIDGE_LLM_AUTOSTART
  }
  process.env.DSH_PLAY_BRIDGE_LLM_PORT = '0'
  process.env.DSH_PLAY_BRIDGE_LLM_DATA = integrationDir
  delete process.env.DSH_PLAY_BRIDGE_LLM_AUTOSTART
  const hostHandlers = new Map()
  let hostDispose = null
  try {
    applyBridge({
      tavern: { handle: (key, fn) => hostHandlers.set(key, fn) },
      effect: callback => { hostDispose = callback() }
    })
    check('注册 6 个 llm-* 宿主方法', ['llm-status', 'llm-start', 'llm-stop', 'llm-requests', 'llm-read', 'llm-reply'].every(key => hostHandlers.has('dsh-play-bridge/' + key)), [...hostHandlers.keys()].join(','))
    check('注册了宿主清理函数', typeof hostDispose === 'function')
    let hostStatus = null
    const statusUntil = Date.now() + 2500
    while (Date.now() < statusUntil) {
      hostStatus = hostHandlers.get('dsh-play-bridge/llm-status')({})
      if (hostStatus.running) break
      await sleep(40)
    }
    check('宿主加载后模型桥自动启动', hostStatus && hostStatus.running === true && Number.isInteger(hostStatus.port) && hostStatus.port > 0, JSON.stringify(hostStatus).slice(0, 300))
    const hostBase = hostStatus.baseURL
    const hostOrigin = hostBase.replace(/\/v1\/?$/, '')
    check('默认模型 ID 为 dsh-external-agent', hostStatus.model === 'dsh-external-agent', String(hostStatus.model))
    const hostChat = fetch(hostBase + '/chat/completions', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'dsh-external-agent', stream: false, messages: [{ role: 'user', content: '宿主集成测试' }] })
    }).then(response => response.json())
    const hostPending = await waitForPending(hostOrigin)
    const hostReqId = hostPending[0].id
    const listed = hostHandlers.get('dsh-play-bridge/llm-requests')({ status: 'waiting' })
    check('llm-requests 能列出等待中的请求', listed.ok === true && listed.requests.length === 1 && listed.requests[0].id === hostReqId, JSON.stringify(listed).slice(0, 300))
    const readBack = hostHandlers.get('dsh-play-bridge/llm-read')({ id: hostReqId })
    check('llm-read 返回请求详情与文本', readBack.id === hostReqId && readBack.requestText.includes('宿主集成测试'), JSON.stringify(readBack).slice(0, 200))
    const replied = hostHandlers.get('dsh-play-bridge/llm-reply')({ id: hostReqId, content: '宿主方法回复' })
    check('llm-reply 交付成功', replied.ok === true && replied.delivered === true, JSON.stringify(replied))
    const hostData = await hostChat
    check('DSHT 侧能收到外部 Agent 回复', hostData.choices?.[0]?.message?.content === '宿主方法回复', JSON.stringify(hostData).slice(0, 300))
    const stopped = await hostHandlers.get('dsh-play-bridge/llm-stop')({})
    check('llm-stop 停止模型桥', stopped.ok === true && stopped.running === false && hostHandlers.get('dsh-play-bridge/llm-status')({}).running === false)
  } finally {
    try { await hostDispose?.() } catch {}
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[{ port: 'DSH_PLAY_BRIDGE_LLM_PORT', data: 'DSH_PLAY_BRIDGE_LLM_DATA', autostart: 'DSH_PLAY_BRIDGE_LLM_AUTOSTART' }[key]]
      else process.env[{ port: 'DSH_PLAY_BRIDGE_LLM_PORT', data: 'DSH_PLAY_BRIDGE_LLM_DATA', autostart: 'DSH_PLAY_BRIDGE_LLM_AUTOSTART' }[key]] = value
    }
  }
} catch (error) {
  fail++
  console.error('  ❌ 测试异常：' + (error && error.stack || error))
}

for (const dir of madeDirs) {
  try { fs.rmSync(dir, { recursive: true, force: true }) } catch {}
}

console.log(`\n结果：通过 ${pass}，失败 ${fail}`)
process.exit(fail ? 1 : 0)
