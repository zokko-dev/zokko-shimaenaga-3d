# Zokko Shima-enaga 3D

A life-size Shima-enaga (_Aegithalos caudatus japonicus_), the white-headed long-tailed tit of Hokkaido, for the browser. It is built feather by feather from code. In a winter wood it hangs upside down from twigs, hovers at an icicle of maple sap, calls to its flock as they move from tree to tree, and in the cold they press together in a row. There are no model, image or sound files: everything is made when the page opens.

**Play with it now: [zokko-dev.github.io/zokko-shimaenaga-3d](https://zokko-dev.github.io/zokko-shimaenaga-3d/)** (about 0.3 MB)

Based on [Zokko Sparrow 3D](https://github.com/zokko-dev/zokko-sparrow-3d). [日本語](README.ja.md)

![A Shima-enaga on a twig](docs/images/hero.jpg)

|                                                           |                                                             |
| --------------------------------------------------------- | ----------------------------------------------------------- |
| ![The face, with its yellow eyelid](docs/images/face.jpg) | ![Wings and tail spread, from above](docs/images/wings.jpg) |
| ![Hovering at the icicle](docs/images/sap.jpg)            | ![Hanging below a twig](docs/images/hang.jpg)               |

![A flock pressed together on one twig](docs/images/huddle.jpg)

![Crouch, takeoff, downstroke and upstroke](docs/images/flight.jpg)

## Features

- Feathers, not a painted surface: about 7,000 body feathers at standard quality. Flight feathers, coverts, scapulars and tail feathers each have their own bone.
- A graduated tail of 12 feathers, the outer three pairs with white outer vanes and tips. Lengths are based on specimens from Japan and Europe.
- Feeding upside down. The bird swings around the twig, hangs below it and picks at the bark from underneath. Sometimes it holds on with one foot and eats from the other.
- Sap. It flies to the tip of an icicle, hovers, drinks with its tongue and returns to a twig.
- A flock. One bird gives the three-note call and goes, and the others follow. In the row, birds at the cold ends leave and squeeze back into the middle. Steer your bird to another tree and the flock comes along.
- Four calls, computed anew each time. The three-note call and the churr follow published pitch and length, the other two written descriptions. No recordings.
- Six plumages, from the snowball of deep cold to the brown-masked, red-lidded fledgling.
- Final look, skeleton, muscles and feather map.

## Run it

Open [zokko-dev.github.io/zokko-shimaenaga-3d](https://zokko-dev.github.io/zokko-shimaenaga-3d/) in a browser with WebGL 2. Six birds start living on their own. **Play the opening scene** shows the highlights in order.

To run it on your own machine you need Node.js 22.12 or later.

```sh
git clone https://github.com/zokko-dev/zokko-shimaenaga-3d.git
cd zokko-shimaenaga-3d
npm install
npm run dev        # http://localhost:5232/
```

| Key               |                                                                  |
| ----------------- | ---------------------------------------------------------------- |
| W A S D           | Hop. In the air: steer                                           |
| Shift / Ctrl or N | Hurry / careful. In the air: speed up / descend                  |
| Space             | Tap to hop, hold to take off. In the air: climb                  |
| E                 | Fly to the selected spot or a nearby twig                        |
| F                 | Search the bark, hold to hang. On the snow: peck, hold to forage |
| J / I / U         | Hang / drink at the icicle / huddle with the flock, let go       |
| Q / X             | Call / alert, hold for the alarm call                            |
| G R T C Z B       | Preen, stretch, shake, fluff up, sleep, bathe                    |
| V / H             | Change the view / hide the interface                             |

`?flock=8` sets the number of companions, `?quality=ultra` (`high`, `medium`, `low`) the quality, and `?seed=5` the random seed.

## Use it in your own scene

Copy `src/enaga` into a TypeScript project that uses three.js r188. It does not depend on the viewer. The files import each other with their `.ts` endings, so turn on `allowImportingTsExtensions` in `tsconfig.json`, and leave `erasableSyntaxOnly` off.

```ts
import { Enaga, EnagaFlock } from './enaga/index.ts'

const lead = new Enaga({ world, quality: 'high', seed: 1, autonomous: true })
lead.prepare(renderer) // draws the feather textures on the GPU, once, before the first frame
scene.add(lead.object)

const flock = new EnagaFlock(world, lead)
flock.onJoin = (b) => {
  b.prepare(renderer)
  scene.add(b.object)
}
flock.resize(5)

// Every frame, in seconds
lead.update(deltaTime)
flock.update(deltaTime)

lead.play('Hang')
flock.huddle(true)
```

- 1 unit is 1 m. Forward is +Z, up is +Y, the bird's left is +X.
- `world` describes the ground, twigs, insects, water, icicle tips and obstacles ([`EnagaWorld.ts`](src/enaga/EnagaWorld.ts)). Give twigs a `tree` name and the flock moves tree by tree.
- **Export GLB** in the panel saves the bird with a few animations. For all of them, run `node tools/glb.mjs` while `npm run dev` is running. Fluffing, toes adapting to the surface, gaze and flock behavior stay in code.

## How it is made

| Path          | Contents                                                                                       |
| ------------- | ---------------------------------------------------------------------------------------------- |
| `src/enaga/`  | The bird. Start with `Enaga.ts`. The flock is in `EnagaFlock.ts`, the calls in `EnagaVoice.ts` |
| `src/viewer/` | Viewer: winter wood, camera, controls, panel                                                   |
| `tests/`      | Checks for size, plumage, bone lengths, hops, flight, hanging, hovering, the flock and calls   |
| `tools/`      | Browser checks, frame times, contact sheets, GLB. They need Google Chrome                      |

The body is drawn in its own units and scaled by 0.7 to life size. Motions driven by gravity are shortened by dynamic similarity, with the square root of the length.

```sh
npm test                  # no browser needed
npm run dev               # keep this running for the next two
npm run test:browser      # input, pausing, quality switching, cleaning up
node tools/bench.mjs      # frame times per quality level
```

### What it is based on

- Size: total length 141 mm, wing 58 mm, tail 76 mm, tarsus 17.5 mm, bill 6 mm along the ridge (about 4 mm of it clear of the face feathers), 8 g. Chosen within the ranges published for Japanese long-tailed tits (Akatsuka 2012, [Bird Research News 9-7](https://bird-research.jp/1/seitai/9_7caudatus.pdf), and others).
- Flight feather lengths are those of a specimen from Nara, [Featherbase #8955](https://www.featherbase.info/en/specimen/8955). The tail follows the shape most of the specimens there have, with the central pair a little shorter than the next.
- The sharp edge between white head and black nape, the clean white underparts, the pink scapulars, the white in the tertials, and the pitch and length of the three-note call and the churr follow Bot et al. (2012), _[Dutch Birding](https://www.dutchbirding.nl/journal/34/3)_ 34: 151-159, a study of white-headed birds.
- Eyelid color, fledgling plumage, flock size, communal roosting and feeding follow Akatsuka (2012).
- Shape, proportions and markings were checked against photos of white-headed birds, among them [those on Wikimedia Commons](https://commons.wikimedia.org/wiki/Category:Aegithalos_caudatus_caudatus).

## Known limits

- No table of measurements for japonicus alone turned up. The gaps are filled from Japanese birds of the same species and from the white-headed nominate form.
- The motion has not been compared side by side with footage. Hopping rate, wingbeat amplitude and hovering posture are estimates.
- The tick and the alarm call were made from written descriptions. Only the three-note call and the churr have published measurements.
- Tested only in Chrome on an Apple M5 Pro (six birds, 60 fps at 2880×1800).
- Wings can pass through twigs in flight.
- The muscle view is a diagram, not measured force.

## License

[MIT](LICENSE), for the code and for everything it generates. Photos and figures served only as reference for shape, proportions and color. None are included.

Much of the code was written with Claude. It uses [three.js](https://threejs.org/) (MIT).
