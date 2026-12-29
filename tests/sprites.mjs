// Run with page.evaluate on a loaded Low game. Keep each real vertex shader and paint
// every fragment white so an alpha discard cannot hide work done in a screen corner.
export async function spriteCoverage() {
  const T = await import('three')
  const { stage, powder } = window.lauftal, r = stage.renderer
  const find = (attr) => stage.scene.children.find((m) => m.isPoints && m !== powder.mesh && m.geometry.hasAttribute(attr))
  const side = 512, target = new T.WebGLRenderTarget(side, side), pixels = new Uint8Array(side * side * 4)
  const camera = new T.PerspectiveCamera(60, 1, 0.1, 2000)
  const before = r.getRenderTarget(), colour = r.getClearColor(new T.Color()), alpha = r.getClearAlpha()
  const measure = (source, attr, points, ranges) => {
    const { defines, uniforms, vertexShader } = source.material
    const material = new T.ShaderMaterial({
      defines, vertexShader, fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }',
      uniforms: {
        ...uniforms, uTime: { value: 0 }, uNight: { value: 0 }, uSnowfall: { value: 0.1 },
        uPixel: { value: 2 * Math.tan(Math.PI / 6) / side }, uWho: { value: new T.Vector3(0, 0, -6) },
        uDrift: { value: new T.Vector3() }, uWind: { value: new T.Vector3() },
      },
    })
    const g = new T.BufferGeometry(), m = new T.Points(g, material)
    m.frustumCulled = false
    g.setAttribute('position', new T.Float32BufferAttribute(points.flatMap(([z]) => [0, 0, z]), 3))
    g.setAttribute(attr, new T.Float32BufferAttribute(points.flatMap((p) => p.slice(1)), points[0].length - 1))
    try {
      return ranges.map(([first, count]) => {
        g.setDrawRange(first, count)
        r.clear()
        r.render(m, camera)
        r.readRenderTargetPixels(target, 0, 0, side, side, pixels)
        let n = 0
        for (let i = 0; i < pixels.length; i += 4) if (pixels[i]) n++
        return n
      })
    } finally {
      g.dispose()
      material.dispose()
    }
  }
  try {
    r.setRenderTarget(target)
    r.setClearColor(0)
    // An expired cloud behind the camera, one too close to see, and a live control.
    const [expired, faded, visible, combined] = measure(powder.mesh, 'aLook', [
      [10, 2.2, 0, 0, 0], [-1, 2.2, 0.45, 0, 0], [-10, 0.81, 0.45, 0, 0],
    ], [[0, 1], [1, 1], [2, 1], [0, 3]])
    const [flakes] = measure(find('seed'), 'seed', [[0, 0, 0, 0.75, 1]], [[0, 1]])
    const [smoke] = measure(find('aSeed'), 'aSeed', [[-1, 0, 0]], [[0, 1]])
    const [lamps] = measure(find('aLook'), 'aLook', [[-100, 1, 1, 1, 0.5]], [[0, 1]])
    return { expired, faded, visible, combined, flakes, smoke, lamps }
  } finally {
    r.setRenderTarget(before)
    r.setClearColor(colour, alpha)
    target.dispose()
  }
}
