// How long the graphics card takes for a frame, where the browser tells: some phones do, iPhones
// don't. The answers come a few frames later, and are never waited for.
export class CardTime {
  constructor(gl) {
    this.gl = gl
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2')
    this.open = null
    this.asked = [] // { query, note }
    this.spare = []
  }
  begin() {
    if (!this.ext || this.asked.length > 7) return
    this.open = this.spare.pop() || this.gl.createQuery()
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, this.open)
  }
  end(note) {
    if (!this.open) return
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT)
    this.asked.push({ query: this.open, note })
    this.open = null
  }
  // Every answer that has come in: tell(ms, note).
  read(tell) {
    const { gl, ext, asked, spare } = this
    if (!asked.length) return
    const upset = gl.getParameter(ext.GPU_DISJOINT_EXT) // the clock was disturbed: these say nothing
    while (asked.length && gl.getQueryParameter(asked[0].query, gl.QUERY_RESULT_AVAILABLE)) {
      const { query, note } = asked.shift()
      if (!upset) tell(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6, note)
      spare.push(query)
    }
  }
}
