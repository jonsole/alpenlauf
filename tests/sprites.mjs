// Keep the real vertex shaders and count every covered pixel with a white fragment.
export async function spriteCoverage() {
  const T = await import('three'), { renderer, scene } = lauftal.stage, N = 512, points = [], out = {}
  scene.traverse((m) => m.isPoints && points.push(m))
  const pixel = (2 * Math.tan(Math.PI / 6)) / N, camera = new T.PerspectiveCamera(60, 1, 0.1, 5000), target = new T.WebGLRenderTarget(N, N), rgba = new Uint8Array(N * N * 4)
  camera.updateMatrixWorld()
  const look = (name, is, at, attribute, values, uniforms) => {
    const { material } = points.find(is), g = new T.BufferGeometry(), all = new T.Scene(), n = at.length
    g.setAttribute('position', new T.Float32BufferAttribute(at.flat(), 3))
    g.setAttribute(attribute, new T.Float32BufferAttribute(values.flat(), values[0].length))
    const own = { uPixel: pixel, uTime: 0, uWind: new T.Vector3(), ...uniforms }
    const mesh = new T.Points(g, new T.ShaderMaterial({
      uniforms: { ...material.uniforms, ...Object.fromEntries(Object.entries(own).map(([k, value]) => [k, { value }])) },
      vertexShader: material.vertexShader, fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }', depthWrite: false, blending: T.NoBlending,
    }))
    mesh.frustumCulled = false
    all.add(mesh)
    const count = (from, some) => {
      g.setDrawRange(from, some)
      renderer.setRenderTarget(target)
      renderer.setClearColor(0, 1)
      renderer.clear()
      renderer.render(all, camera)
      renderer.readRenderTargetPixels(target, 0, 0, N, N, rgba)
      return rgba.reduce((sum, v, i) => sum + (i % 4 === 0 && v > 127), 0)
    }
    out[name] = { hidden: at.slice(1).map((_, i) => count(i, 1)), shown: count(n - 1, 1), all: count(0, n) }
  }
  const behind = [0, 0, 10], ahead = [0, 0, -10], has = (m, a) => !!m.geometry.attributes[a]
  // A cloud and a grain that are over, and a live cloud too close to the eye.
  look('powder', (m) => m.material.uniforms.uWho, [behind, behind, [0, 0, -1], ahead], 'aLook', [[2, 0, 0, 0.5], [2, 0, 1, 0.5], [2, 0.45, 0, 0.5], [0.9, 0.45, 0, 0.5]], { uWho: new T.Vector3(0, 0, -6) })
  // More flakes than fall in this weather.
  look('flakes', (m) => has(m, 'seed'), [behind, ahead], 'seed', [[0, 0, -1.5 / 26, 0.9], [0, 0, -1.5 / 26, 0.3]], { uSnowfall: 0.5, uDrift: new T.Vector3() })
  // Smoke that is only just leaving the chimney.
  look('smoke', (m) => has(m, 'aSeed'), [behind, [0, -5, -30]], 'aSeed', [[0, 0], [0.3, 0]])
  // Far lamps by day.
  look('lamps', (m) => has(m, 'aLook') && !m.material.uniforms.uWho, [[0, 0, -100], ahead], 'aLook', [[1, 1, 1, 80], [1, 1, 1, 0.5]], { uNight: 0 })
  renderer.setRenderTarget(null)
  return out
}
