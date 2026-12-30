// 陪玩控制桥 · 外部 Agent 模型桥（OpenAI 兼容服务器）
// 作用：让 DSH-Tavern 可以把本服务配置成一个「可用模型」。
// 收到 /v1/chat/completions 请求后：
//   1. 把完整请求记录成可读文本（requests/<id>.txt，另有一份 latest.txt）；
//   2. 等外部 Agent 读取请求并交回正文（HTTP 回复接口或 replies/<id>.txt 文件）；
//   3. 按 OpenAI Chat Completions 协议把正文返回给 DSH（支持流式 SSE 与非流式 JSON）。
// 只监听本机回环地址，不读写存档、不改 DSHT 本体。

import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const BRIDGE_VERSION = '1.0.0'
export const DEFAULT_HOST = '127.0.0.1'
export const DEFAULT_PORT = 17890
export const DEFAULT_MODEL_ID = 'dsh-external-agent'
export const DEFAULT_TIMEOUT_MS = 300000
const MAX_BODY_BYTES = 32 * 1024 * 1024
const REPLY_POLL_MS = 350
const KEEPALIVE_MS = 10000
const STREAM_CHUNK_CHARS = 160
const RECORD_MEMORY_LIMIT = 200

const clean = value => (typeof value === 'string' ? value : '')
const trim = value => clean(value).trim()

const MESSAGE_ROLE_LABEL = {
  system: 'system（系统）',
  developer: 'developer（开发者）',
  user: 'user（用户）',
  assistant: 'assistant（助手）',
  tool: 'tool（工具）'
}

function localTimeString(date) {
  const pad = n => String(n).padStart(2, '0')
  const offsetMinutes = -date.getTimezoneOffset()
  const sign = offsetMinutes >= 0 ? '+' : '-'
  const abs = Math.abs(offsetMinutes)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())} `
    + `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
}

function contentToText(content) {
  if (typeof content === 'string') return content
  if (content === null || content === undefined) return ''
  if (Array.isArray(content)) {
    const parts = []
    for (const part of content) {
      if (typeof part === 'string') { parts.push(part); continue }
      if (!part || typeof part !== 'object') { parts.push(String(part)); continue }
      if (typeof part.text === 'string') { parts.push(part.text); continue }
      if (part.type === 'image_url' || part.type === 'input_image') { parts.push('[图片内容]'); continue }
      try { parts.push(JSON.stringify(part)) } catch { parts.push(String(part)) }
    }
    return parts.join('\n')
  }
  try { return JSON.stringify(content) } catch { return String(content) }
}

function collectMessageText(messages) {
  if (!Array.isArray(messages)) return ''
  return messages.map(message => contentToText(message && message.content)).join('\n')
}

function estimateTokens(text) {
  const value = String(text || '')
  if (!value) return 0
  let ascii = 0
  let wide = 0
  for (const ch of value) {
    const code = ch.codePointAt(0)
    if (code <= 0x7f) ascii += 1
    else wide += 1
  }
  return Math.max(1, Math.ceil(ascii / 4) + Math.ceil(wide / 1.5))
}

function previewOf(record) {
  const messages = Array.isArray(record.messages) ? record.messages : []
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i]
    if (!message || message.role !== 'user') continue
    const text = contentToText(message.content).replace(/\s+/g, ' ').trim()
    if (text) return text.slice(0, 120)
  }
  const last = messages[messages.length - 1]
  const fallback = last ? contentToText(last.content).replace(/\s+/g, ' ').trim() : ''
  return fallback.slice(0, 120)
}

function pickExtraParams(body) {
  const keys = [
    'temperature', 'top_p', 'max_tokens', 'max_completion_tokens', 'max_output_tokens',
    'reasoning_effort', 'reasoning', 'thinking', 'response_format', 'tool_choice',
    'parallel_tool_calls', 'stream_options', 'frequency_penalty', 'presence_penalty',
    'stop', 'seed', 'user', 'modalities'
  ]
  const extra = {}
  for (const key of keys) {
    if (body && Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined) {
      extra[key] = body[key]
    }
  }
  return extra
}

function toolSummary(tools) {
  if (!Array.isArray(tools) || tools.length === 0) return []
  return tools.map(tool => {
    const fn = tool && typeof tool === 'object' && tool.function && typeof tool.function === 'object'
      ? tool.function
      : (tool && typeof tool === 'object' ? tool : {})
    const name = trim(fn.name) || '(未命名工具)'
    const description = trim(fn.description)
    return description ? `${name}: ${description.slice(0, 200)}` : name
  })
}

export function defaultDataDir() {
  const explicit = trim(process.env.DSH_PLAY_BRIDGE_LLM_DATA)
  if (explicit) return path.resolve(explicit)
  const here = path.dirname(fileURLToPath(import.meta.url))
  // <plugin>/lib/llm-server.js -> <tavern data>/plugin-data/dsh-play-bridge/llm-bridge
  return path.resolve(here, '..', '..', '..', 'plugin-data', 'dsh-play-bridge', 'llm-bridge')
}

function splitForStream(text, maxChars = STREAM_CHUNK_CHARS) {
  const value = String(text || '')
  if (!value) return []
  if (value.length <= maxChars) return [value]
  const pieces = []
  let cursor = 0
  while (cursor < value.length) {
    let end = Math.min(value.length, cursor + maxChars)
    if (end < value.length) {
      const windowText = value.slice(cursor, end)
      const breakAt = Math.max(
        windowText.lastIndexOf('\n'),
        windowText.lastIndexOf('。'),
        windowText.lastIndexOf('！'),
        windowText.lastIndexOf('？'),
        windowText.lastIndexOf('.'),
        windowText.lastIndexOf('，'),
        windowText.lastIndexOf(',')
      )
      if (breakAt >= Math.floor(maxChars * 0.35)) end = cursor + breakAt + 1
    }
    pieces.push(value.slice(cursor, end))
    cursor = end
  }
  return pieces
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function sendJson(res, status, data) {
  if (res.writableEnded || res.destroyed) return
  let body
  try { body = JSON.stringify(data) } catch { body = '{"error":{"message":"响应序列化失败"}}' }
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store'
  })
  res.end(body)
}

function sendOpenAIError(res, status, message, type = 'invalid_request_error') {
  sendJson(res, status, { error: { message, type, param: null, code: null } })
}

function writeSse(res, data) {
  if (res.writableEnded || res.destroyed) return false
  try {
    res.write('data: ' + JSON.stringify(data) + '\n\n')
    return true
  } catch {
    return false
  }
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    let settled = false
    const fail = error => {
      if (settled) return
      settled = true
      reject(error)
    }
    req.on('data', chunk => {
      if (settled) return
      total += chunk.length
      if (total > MAX_BODY_BYTES) {
        fail(new Error(`请求体超过上限 ${Math.round(MAX_BODY_BYTES / 1024 / 1024)}MB`))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      resolve(Buffer.concat(chunks))
    })
    req.on('error', fail)
    req.on('aborted', () => fail(new Error('请求连接中断')))
  })
}

export function createLlmBridgeServer(options = {}) {
  const requestedPort = options.port !== undefined ? Number(options.port) : Number(process.env.DSH_PLAY_BRIDGE_LLM_PORT)
  const port = Number.isInteger(requestedPort) && requestedPort >= 0 && requestedPort <= 65535
    ? requestedPort
    : DEFAULT_PORT
  const envTimeout = Number(process.env.DSH_PLAY_BRIDGE_LLM_TIMEOUT_MS)
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
    ? Number(options.timeoutMs)
    : (Number.isFinite(envTimeout) && envTimeout > 0 ? envTimeout : DEFAULT_TIMEOUT_MS)
  const dataDir = path.resolve(options.dataDir || trim(process.env.DSH_PLAY_BRIDGE_LLM_DATA) || defaultDataDir())

  const state = {
    host: trim(options.host) || trim(process.env.DSH_PLAY_BRIDGE_LLM_HOST) || DEFAULT_HOST,
    port,
    timeoutMs,
    dataDir,
    requestsDir: path.join(dataDir, 'requests'),
    repliesDir: path.join(dataDir, 'replies'),
    responsesDir: path.join(dataDir, 'responses'),
    modelId: trim(options.modelId) || trim(process.env.DSH_PLAY_BRIDGE_LLM_MODEL) || DEFAULT_MODEL_ID,
    logger: options.logger || console,
    startError: '',
    startedAt: '',
    startedAtMs: 0,
    seq: 0,
    lastId: '',
    server: null,
    pending: new Map(), // id -> { record, finish }
    records: new Map(), // id -> record
    waiters: new Set(), // long-poll waiters
    replyFilesSeen: new Map(), // file -> { size }
    replyTimer: null,
    timeoutText: options.timeoutText
  }

  function timeoutFallbackText(record) {
    const seconds = Math.max(1, Math.round(state.timeoutMs / 1000))
    return `（外部 Agent 桥提示：请求 ${record.id} 在 ${seconds} 秒内没有收到回复。`
      + `请求文本已记录在 ${record.textFile}；外部 Agent 可把回复写入 ${record.replyFile}，`
      + `或 POST http://${state.host}:${state.port}/v1/bridge/requests/${record.id}/reply。）`
  }

  function renderRequestText(record) {
    const lines = []
    lines.push('============================================================')
    lines.push('DSHT 外部 Agent 模型请求（OpenAI Chat Completions）')
    lines.push('============================================================')
    lines.push(`请求 ID : ${record.id}`)
    lines.push(`时间    : ${record.time}`)
    lines.push(`模型    : ${record.model}`)
    lines.push(`流式    : ${record.stream ? '是' : '否'}`)
    lines.push(`消息数  : ${record.messageCount}`)
    lines.push(`工具数  : ${record.toolCount}`)
    lines.push(`状态    : ${record.status}`)
    const extraKeys = Object.keys(record.extra || {})
    if (extraKeys.length > 0) {
      let extraText = ''
      try { extraText = JSON.stringify(record.extra) } catch { extraText = '[无法序列化]' }
      lines.push(`参数    : ${extraText}`)
    }
    lines.push('------------------------------------------------------------')
    if (record.system) {
      lines.push('────────── 系统提示（body.system） ──────────')
      lines.push(record.system)
      lines.push('')
    }
    const messages = Array.isArray(record.messages) ? record.messages : []
    messages.forEach((message, index) => {
      const role = clean(message && message.role) || 'unknown'
      const text = contentToText(message && message.content)
      const label = MESSAGE_ROLE_LABEL[role] || role
      const extraBits = []
      if (message && message.name) extraBits.push(`name=${message.name}`)
      if (message && message.tool_call_id) extraBits.push(`tool_call_id=${message.tool_call_id}`)
      const suffix = extraBits.length ? `（${extraBits.join(', ')}）` : ''
      lines.push(`────────── [${index + 1}/${messages.length}] ${label}${suffix} · ${text.length} 字 ──────────`)
      lines.push(text || '（空）')
      if (message && message.tool_calls !== undefined) {
        let toolCalls = ''
        try { toolCalls = JSON.stringify(message.tool_calls, null, 2) } catch { toolCalls = String(message.tool_calls) }
        lines.push('--- tool_calls ---')
        lines.push(toolCalls)
      }
      lines.push('')
    })
    const tools = Array.isArray(record.tools) ? record.tools : []
    if (tools.length > 0) {
      lines.push('────────── 工具定义（摘要） ──────────')
      for (const line of toolSummary(tools)) lines.push('- ' + line)
      lines.push('')
    }
    lines.push('============================================================')
    lines.push('【外部 Agent 如何回复】')
    lines.push(`方式 1（HTTP，推荐）：POST http://${state.host}:${state.port}/v1/bridge/requests/${record.id}/reply`)
    lines.push('  Content-Type: application/json')
    lines.push('  {"content":"你的回复正文"}')
    lines.push(`方式 2（文件）：把回复正文写入 ${record.replyFile}（相对数据目录：${record.replyRel}）`)
    lines.push(`等待/查看：GET http://${state.host}:${state.port}/v1/bridge/wait?timeoutMs=30000`)
    lines.push(`等待超时：${Math.round(state.timeoutMs / 1000)} 秒（超时后 DSHT 会收到占位回复）`)
    lines.push('============================================================')
    return lines.join('\n') + '\n'
  }

  function writePendingSummary() {
    try {
      fs.mkdirSync(state.requestsDir, { recursive: true })
      const lines = []
      for (const entry of state.pending.values()) {
        const record = entry.record
        lines.push(`${record.id} | ${record.time} | ${record.model} | ${record.textRel} | ${record.preview.replace(/\s+/g, ' ')}`)
      }
      fs.writeFileSync(path.join(state.requestsDir, 'pending.txt'), lines.join('\n') + (lines.length ? '\n' : ''), 'utf8')
    } catch (error) {
      state.logger?.warn?.('[llm-server] 写入 pending.txt 失败：' + String(error && error.message || error))
    }
  }

  function persistRecord(record, { includeLatest = false } = {}) {
    fs.mkdirSync(state.requestsDir, { recursive: true })
    const text = renderRequestText(record)
    fs.writeFileSync(record.jsonFile, JSON.stringify(record, null, 2), 'utf8')
    fs.writeFileSync(record.textFile, text, 'utf8')
    if (includeLatest) {
      fs.writeFileSync(path.join(state.requestsDir, 'latest.txt'), text, 'utf8')
      state.lastId = record.id
    }
    writePendingSummary()
  }

  function persistResponse(record) {
    fs.mkdirSync(state.responsesDir, { recursive: true })
    const payload = {
      id: record.id,
      createdAt: record.createdAt,
      time: record.time,
      model: record.model,
      answeredAt: record.answeredAt || '',
      answerSource: record.answerSource || '',
      contentChars: record.contentChars || 0,
      content: record.content || ''
    }
    fs.writeFileSync(path.join(state.responsesDir, record.id + '.json'), JSON.stringify(payload, null, 2), 'utf8')
    fs.writeFileSync(path.join(state.responsesDir, record.id + '.txt'), record.content || '', 'utf8')
  }

  function recordSummary(record) {
    return {
      id: record.id,
      createdAt: record.createdAt,
      time: record.time,
      model: record.model,
      stream: record.stream,
      messageCount: record.messageCount,
      toolCount: record.toolCount,
      status: record.status,
      preview: record.preview,
      textFile: record.textFile,
      jsonFile: record.jsonFile,
      replyFile: record.replyFile,
      textRel: record.textRel,
      replyRel: record.replyRel,
      answeredAt: record.answeredAt || '',
      contentChars: record.contentChars || 0
    }
  }

  function recordDetail(record, { includeRaw = false } = {}) {
    const detail = {
      ...recordSummary(record),
      messages: record.messages,
      tools: record.tools,
      extra: record.extra,
      system: record.system || '',
      requestText: renderRequestText(record)
    }
    if (record.content !== undefined) detail.content = record.content
    if (record.reasoning !== undefined) detail.reasoning = record.reasoning
    if (includeRaw) detail.raw = record.raw
    return detail
  }

  function createRecord(body) {
    const now = new Date()
    state.seq += 1
    const id = `req-${now.getTime().toString(36)}-${crypto.randomBytes(3).toString('hex')}`
    const messages = Array.isArray(body.messages) ? body.messages : []
    const tools = Array.isArray(body.tools) ? body.tools : []
    const record = {
      id,
      seq: state.seq,
      createdAt: now.toISOString(),
      createdAtMs: now.getTime(),
      time: localTimeString(now),
      model: trim(body.model) || state.modelId,
      stream: body.stream === true,
      messageCount: messages.length,
      toolCount: tools.length,
      status: 'waiting',
      preview: previewOf({ messages }),
      messages,
      tools,
      extra: pickExtraParams(body),
      system: typeof body.system === 'string' ? body.system : '',
      textRel: `requests/${id}.txt`,
      replyRel: `replies/${id}.txt`,
      textFile: path.join(state.requestsDir, id + '.txt'),
      jsonFile: path.join(state.requestsDir, id + '.json'),
      replyFile: path.join(state.repliesDir, id + '.txt')
    }
    // raw 只在内存里供 ?raw=1 查看，不重复写进请求 JSON。
    Object.defineProperty(record, 'raw', { value: body, enumerable: false, configurable: true })
    return record
  }

  function remember(record) {
    state.records.set(record.id, record)
    if (state.records.size <= RECORD_MEMORY_LIMIT) return
    for (const [id, old] of state.records) {
      if (state.records.size <= RECORD_MEMORY_LIMIT) break
      if (id === record.id) continue
      if (old.status === 'waiting') continue
      state.records.delete(id)
    }
  }

  function notifyWaiters(record) {
    if (state.waiters.size === 0) return
    const waiters = [...state.waiters]
    state.waiters.clear()
    for (const waiter of waiters) {
      if (waiter.timer) clearTimeout(waiter.timer)
      waiter.resolve(record)
    }
  }

  function firstPendingRecord() {
    for (const entry of state.pending.values()) return entry.record
    return null
  }

  function waitForReply(record) {
    return new Promise(resolve => {
      const entry = {
        id: record.id,
        record,
        done: false,
        timer: null,
        resolve,
        finish(payload) {
          if (this.done) return
          this.done = true
          if (this.timer) clearTimeout(this.timer)
          state.pending.delete(record.id)
          this.resolve(payload)
        }
      }
      entry.timer = setTimeout(() => {
        if (record.status === 'waiting') {
          record.status = 'timeout'
          record.timedOutAt = new Date().toISOString()
        }
        entry.finish({ timeout: true, aborted: false })
        try { persistRecord(record) } catch (error) {
          state.logger?.warn?.('[llm-server] 超时落盘失败：' + String(error && error.message || error))
        }
      }, state.timeoutMs)
      entry.timer.unref?.()
      state.pending.set(record.id, entry)
      remember(record)
    })
  }

  function markAborted(record) {
    const entry = state.pending.get(record.id)
    if (!entry) return
    if (record.status === 'waiting') {
      record.status = 'aborted'
      record.abortedAt = new Date().toISOString()
    }
    entry.finish({ aborted: true, timeout: false })
    try { persistRecord(record) } catch {}
  }

  function deliverReply(id, payload = {}) {
    const key = trim(id)
    if (!key) throw Object.assign(new Error('缺少请求 ID'), { statusCode: 400 })
    const content = typeof payload.content === 'string' ? payload.content : ''
    if (!content.trim()) throw Object.assign(new Error('content 不能为空'), { statusCode: 400 })
    const reasoning = typeof payload.reasoning === 'string' ? payload.reasoning : ''
    const source = trim(payload.source) || 'http'
    const now = new Date()
    const entry = state.pending.get(key)
    if (entry) {
      const record = entry.record
      record.status = 'answered'
      record.answeredAt = now.toISOString()
      record.answeredAtMs = now.getTime()
      record.answerSource = source
      record.content = content
      record.contentChars = content.length
      if (reasoning) record.reasoning = reasoning
      entry.finish({ timeout: false, aborted: false, content, reasoning })
      try {
        persistResponse(record)
        persistRecord(record)
      } catch (error) {
        state.logger?.warn?.('[llm-server] 回复落盘失败：' + String(error && error.message || error))
      }
      state.logger?.log?.(`[llm-server] 已交付回复 ${key}（${content.length} 字，来源 ${source}）`)
      return { ok: true, id: key, delivered: true, contentChars: content.length, source }
    }
    const record = state.records.get(key)
    if (record) {
      if (record.status === 'answered') {
        return { ok: true, id: key, delivered: false, duplicate: true }
      }
      fs.mkdirSync(state.responsesDir, { recursive: true })
      const lateFile = path.join(state.responsesDir, `${key}.late.txt`)
      try { fs.writeFileSync(lateFile, content, 'utf8') } catch {}
      record.lateReplyAt = now.toISOString()
      record.lateReplyFile = lateFile
      try { persistRecord(record) } catch {}
      return { ok: true, id: key, delivered: false, late: true, lateReplyFile: lateFile }
    }
    const diskJson = path.join(state.requestsDir, `${key}.json`)
    if (fs.existsSync(diskJson)) {
      fs.mkdirSync(state.responsesDir, { recursive: true })
      const lateFile = path.join(state.responsesDir, `${key}.late.txt`)
      try { fs.writeFileSync(lateFile, content, 'utf8') } catch {}
      return { ok: true, id: key, delivered: false, late: true, lateReplyFile: lateFile }
    }
    throw Object.assign(new Error(`找不到请求 ${key}`), { statusCode: 404 })
  }

  function checkReplyFiles() {
    if (state.pending.size === 0) return
    for (const entry of [...state.pending.values()]) {
      const record = entry.record
      const file = record.replyFile
      try {
        if (!fs.existsSync(file)) continue
        const stat = fs.statSync(file)
        if (!stat.isFile() || stat.size === 0) continue
        const seen = state.replyFilesSeen.get(file)
        if (!seen || seen.size !== stat.size) {
          state.replyFilesSeen.set(file, { size: stat.size })
          continue
        }
        const text = fs.readFileSync(file, 'utf8')
        if (!text.trim()) continue
        state.replyFilesSeen.delete(file)
        const usedDir = path.join(state.repliesDir, 'used')
        try {
          fs.mkdirSync(usedDir, { recursive: true })
          fs.renameSync(file, path.join(usedDir, `${record.id}-${Date.now()}.txt`))
        } catch {
          try { fs.unlinkSync(file) } catch {}
        }
        deliverReply(record.id, { content: text, source: 'file' })
      } catch (error) {
        state.logger?.warn?.('[llm-server] 读取回复文件失败：' + String(error && error.message || error))
      }
    }
  }

  function listRequests({ status, limit } = {}) {
    const wanted = trim(status)
    const max = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Math.min(200, Math.floor(Number(limit))) : 50
    const list = []
    for (const record of state.records.values()) {
      if (wanted && record.status !== wanted) continue
      list.push(recordSummary(record))
    }
    list.sort((a, b) => (b.id < a.id ? -1 : b.id > a.id ? 1 : 0))
    // 用创建时间倒序更稳妥（id 中的时间也是单调的，但同毫秒可能后缀乱序）
    list.sort((a, b) => (b.createdAt > a.createdAt ? 1 : b.createdAt < a.createdAt ? -1 : 0))
    return list.slice(0, max)
  }

  function getRequest(id, options = {}) {
    const key = trim(id)
    if (!key) throw Object.assign(new Error('缺少请求 ID'), { statusCode: 400 })
    let record = state.records.get(key)
    if (!record) {
      const jsonFile = path.join(state.requestsDir, `${key}.json`)
      if (fs.existsSync(jsonFile)) {
        try { record = JSON.parse(fs.readFileSync(jsonFile, 'utf8')) } catch {}
      }
    }
    if (!record) throw Object.assign(new Error(`找不到请求 ${key}`), { statusCode: 404 })
    return recordDetail(record, options)
  }

  function status() {
    const pending = []
    for (const entry of state.pending.values()) pending.push(recordSummary(entry.record))
    return {
      ok: true,
      name: 'dsh-play-bridge-llm',
      version: BRIDGE_VERSION,
      running: true,
      host: state.host,
      port: state.port,
      baseURL: `http://${state.host}:${state.port}/v1`,
      model: state.modelId,
      timeoutMs: state.timeoutMs,
      dataDir: state.dataDir,
      requestsDir: state.requestsDir,
      repliesDir: state.repliesDir,
      responsesDir: state.responsesDir,
      latestId: state.lastId,
      latestTextFile: path.join(state.requestsDir, 'latest.txt'),
      pendingTextFile: path.join(state.requestsDir, 'pending.txt'),
      pendingCount: pending.length,
      pending,
      startedAt: state.startedAt,
      endpoints: {
        models: `http://${state.host}:${state.port}/v1/models`,
        chatCompletions: `http://${state.host}:${state.port}/v1/chat/completions`,
        bridgeStatus: `http://${state.host}:${state.port}/v1/bridge/status`,
        bridgeRequests: `http://${state.host}:${state.port}/v1/bridge/requests`,
        bridgeWait: `http://${state.host}:${state.port}/v1/bridge/wait`,
        bridgeReply: `http://${state.host}:${state.port}/v1/bridge/requests/{id}/reply`
      }
    }
  }

  function usageFor(record, content) {
    const promptText = [
      record.system || '',
      collectMessageText(record.messages),
      JSON.stringify(record.tools || [])
    ].join('\n')
    const promptTokens = Math.max(1, estimateTokens(promptText))
    const completionTokens = Math.max(1, estimateTokens(content))
    return {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: promptTokens + completionTokens
    }
  }

  async function handleChatCompletions(req, res) {
    let rawText
    try {
      const buffer = await readRequestBody(req)
      rawText = buffer.toString('utf8')
    } catch (error) {
      sendOpenAIError(res, 413, String(error && error.message || error))
      return
    }
    let body
    try {
      body = JSON.parse(rawText)
    } catch {
      sendOpenAIError(res, 400, '请求体必须是合法 JSON')
      return
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      sendOpenAIError(res, 400, '请求体必须是 JSON 对象')
      return
    }
    if (!Array.isArray(body.messages)) {
      sendOpenAIError(res, 400, '缺少 messages 数组（chat/completions 需要至少一条消息）')
      return
    }

    const record = createRecord(body)
    const replyPromise = waitForReply(record)
    try {
      persistRecord(record, { includeLatest: true })
    } catch (error) {
      sendOpenAIError(res, 500, '请求落盘失败：' + String(error && error.message || error), 'server_error')
      return
    }
    notifyWaiters(record)
    state.logger?.log?.(`[llm-server] 收到请求 ${record.id}（消息 ${record.messageCount} 条，${record.stream ? '流式' : '非流式'}）→ ${record.textFile}`)

    const completionId = 'chatcmpl-' + crypto.randomBytes(8).toString('hex')
    const created = Math.floor(Date.now() / 1000)
    const model = record.model

    const onClose = () => {
      if (!res.writableEnded) markAborted(record)
    }
    res.on('close', onClose)

    if (record.stream) {
      if (res.writableEnded || res.destroyed) return
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no',
        'Access-Control-Allow-Origin': '*'
      })
      writeSse(res, {
        id: completionId,
        object: 'chat.completion.chunk',
        created,
        model,
        choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }]
      })
      const keepalive = setInterval(() => {
        if (!res.writableEnded && !res.destroyed) {
          try { res.write(': keepalive\n\n') } catch {}
        }
      }, KEEPALIVE_MS)
      keepalive.unref?.()
      let outcome
      try {
        outcome = await replyPromise
      } finally {
        clearInterval(keepalive)
      }
      res.removeListener('close', onClose)
      if (outcome.aborted || res.destroyed || res.writableEnded) return
      let content
      if (outcome.timeout) {
        content = state.timeoutText ? String(state.timeoutText(record)) : timeoutFallbackText(record)
      } else {
        content = outcome.content
      }
      for (const piece of splitForStream(content)) {
        if (res.destroyed || res.writableEnded) return
        writeSse(res, {
          id: completionId,
          object: 'chat.completion.chunk',
          created,
          model,
          choices: [{ index: 0, delta: { content: piece }, finish_reason: null }]
        })
        await sleep(5)
      }
      if (!res.destroyed && !res.writableEnded) {
        writeSse(res, {
          id: completionId,
          object: 'chat.completion.chunk',
          created,
          model,
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }]
        })
        const includeUsage = body.stream_options && body.stream_options.include_usage === true
        if (includeUsage) {
          writeSse(res, {
            id: completionId,
            object: 'chat.completion.chunk',
            created,
            model,
            choices: [],
            usage: usageFor(record, content)
          })
        }
        try { res.write('data: [DONE]\n\n') } catch {}
        try { res.end() } catch {}
      }
      return
    }

    let outcome
    try {
      outcome = await replyPromise
    } catch (error) {
      res.removeListener('close', onClose)
      sendOpenAIError(res, 500, '等待外部 Agent 回复失败：' + String(error && error.message || error), 'server_error')
      return
    }
    res.removeListener('close', onClose)
    if (outcome.aborted || res.destroyed) return
    let content
    if (outcome.timeout) {
      content = state.timeoutText ? String(state.timeoutText(record)) : timeoutFallbackText(record)
    } else {
      content = outcome.content
    }
    const payload = {
      id: completionId,
      object: 'chat.completion',
      created,
      model,
      choices: [{
        index: 0,
        message: { role: 'assistant', content },
        finish_reason: 'stop'
      }],
      usage: usageFor(record, content)
    }
    sendJson(res, 200, payload)
  }

  function waitForNextRequest(timeoutMsValue) {
    const existing = firstPendingRecord()
    if (existing) return Promise.resolve(existing)
    const waitMs = Math.max(100, Math.min(120000, Number.isFinite(Number(timeoutMsValue)) ? Number(timeoutMsValue) : 30000))
    return new Promise(resolve => {
      const waiter = { resolve, timer: null }
      waiter.timer = setTimeout(() => {
        state.waiters.delete(waiter)
        resolve(null)
      }, waitMs)
      waiter.timer.unref?.()
      state.waiters.add(waiter)
    })
  }

  async function handleHttp(req, res) {
    const url = new URL(req.url || '/', `http://${state.host}:${state.port || 80}`)
    const pathname = url.pathname.replace(/\/+$/, '') || '/'
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type,Authorization'
      })
      res.end()
      return
    }

    const isGet = req.method === 'GET' || req.method === 'HEAD'
    if (isGet && (pathname === '/' || pathname === '/v1')) {
      sendJson(res, 200, {
        name: 'dsh-play-bridge-llm',
        version: BRIDGE_VERSION,
        ok: true,
        model: state.modelId,
        baseURL: `http://${state.host}:${state.port}/v1`,
        status: `http://${state.host}:${state.port}/v1/bridge/status`
      })
      return
    }
    if (isGet && (pathname === '/v1/models' || pathname === '/models')) {
      const created = Math.floor((state.startedAtMs || Date.now()) / 1000)
      sendJson(res, 200, {
        object: 'list',
        data: [{
          id: state.modelId,
          object: 'model',
          created,
          owned_by: 'dsh-play-bridge'
        }]
      })
      return
    }
    if ((pathname === '/v1/chat/completions' || pathname === '/chat/completions') && req.method === 'POST') {
      await handleChatCompletions(req, res)
      return
    }
    if (isGet && (pathname === '/v1/bridge/status' || pathname === '/bridge/status')) {
      sendJson(res, 200, status())
      return
    }
    if (isGet && (pathname === '/v1/bridge/requests' || pathname === '/bridge/requests')) {
      const list = listRequests({
        status: url.searchParams.get('status') || '',
        limit: url.searchParams.get('limit') || undefined
      })
      sendJson(res, 200, { ok: true, count: list.length, pendingCount: state.pending.size, requests: list })
      return
    }
    if (isGet && (pathname === '/v1/bridge/requests/latest' || pathname === '/bridge/requests/latest')) {
      const latest = state.lastId ? state.records.get(state.lastId) : null
      if (!latest) {
        sendJson(res, 404, { ok: false, error: '还没有收到过模型请求' })
        return
      }
      sendJson(res, 200, recordDetail(latest))
      return
    }
    const requestMatch = pathname.match(/^\/(?:v1\/)?bridge\/requests\/([^/]+)$/)
    if (requestMatch && isGet) {
      try {
        const detail = getRequest(decodeURIComponent(requestMatch[1]), { includeRaw: url.searchParams.get('raw') === '1' })
        sendJson(res, 200, detail)
      } catch (error) {
        sendJson(res, error.statusCode || 500, { ok: false, error: String(error && error.message || error) })
      }
      return
    }
    const replyMatch = pathname.match(/^\/(?:v1\/)?bridge\/requests\/([^/]+)\/reply$/)
    if (replyMatch && req.method === 'POST') {
      const id = decodeURIComponent(replyMatch[1])
      try {
        const buffer = await readRequestBody(req)
        const raw = buffer.toString('utf8')
        let payload = {}
        const contentType = clean(req.headers['content-type']).toLowerCase()
        if (contentType.includes('application/json') || raw.trim().startsWith('{')) {
          try { payload = JSON.parse(raw) } catch { throw Object.assign(new Error('回复体不是合法 JSON（可直接发纯文本，或发 {"content":"..."}）'), { statusCode: 400 }) }
        } else {
          payload = { content: raw }
        }
        const content = payload.content !== undefined ? payload.content : payload.text
        const result = deliverReply(id, { content, reasoning: payload.reasoning, source: 'http' })
        sendJson(res, 200, result)
      } catch (error) {
        sendJson(res, error.statusCode || 500, { ok: false, error: String(error && error.message || error) })
      }
      return
    }
    if ((pathname === '/v1/bridge/reply' || pathname === '/bridge/reply') && req.method === 'POST') {
      try {
        const buffer = await readRequestBody(req)
        const payload = JSON.parse(buffer.toString('utf8') || '{}')
        let id = trim(payload.id)
        if (!id && state.pending.size === 1) id = firstPendingRecord().id
        if (!id) throw Object.assign(new Error('需要 id（仅当只有一个待回复请求时可省略）'), { statusCode: 400 })
        const content = payload.content !== undefined ? payload.content : payload.text
        const result = deliverReply(id, { content, reasoning: payload.reasoning, source: 'http' })
        sendJson(res, 200, result)
      } catch (error) {
        sendJson(res, error.statusCode || 500, { ok: false, error: String(error && error.message || error) })
      }
      return
    }
    if (isGet && (pathname === '/v1/bridge/wait' || pathname === '/bridge/wait')) {
      const timeoutParam = url.searchParams.get('timeoutMs')
      const record = await waitForNextRequest(timeoutParam || 30000)
      if (!record) {
        sendJson(res, 200, { ok: true, request: null })
        return
      }
      sendJson(res, 200, { ok: true, request: recordDetail(record) })
      return
    }
    sendJson(res, 404, { ok: false, error: `未知接口：${req.method} ${pathname}` })
  }

  function start() {
    if (state.server) return Promise.resolve(state)
    fs.mkdirSync(state.requestsDir, { recursive: true })
    fs.mkdirSync(state.repliesDir, { recursive: true })
    fs.mkdirSync(state.responsesDir, { recursive: true })
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        Promise.resolve()
          .then(() => handleHttp(req, res))
          .catch(error => {
            state.logger?.warn?.('[llm-server] 请求处理异常：' + String(error && error.stack || error))
            if (!res.writableEnded) {
              try { sendOpenAIError(res, 500, String(error && error.message || error), 'server_error') } catch {}
            }
          })
      })
      state.server = server
      const onStartupError = error => {
        state.server = null
        state.startError = String(error && error.message || error)
        if (error && error.code === 'EADDRINUSE') {
          reject(new Error(`端口 ${state.port} 已被占用；可设置环境变量 DSH_PLAY_BRIDGE_LLM_PORT 换端口，或先停掉占用进程`))
        } else {
          reject(error)
        }
      }
      server.once('error', onStartupError)
      server.listen(state.port, state.host, () => {
        server.removeListener('error', onStartupError)
        server.on('error', error => {
          state.logger?.warn?.('[llm-server] 服务器错误：' + String(error && error.message || error))
        })
        const address = server.address()
        state.port = address && typeof address === 'object' ? address.port : state.port
        state.startedAtMs = Date.now()
        state.startedAt = new Date(state.startedAtMs).toISOString()
        state.startError = ''
        state.replyTimer = setInterval(checkReplyFiles, REPLY_POLL_MS)
        state.replyTimer.unref?.()
        writePendingSummary()
        try {
          fs.writeFileSync(path.join(state.dataDir, 'server.json'), JSON.stringify({
            pid: process.pid,
            host: state.host,
            port: state.port,
            baseURL: `http://${state.host}:${state.port}/v1`,
            model: state.modelId,
            dataDir: state.dataDir,
            startedAt: state.startedAt,
            version: BRIDGE_VERSION
          }, null, 2), 'utf8')
        } catch {}
        resolve(state)
      })
    })
  }

  function stop() {
    if (state.replyTimer) {
      clearInterval(state.replyTimer)
      state.replyTimer = null
    }
    for (const waiter of [...state.waiters]) {
      if (waiter.timer) clearTimeout(waiter.timer)
      waiter.resolve(null)
    }
    state.waiters.clear()
    for (const entry of [...state.pending.values()]) {
      const record = entry.record
      if (record.status === 'waiting') {
        record.status = 'stopped'
        record.stoppedAt = new Date().toISOString()
      }
      entry.finish({ timeout: true, stopped: true })
      try { persistRecord(record) } catch {}
    }
    try { fs.rmSync(path.join(state.dataDir, 'server.json'), { force: true }) } catch {}
    const server = state.server
    state.server = null
    if (!server) return Promise.resolve()
    return new Promise(resolve => {
      server.close(() => resolve())
      server.closeIdleConnections?.()
      // 兜底：避免残留的连接让 stop 永远不返回
      setTimeout(() => {
        server.closeAllConnections?.()
        resolve()
      }, 500).unref?.()
    })
  }

  return {
    start,
    stop,
    status,
    listRequests,
    getRequest,
    reply: deliverReply,
    waitForNextRequest,
    get dataDir() { return state.dataDir },
    get port() { return state.port },
    get host() { return state.host },
    get modelId() { return state.modelId },
    get timeoutMs() { return state.timeoutMs },
    get baseURL() { return `http://${state.host}:${state.port}/v1` },
    get running() { return state.server !== null }
  }
}

// 直接 `node lib/llm-server.js` 时的独立运行入口。
const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : ''
let isMain = false
try {
  isMain = invokedPath !== '' && pathToFileURL(invokedPath).href.toLowerCase() === import.meta.url.toLowerCase()
} catch {
  isMain = false
}

if (isMain) {
  const server = createLlmBridgeServer()
  server.start().then(() => {
    const st = server.status()
    console.log('============================================================')
    console.log('陪玩控制桥 · 外部 Agent 模型桥已启动')
    console.log('============================================================')
    console.log(`Base URL   : ${st.baseURL}`)
    console.log(`模型 ID    : ${st.model}`)
    console.log(`请求目录   : ${st.requestsDir}`)
    console.log(`最新请求   : ${path.join(st.requestsDir, 'latest.txt')}`)
    console.log(`待处理列表 : ${path.join(st.requestsDir, 'pending.txt')}`)
    console.log(`回复目录   : ${st.repliesDir}`)
    console.log(`状态接口   : ${st.endpoints.bridgeStatus}`)
    console.log(`长轮询接口 : ${st.endpoints.bridgeWait}?timeoutMs=30000`)
    console.log(`等待超时   : ${Math.round(st.timeoutMs / 1000)} 秒`)
    console.log('------------------------------------------------------------')
    console.log('在 DSH 里把 OpenAI 兼容模型指向 Base URL 即可。按 Ctrl+C 停止。')
  }).catch(error => {
    console.error('[llm-server] 启动失败：' + String(error && error.message || error))
    process.exitCode = 1
  })
  const shutdown = () => {
    server.stop().finally(() => process.exit(0))
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

export default createLlmBridgeServer
