// 陪玩控制桥（前端侧）
// 职责：轮询宿主队列，把拿到的文字塞进输入框（只填不发），或按 submit 模式排队发送。
// 只使用 Tavern 官方插件 API：tavernUi.callHost / tavernUi.setInput / tavernUi.submitInput。

window.__ModuleLoader__.load({
  id: 'dsh-play-bridge',
  factory() {
    const plugin = 'dsh-play-bridge'
    const FAST_MS = 1200
    const SLOW_MS = 5000

    return {
      name: plugin,
      inject: ['tavernUi'],
      apply(ctx) {
        const ui = ctx.tavernUi
        if (!ui || typeof ui.callHost !== 'function') {
          console.warn('[陪玩控制桥] 宿主未提供 callHost，桥不启动')
          return
        }
        if (typeof ui.setInput !== 'function') {
          console.warn('[陪玩控制桥] 当前 Tavern 不支持 setInput，桥不启动')
          return
        }

        let disposed = false
        let busy = false
        let timer = null
        let failures = 0

        const slow = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'

        // 只读回读：草稿存在 localStorage 的 dsh.conversation.<sessionId> 里，
        // 用来证明「字确实进了输入框」，不依赖肉眼。读不到就返回 null，不影响主流程。
        const readBack = gameId => {
          try {
            if (typeof localStorage === 'undefined') return null
            const prefix = 'dsh.conversation'
            const exact = prefix + '.' + gameId
            let raw = localStorage.getItem(exact)
            if (raw === null) {
              for (let i = 0; i < localStorage.length; i += 1) {
                const key = localStorage.key(i)
                if (key && key.indexOf(prefix) === 0 && key.lastIndexOf(gameId) >= 0) {
                  raw = localStorage.getItem(key)
                  break
                }
              }
            }
            if (!raw) return null
            const parsed = JSON.parse(raw)
            const draft = parsed && parsed.draft
            const text = draft && typeof draft.text === 'string' ? draft.text : ''
            return { length: text.length, preview: text.slice(0, 40) }
          } catch {
            return null
          }
        }

        const applyItem = async item => {
          if (!item || typeof item.text !== 'string' || !item.gameId) throw new Error('指令缺少 gameId 或 text')
          if (item.mode === 'submit') {
            if (typeof ui.submitInput !== 'function') throw new Error('当前 Tavern 不支持 submitInput')
            const result = await ui.submitInput({ gameId: item.gameId, text: item.text })
            if (!result || result.submitted !== true) throw new Error('排队发送未成功')
            return { submitted: true }
          }
          ui.setInput({ gameId: item.gameId, text: item.text })
          // 持久化是异步的，给它一拍再回读
          await new Promise(resolve => setTimeout(resolve, 80))
          return { readBack: readBack(item.gameId) }
        }

        const tick = async () => {
          if (disposed || busy) return
          busy = true
          try {
            const reply = await ui.callHost(plugin + '/poll', {})
            failures = 0
            const pending = Array.isArray(reply?.pending) ? reply.pending : []
            for (const item of pending) {
              if (disposed) return
              try {
                const outcome = await applyItem(item)
                await ui.callHost(plugin + '/ack', {
                  id: item.id,
                  ok: true,
                  readBack: outcome && outcome.readBack ? outcome.readBack : null
                })
              } catch (error) {
                const message = String(error && error.message || error).slice(0, 300)
                console.warn('[陪玩控制桥] 指令执行失败：' + message)
                try { await ui.callHost(plugin + '/ack', { id: item.id, ok: false, error: message }) } catch {}
              }
            }
          } catch (error) {
            failures += 1
            if (failures === 1) console.warn('[陪玩控制桥] 轮询失败：' + String(error && error.message || error))
          } finally {
            busy = false
            schedule()
          }
        }

        const schedule = () => {
          if (disposed) return
          if (timer) clearTimeout(timer)
          const delay = slow() || failures >= 3 ? SLOW_MS : FAST_MS
          timer = setTimeout(() => { void tick() }, delay)
        }

        ctx.effect(() => {
          const onVisible = () => { if (!slow()) schedule() }
          if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
          schedule()
          return () => {
            disposed = true
            if (timer) clearTimeout(timer)
            if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
          }
        })
      }
    }
  }
})