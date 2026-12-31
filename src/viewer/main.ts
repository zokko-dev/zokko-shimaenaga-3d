import './style.css'
import { QUALITY, type Quality } from '../enaga/EnagaConfig.ts'
import { lang } from './i18n.ts'
import { Panel } from './Panel.ts'
import { EnagaViewer } from './EnagaViewer.ts'

document.documentElement.lang = lang
const q = new URLSearchParams(location.search),
  asked = q.get('quality') ?? '',
  viewer = new EnagaViewer(document.querySelector<HTMLElement>('#app')!, {
    quality: Object.hasOwn(QUALITY, asked) ? (asked as Quality) : 'high',
    seed: +(q.get('seed') ?? 20),
    // The birds live on their own from the start. ?still keeps them waiting, for tests and screenshots
    autonomous: q.has('auto') || !q.has('still'),
    flock: +(q.get('flock') ?? (q.has('still') ? 0 : 5)),
  }),
  panel = new Panel(viewer)
if (q.has('clean')) panel.clean(true, false)
if (!q.has('still')) viewer.start()
Object.assign(globalThis, { viewer, ready: true })
performance.mark('ready')
if (import.meta.env.DEV)
  void Promise.all([import('./Export.ts'), import('../enaga/EnagaExport.ts'), import('./Stage.ts')]).then(([a, b, c]) =>
    Object.assign(globalThis, { glb: { ...a, ...b, ...c } }),
  )
