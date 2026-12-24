// 陪玩控制桥（宿主侧）
// 职责：给外部 AI 一个稳定的入口，把"要填进输入框的文字"排进队列；
// 前端侧（client.js）轮询取走并调用 tavernUi.setInput（只填不发）或 submitInput（填并排队发送）。
// 不读写存档、不触发模型（submit 只是排队，真正生成仍由玩家按发送/队列机制决定）。

export const name = 'dsh-play-bridge'
export const inject = ['tavern']

const VERSION = '0.3.1'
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

  tavern.handle(name + '/ping', () => ({ ok: true, name, version: VERSION, at: now() }))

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
}