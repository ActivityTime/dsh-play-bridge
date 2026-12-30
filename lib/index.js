// 陪玩控制桥（宿主侧）
// 职责：给外部 AI 一个稳定的入口，把"要填进输入框的文字"排进队列；
// 前端侧（client.js）轮询取走并调用 tavernUi.setInput（只填不发）或 submitInput（填并排队发送）。
// 另外内置一个 OpenAI 兼容的「外部 Agent 模型桥」HTTP 服务（lib/llm-server.js），
// 让 DSHT 可以把外部 Agent 当成一个可用模型：请求落盘成文本，外部 Agent 回复后原样返回。
// 不读写存档、不触发模型（submit 只是排队，真正生成仍由玩家按发送/队列机制决定）。

import { createLlmBridgeServer, DEFAULT_PORT as DEFAULT_LLM_PORT, DEFAULT_MODEL_ID } from './llm-server.js'

export const name = 'dsh-play-bridge'
export const inject = ['tavern']

const VERSION = '0.5.0'
const MAX_PENDING = 20
const MAX_TEXT = 20000
const TTL_MS = 120000
const MAX_TRIES = 3
const LOG_LIMIT = 40

const clean = value => (typeof value === 'string' ? value : '')
const now = () => Date.now()

function boxOf(boxes, gameId) {
  let box = boxes.get(gameId)
  if (!box) {
    box = { seq: 0, items: new Map(), log: [] }
    boxes.set(gameId, box)
  }
  return box
}

function requireGameId(value) {
  const gameId = clean(value).trim()
  if (!gameId) throw new Error('gameId 必须是非空字符串（传会话 ID，如 session-xxxx）')
  return gameId
}

function pushCommand(boxes, gameId, text, mode) {
  const body = clean(text)
  // mode='set' 且传空字符串 => 清空输入框草稿；其余空内容一律拒绝
  const clearing = mode === 'set' && body === ''
  if (!body.trim() && !clearing) {
    throw new Error("text 不能为空（mode='submit' 时必须有内容；清空草稿请显式传空字符串 + mode='set'）")
  }
  if (body.length > MAX_TEXT) throw new Error(`text 不能超过 ${MAX_TEXT} 字`)
  if (mode !== 'set' && mode !== 'submit') throw new Error("mode 只能是 'set'（只填不发）或 'submit'（填并排队发送）")
  const box = boxOf(boxes, gameId)
  const live = [...box.items.values()].filter(item => !item.done)
  if (live.length >= MAX_PENDING) throw new Error(`待处理指令已达上限 ${MAX_PENDING} 条，请先让前端消化或清空`)
  box.seq += 1
  const item = { id: `${gameId}#${box.seq}`, seq: box.seq, gameId, mode, text: body, at: now(), tries: 0, error: '' }
  box.items.set(item.id, item)
  return item
}

function sweep(boxes) {
  const dropped = []
  for (const [key, box] of boxes) {
    for (const [id, item] of box.items) {
      if (item.done) { box.items.delete(id); continue }
      if (now() - item.at > TTL_MS || item.tries >= MAX_TRIES) {
        box.items.delete(id)
        dropped.push({ ...item, done: true })
        box.log.push({ at: now(), id, mode: item.mode, ok: false, error: item.error || '超时或重试次数用尽' })
        if (box.log.length > LOG_LIMIT) box.log.splice(0, box.log.length - LOG_LIMIT)
      }
    }
    if (!box.items.size && !box.log.length) boxes.delete(key)
  }
  return dropped
}

export function apply(ctx) {
  const { tavern } = ctx
  const boxes = new Map()

  // 内置 LLM 模型桥（OpenAI 兼容 HTTP 服务）：宿主加载时自动启动，也可用 llm-start / llm-stop 控制。
  let llm = null
  let llmStarting = null
  let llmStartError = ''

  const llmNotRunning = () => {
    const error = new Error(
      'LLM 模型桥未运行' + (llmStartError ? `（上次启动失败：${llmStartError}）` : '')
      + '；可调用 dsh-play-bridge/llm-start，或在插件目录运行 node lib/llm-server.js'
    )
    error.statusCode = 503
    return error
  }

  const llmStatus = () => {
    if (!llm) {
      return {
        ok: true,
        running: false,
        starting: llmStarting !== null,
        error: llmStartError,
        defaultPort: DEFAULT_LLM_PORT,
        model: DEFAULT_MODEL_ID,
        hint: '模型桥未启动：重启 DSHT 会自动启动，或调用 dsh-play-bridge/llm-start / 在插件目录运行 node lib/llm-server.js'
      }
    }
    const st = llm.status()
    return { ...st, starting: false, error: llmStartError }
  }

  const ensureLlm = async (options = {}) => {
    if (llm) return llm
    if (llmStarting) return llmStarting
    llmStarting = (async () => {
      const serverOptions = {}
      if (options && options.port !== undefined && options.port !== null && options.port !== '') {
        const port = Number(options.port)
        if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('port 必须是 0-65535 的整数')
        serverOptions.port = port
      }
      if (options && options.timeoutMs !== undefined && options.timeoutMs !== null && options.timeoutMs !== '') {
        const timeoutMs = Number(options.timeoutMs)
        if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error('timeoutMs 必须是正数')
        serverOptions.timeoutMs = timeoutMs
      }
      if (options && typeof options.dataDir === 'string' && options.dataDir.trim()) serverOptions.dataDir = options.dataDir.trim()
      const server = createLlmBridgeServer(serverOptions)
      await server.start()
      llm = server
      llmStartError = ''
      return server
    })().catch(error => {
      llmStartError = String(error && error.message || error)
      throw error
    }).finally(() => { llmStarting = null })
    return llmStarting
  }

  const stopLlm = async () => {
    const current = llm
    llm = null
    if (current) {
      try { await current.stop() } catch {}
    }
  }

  tavern.handle(name + '/ping', () => ({ ok: true, name, version: VERSION, at: now() }))

  // 外部 AI / 用户：查看、启停、读取、回复内置 LLM 模型桥
  tavern.handle(name + '/llm-status', () => llmStatus())

  tavern.handle(name + '/llm-start', async ({ port, timeoutMs, dataDir } = {}) => {
    const server = await ensureLlm({ port, timeoutMs, dataDir })
    return { ok: true, ...server.status() }
  })

  tavern.handle(name + '/llm-stop', async () => {
    await stopLlm()
    return { ok: true, running: false }
  })

  tavern.handle(name + '/llm-requests', ({ status, limit, loopId } = {}) => {
    if (!llm) throw llmNotRunning()
    const requests = llm.listRequests({ status, limit, loopId })
    return { ok: true, pendingCount: llm.status().pendingCount, requests }
  })

  tavern.handle(name + '/llm-read', ({ id, raw } = {}) => {
    if (!llm) throw llmNotRunning()
    return llm.getRequest(id, { includeRaw: raw === true || raw === '1' })
  })

  tavern.handle(name + '/llm-wait', async ({ timeoutMs, afterSeq, loopId } = {}) => {
    if (!llm) throw llmNotRunning()
    const record = await llm.waitForNextRequest({ timeoutMs, afterSeq, loopId })
    return {
      ok: true,
      request: record ? llm.getRequest(record.id) : null,
      pendingCount: llm.status().pendingCount
    }
  })

  tavern.handle(name + '/llm-reply', (args = {}) => {
    if (!llm) throw llmNotRunning()
    const {
      id, content, text, reasoning, reasoning_content,
      tool_calls, toolCalls, finish_reason, finishReason,
      waitNext, waitTimeoutMs
    } = args
    const payload = {
      content: content !== undefined ? content : text,
      reasoning: reasoning !== undefined ? reasoning : reasoning_content,
      tool_calls: tool_calls !== undefined ? tool_calls : toolCalls,
      finish_reason: finish_reason !== undefined ? finish_reason : finishReason
    }
    const result = llm.reply(id, payload)
    if (!(result.delivered && (waitNext === true || waitNext === 1 || waitNext === '1' || waitNext === 'true'))) {
      return result
    }
    let afterSeq
    try { afterSeq = llm.getRequest(id).seq } catch {}
    return llm.waitForNextRequest({ timeoutMs: waitTimeoutMs, afterSeq }).then(next => ({
      ...result,
      next: next ? llm.getRequest(next.id) : null,
      nextPendingCount: llm.status().pendingCount
    }))
  })

  // 外部 AI：把文字排进输入框队列（默认只填不发）
  tavern.handle(name + '/set-draft', ({ gameId, text, mode } = {}) => {
    const id = requireGameId(gameId)
    const item = pushCommand(boxes, id, text, mode === undefined ? 'set' : mode)
    return { queued: true, id: item.id, mode: item.mode, length: item.text.length, at: item.at }
  })

  // 前端：取走待处理指令（不传 gameId 则返回全部）
  tavern.handle(name + '/poll', ({ gameId } = {}) => {
    sweep(boxes)
    const wanted = clean(gameId).trim()
    const pending = []
    for (const [id, box] of boxes) {
      if (wanted && id !== wanted) continue
      for (const item of box.items.values()) {
        if (item.done) continue
        pending.push({ id: item.id, gameId: item.gameId, mode: item.mode, text: item.text, tries: item.tries })
      }
    }
    pending.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    return { pending, serverTime: now() }
  })

  // 前端：回执
  tavern.handle(name + '/ack', ({ id, ok, error, readBack } = {}) => {
    const key = clean(id).trim()
    if (!key) throw new Error('ack 需要 id')
    const at = key.lastIndexOf('#')
    const gameId = at > 0 ? key.slice(0, at) : ''
    const box = boxes.get(gameId)
    const item = box?.items.get(key)
    if (!item) return { acked: false, reason: '指令不存在或已过期' }
    const echo = readBack && typeof readBack === 'object'
      ? { length: Number(readBack.length) || 0, preview: clean(readBack.preview).slice(0, 40) }
      : null
    if (ok) {
      item.done = true
      box.items.delete(key)
      box.log.push({ at: now(), id: key, mode: item.mode, ok: true, error: '', readBack: echo })
      if (box.log.length > LOG_LIMIT) box.log.splice(0, box.log.length - LOG_LIMIT)
      return { acked: true, readBack: echo }
    }
    item.tries += 1
    item.error = clean(error).slice(0, 300)
    if (item.tries >= MAX_TRIES) {
      box.items.delete(key)
      box.log.push({ at: now(), id: key, mode: item.mode, ok: false, error: item.error })
      if (box.log.length > LOG_LIMIT) box.log.splice(0, box.log.length - LOG_LIMIT)
      return { acked: true, dropped: true, error: item.error }
    }
    return { acked: true, retry: item.tries, error: item.error }
  })

  // 外部 AI：看桥的状态
  tavern.handle(name + '/status', ({ gameId } = {}) => {
    sweep(boxes)
    const wanted = clean(gameId).trim()
    const games = []
    for (const [id, box] of boxes) {
      if (wanted && id !== wanted) continue
      games.push({
        gameId: id,
        pending: [...box.items.values()].map(item => ({ id: item.id, mode: item.mode, tries: item.tries, error: item.error, preview: item.text.slice(0, 60) })),
        recent: box.log.slice(-10)
      })
    }
    return { version: VERSION, games, at: now() }
  })

  // 外部 AI：清空（传 gameId 只清那一局）
  tavern.handle(name + '/clear', ({ gameId } = {}) => {
    const wanted = clean(gameId).trim()
    let removed = 0
    for (const [id, box] of [...boxes]) {
      if (wanted && id !== wanted) continue
      removed += box.items.size
      boxes.delete(id)
    }
    return { cleared: removed }
  })

  // 真实宿主环境（cordis ctx 带 effect/on）自动启动内置模型桥；离线单测的假 ctx 不启动。
  const hasHostLifecycle = typeof ctx.effect === 'function' || typeof ctx.on === 'function'
  if (hasHostLifecycle) {
    const dispose = () => { void stopLlm() }
    if (typeof ctx.effect === 'function') ctx.effect(() => dispose)
    else ctx.on('dispose', dispose)
    if (process.env.DSH_PLAY_BRIDGE_LLM_AUTOSTART !== '0') {
      void ensureLlm().catch(error => {
        console.warn('[陪玩控制桥] 内置 LLM 模型桥启动失败：' + String(error && error.message || error))
      })
    }
  }
}