// Checks appearance switching, input, pausing and re-creation in a real browser. Independent checks run in parallel on separate pages
import { chromium } from 'playwright-core'
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--js-flags=--expose-gc'],
})
const url = process.env.URL ?? 'http://localhost:5232/'
let failed = 0
async function page(query, body, options = {}) {
  // The scene is 420 px high. The strip with the links takes the other 36
  const p = await browser.newPage({ viewport: { width: 640, height: 456 }, ...options }),
    errors = []
  p.on('console', (m) => ['error', 'warning'].includes(m.type()) && errors.push(m.text().slice(0, 400)))
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(`${url}?${query}`)
  await p.waitForFunction(() => globalThis.ready, null, { timeout: 25000 })
  const r = await body(p)
  await p.close()
  return { r, errors }
}
const report = (name, ok, detail = '') => {
  if (!ok) failed++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`)
}
const go = `const go = (sec) => { for (let t = 0; t < sec - 1e-6; t += 1 / 60) viewer.tick(1 / 60) };`

await Promise.all([
  page('auto&still&flock=5', async (p) => {
    // Without drawing. The scene must reach the huddle by way of the icicle, and the bird must be free again afterward
    return p.evaluate(`(async () => { const v = viewer, s = v.enaga; v.playOpening(); let hovered = false, t = 0
      for (; t < 60 && v.flock.mode !== 'huddle'; t += 1 / 60) { v.advance(1 / 60, true); hovered ||= !!s.flight.hover?.near }
      const gathered = v.flock.mode === 'huddle'; v.huddle(false); v.playOpening(); for (let i = 0; i < 60; i++) v.advance(1 / 60, true); s.play('Hop'); v.advance(1 / 60, true)
      return { hovered, gathered, t, free: s.behavior.enabled } })()`)
  }).then(({ r }) =>
    report(
      'the opening scene plays through to the huddle, and the bird is free again when it ends or is cut short',
      r.hovered && r.gathered && r.free,
      `${r.t.toFixed(1)} s`,
    ),
  ),

  page('still', async (p) => {
    // Switch through 4 quality levels, 4 view modes, 6 plumages and the times of day, and look for shader errors
    return p.evaluate(`(async () => { ${go} const v = viewer; for (const q of ['ultra', 'medium', 'low', 'high']) { v.setQuality(q); go(0.05) } for (const l of ['skeleton', 'muscle', 'feather', 'final']) { v.setLayer(l); go(0.05) }
      for (const n of ['fresh', 'spring', 'snowball', 'juvenile', 'wet', 'winter']) { v.setPlumage(n); go(0.05) } for (const h of [6, 12, 18]) { v.light.hour = h; v.relight(); go(0.03) } v.setWireframe(true); go(0.05); v.setWireframe(false); v.stage.show('forest', false); v.relight(); go(0.05); v.flock.resize(3); v.huddle(true); go(1); return true })()`)
  }).then(({ errors }) => report('switching quality, view mode, plumage and light causes no errors', !errors.length, errors.join(' / '))),

  page('still', async (p) => {
    // Move the camera away and back, then rock it around a threshold
    return p.evaluate(`(async () => { ${go} const v = viewer, s = v.enaga, seen = []; const at = (d) => { v.orbit.wantDistance = d; v.orbit.jump(); v.orbit.update(0); v.tick(1/60); return s.model.detail }
      for (const d of [0.3, 0.9, 1.8, 5, 1.8, 0.9, 0.3]) seen.push(at(d)); let flips = 0, last = at(0.88); for (let i = 0; i < 40; i++) { const x = at(0.88 + 0.08 * (i % 2)); if (x !== last) flips++; last = x }
      return { seen, flips } })()`)
  }).then(({ r }) =>
    report(
      'detail changes with distance and does not flip back and forth at the threshold',
      r.seen[0] === 'high' && r.seen[3] === 'low' && r.seen[6] === 'high' && r.flips <= 1,
      `${r.seen.join(' → ')}, switches at the threshold: ${r.flips}`,
    ),
  ),

  page('still', async (p) => {
    // Nothing advances while paused, and the position does not jump on resume
    return p.evaluate(
      `(async () => { ${go} const v = viewer, s = v.enaga; s.play('ShortFlight'); go(0.5); const a = s.loco.pos.clone(), n = s.time; v.paused = true; go(1); const still = s.loco.pos.distanceTo(a), dt = s.time - n; v.paused = false; v.tick(1/60); return { still, dt, jump: s.loco.pos.distanceTo(a), speed: s.loco.vel.length() } })()`,
    )
  }).then(({ r }) =>
    report(
      'pausing stops the bird, and resuming does not make it jump',
      r.still === 0 && r.dt === 0 && r.jump < r.speed / 60 + 0.002,
      `moved ${(r.jump * 1000).toFixed(1)} mm in the first frame after resuming, speed ${r.speed.toFixed(2)} m/s`,
    ),
  ),

  page('still', async (p) => {
    // Real key input. W moves the bird away from the camera, the camera does not rotate, and losing focus stops the bird
    await p.keyboard.down('w')
    const a = await p.evaluate(
      `(() => { ${go} const v = viewer; v.putOn(null); v.orbit.wantYaw = v.orbit.yaw = 0.9; const p = v.enaga.loco.pos.clone(); go(1.6); const d = v.enaga.loco.pos.clone().sub(p); return { along: (-Math.sin(0.9) * d.x - Math.cos(0.9) * d.z), far: d.length(), yaw: v.orbit.yaw } })()`,
    )
    const b = await p.evaluate(
      `(() => { ${go} const v = viewer; dispatchEvent(new Event('blur')); go(0.8); const p = v.enaga.loco.pos.clone(); go(1); return v.enaga.loco.pos.distanceTo(p) })()`,
    )
    await p.keyboard.up('w')
    return { ...a, after: b }
  }).then(({ r }) =>
    report(
      'W hops away from the camera, the camera does not rotate, and losing focus stops the bird',
      r.along / r.far > 0.95 && r.far > 0.1 && Math.abs(r.yaw - 0.9) < 1e-6 && r.after < 0.004,
      `distance ${(r.far * 1000).toFixed(0)} mm, after losing focus ${(r.after * 1000).toFixed(1)} mm`,
    ),
  ),

  page('still', async (p) => {
    // A short press of Space gives one hop only, and a long press gives a takeoff only
    const press = async (ms) => {
      await p.evaluate(
        `(() => { viewer.reset(); viewer.putOn(null); globalThis.log = []; globalThis.off?.(); globalThis.off = viewer.enaga.on((e) => ['hop', 'takeoff'].includes(e.type) && log.push(e.type)) })()`,
      )
      await p.keyboard.down('Space')
      const dip = await p.evaluate(
        `(() => { ${go} const y = viewer.enaga.loco.pos.y; go(${ms / 1000}); return (y - viewer.enaga.loco.pos.y) * 1000 })()`,
      )
      await p.keyboard.up('Space')
      return { dip, log: await p.evaluate(`(() => { ${go} go(0.6); return log })()`) }
    }
    return { short: await press(120), long: await press(420) }
  }).then(({ r }) =>
    report(
      'Space does only one thing: a short press hops, a long press takes off',
      r.short.log.join() === 'hop' && r.long.log.join() === 'takeoff' && r.short.dip > 1.4,
      `short press: ${r.short.log} (crouch ${r.short.dip.toFixed(1)} mm), long press: ${r.long.log}`,
    ),
  ),

  page('still', async (p) => {
    // Creating and disposing repeatedly does not add GPU resources or event listeners
    return p.evaluate(`(async () => { ${go} const v = viewer, { Enaga } = await import('/src/enaga/Enaga.ts'), mem = () => ({ ...v.renderer.info.memory, programs: v.renderer.info.programs.length }); go(0.1); const list = [];
      for (let i = 0; i < 6; i++) { const s = new Enaga({ quality: 'medium' }); s.prepare(v.renderer); v.scene.add(s.object); s.play('Hop'); for (let k = 0; k < 20; k++) { s.update(1 / 60); v.render() } s.dispose(); v.render(); list.push(mem()) } return list })()`)
  }).then(({ r }) => {
    const a = r[1],
      b = r[5]
    report(
      'creating and disposing repeatedly does not add resources',
      a.geometries === b.geometries && a.textures === b.textures && a.programs === b.programs,
      `geometries ${a.geometries} → ${b.geometries}, textures ${a.textures} → ${b.textures}, programs ${a.programs} → ${b.programs}`,
    )
  }),

  page(
    'still',
    async (p) => {
      // A phone in portrait. Real touches, sent through the browser, with one finger on the pad and another on a button
      const cdp = await p.context().newCDPSession(p),
        touch = (type, ...points) =>
          cdp.send('Input.dispatchTouchEvent', {
            type,
            touchPoints: points.map(([x, y, id]) => ({ x: Math.round(x), y: Math.round(y), id })),
          }),
        middle = (selector) =>
          p.evaluate((q) => {
            const r = document.querySelector(q).getBoundingClientRect()
            return [r.x + r.width / 2, r.y + r.height / 2]
          }, selector),
        run = (sec) => p.evaluate(`(() => { ${go} go(${sec}) })()`),
        at = () => p.evaluate('viewer.enaga.loco.pos.toArray()'),
        shown = (q) => p.evaluate((q) => !!document.querySelector(q).getBoundingClientRect().width, q)
      const start = { closed: !(await shown('.panel')), pad: (await shown('.pad')) && (await shown('.links')) }
      await p.evaluate(
        `viewer.putOn(null); globalThis.log = []; viewer.enaga.on((e) => ['hop', 'takeoff'].includes(e.type) && log.push(e.type)); 0`,
      )
      const [x, y] = await middle('.stick'),
        [jx, jy] = await middle('.pad .jump'),
        from = await at()
      await touch('touchStart', [x, y, 1])
      await touch('touchMove', [x, y - 50, 1])
      await run(1.5)
      const to = await at(),
        hops = await p.evaluate('log.length')
      // Hold Jump with a second finger while the first keeps steering
      await touch('touchStart', [x, y - 50, 1], [jx, jy, 2])
      await run(1)
      const flying = await p.evaluate(`[viewer.enaga.loco.mode, document.querySelector('.pad .slow').hidden].join()`)
      await touch('touchEnd')
      await run(0.2)
      const idle = await p.evaluate('viewer.controller.stick.length()')
      // A button at the top, pressed while the other thumb stays on the pad
      const [vx, vy] = await middle('.quick button:nth-child(3)'),
        view = await p.evaluate('viewer.view')
      await touch('touchStart', [x, y, 1])
      await touch('touchStart', [x, y, 1], [vx, vy, 2])
      await touch('touchEnd', [vx, vy, 2])
      const next = await p.evaluate('viewer.view')
      await touch('touchEnd')
      // Hide everything, then bring it back with a tap
      await p.locator('.quick button').last().tap()
      const hidden = !(await shown('.pad')) && !(await shown('.links'))
      await p.touchscreen.tap(195, 300)
      const back = await shown('.pad')
      // Open the settings. The bird moves up into the free part of the screen
      await p.locator('.quick button').first().tap()
      await run(0.1)
      const bird = await p.evaluate(
        `(() => { viewer.render(); return (1 - viewer.orbit.target.clone().project(viewer.camera).y) / 2 * viewer.root.clientHeight })()`,
      )
      return {
        ...start,
        moved: Math.hypot(to[0] - from[0], to[2] - from[2]),
        hops,
        flying,
        idle,
        hidden,
        back,
        open: await shown('.panel'),
        bird,
      }
    },
    { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
  ).then(({ r, errors }) =>
    report(
      'on a phone, the pad and buttons work together, and settings make room for the bird',
      !errors.length &&
        r.closed &&
        r.pad &&
        r.moved > 0.3 &&
        r.hops >= 4 &&
        r.flying === 'flight,false' &&
        !r.idle &&
        r.hidden &&
        r.back &&
        r.open &&
        r.bird < 300,
      `moved ${(r.moved * 1000).toFixed(0)} mm in ${r.hops} hops, then ${r.flying}, bird at ${r.bird.toFixed(0)} px of 844 ${errors.join(' / ')}`,
    ),
  ),
])
await browser.close()
process.exit(failed ? 1 : 0)
