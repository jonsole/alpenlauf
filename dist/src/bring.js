// Fetches a file the game cannot do without. A phone's connection drops now and then, so it
// tries again, and gives up on an answer that has stopped arriving.
export async function bring(url, { tries = 3, stall = 15000, pause = 700, get = fetch } = {}) {
  let last
  for (let k = 0; k < tries; k++) {
    if (k) await new Promise((r) => setTimeout(r, pause * k))
    const stop = new AbortController()
    let timer
    const alive = () => {
      clearTimeout(timer)
      timer = setTimeout(() => stop.abort(new Error('It stopped arriving')), stall)
    }
    try {
      alive()
      const r = await get(url, { signal: stop.signal, cache: k ? 'reload' : 'default' })
      if (!r.ok) throw Object.assign(new Error('Answer ' + r.status), { final: r.status === 404 || r.status === 403 })
      const parts = []
      let size = 0
      for (const reader = r.body.getReader(); ; ) {
        const { done, value } = await reader.read()
        if (done) break
        alive()
        parts.push(value)
        size += value.length
      }
      const all = new Uint8Array(size)
      let at = 0
      for (const p of parts) {
        all.set(p, at)
        at += p.length
      }
      return all.buffer
    } catch (e) {
      last = e
      if (e.final) break
    } finally {
      clearTimeout(timer)
    }
  }
  throw Object.assign(new Error(`Could not load ${url.split('/').pop()}: ${last?.message}`), { missing: url.split('/').pop() })
}
