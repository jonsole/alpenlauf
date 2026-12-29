// Loading over a bad connection.
import assert from 'node:assert/strict'
import { bring } from '../dist/src/bring.js'

const body = (chunks, hang) => ({ ok: true, status: 200, body: new ReadableStream({ start(c) {
  for (const x of chunks) c.enqueue(new Uint8Array(x))
  if (!hang) c.close()
} }) })
const from = (...answers) => {
  const get = async (url, { signal }) => {
    const a = answers[get.asked++] ?? answers.at(-1)
    if (a instanceof Error) throw a
    // A real request ends when it is called off.
    if (a.hang) {
      const { body: b } = body(a.hang, true), reader = b.getReader()
      return { ok: true, status: 200, body: { getReader: () => ({ read: () => Promise.race([reader.read(), new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason)))]) }) } }
    }
    return a
  }
  get.asked = 0
  return get
}
const fast = { pause: 1, stall: 40 }, bytes = (b) => [...new Uint8Array(b)]

let get = from(body([[1, 2], [3]]))
assert.deepEqual(bytes(await bring('./world/a.bin', { ...fast, get })), [1, 2, 3])
get = from(new TypeError('Failed to fetch'), { ok: false, status: 503 }, body([[7]]))
assert.deepEqual(bytes(await bring('./world/a.bin', { ...fast, get })), [7])
assert.equal(get.asked, 3)
get = from({ hang: [[1]] }, body([[1], [2]]))
assert.deepEqual(bytes(await bring('./world/a.bin', { ...fast, get })), [1, 2], 'an answer that stops is asked for again')
get = from({ ok: false, status: 404 })
await assert.rejects(bring('./world/a.bin', { ...fast, get }), (e) => e.missing === 'a.bin' && /404/.test(e.message))
assert.equal(get.asked, 1, 'a file that is not there is not asked for again')
get = from(new TypeError('Failed to fetch'))
await assert.rejects(bring('./world/a.bin', { ...fast, get }), /a\.bin/)
assert.equal(get.asked, 3)
console.log('Loading: all checks passed')
