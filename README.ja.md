# Zokko Shima-enaga 3D

ブラウザで動く、実寸のシマエナガ（_Aegithalos caudatus japonicus_）。羽を 1 枚ずつ、すべてコードから組み立てている。冬の北海道の林で、枝に逆さにぶら下がり、カエデの樹液のつららに空中で口をつけ、仲間と鳴き交わしながら木から木へ移り、寒くなると枝に並んで「だんご」になる。形・絵・音のファイルは無く、ページを開いたときにその場で作る。

**すぐに遊べる: [zokko-dev.github.io/zokko-shimaenaga-3d](https://zokko-dev.github.io/zokko-shimaenaga-3d/?lang=ja)**（約 0.3 MB）

[Zokko Sparrow 3D](https://github.com/zokko-dev/zokko-sparrow-3d)（スズメ）をもとに作った。[English](README.md)

![枝に止まるシマエナガ](docs/images/hero.jpg)

|                                                   |                                                    |
| ------------------------------------------------- | -------------------------------------------------- |
| ![顔の近接。瞼の縁が黄色い](docs/images/face.jpg) | ![翼と尾を開いた姿を上から](docs/images/wings.jpg) |
| ![つららの先で停空して飲む](docs/images/sap.jpg)  | ![枝の下に逆さにぶら下がる](docs/images/hang.jpg)  |

![枝に並んで体を寄せ合う群れ](docs/images/huddle.jpg)

![沈み込み、飛び立ち、打ち下ろし、打ち上げ](docs/images/flight.jpg)

## 特徴

- 塗った表面ではなく、羽。標準の品質で体羽が約 7,000 枚。風切羽・雨覆・肩羽・尾羽には 1 枚ずつ骨がある。
- 尾は 12 枚の段の付いた尾羽。外側の 3 対は外弁と先が白い。長さは日本とヨーロッパの標本を参考にした。
- 逆さの採餌。枝を軸に体ごと回り込んで下にぶら下がり、樹皮を裏からついばむ。片足でつかまり、もう片足で餌を持つこともある。
- 樹液のつらら。その先へ飛び、停空したまま舌で飲み、枝へ戻る。
- 群れ。一羽が三音節の声を出して飛ぶと、ほかの鳥も続く。だんごでは端の鳥が抜け出して真ん中へ割り込む。操作している鳥が別の木へ行けば、群れもついてくる。
- 声は 4 種類。鳴くたびに波形を計算する。三音節の声とジュリリは論文の測定値（音の高さと長さ）に、残りの 2 つは文章での説明に合わせた。録音は使っていない。
- 羽衣は 6 種類。厳寒期にふくらんだ姿、春の摩耗した羽、焦げ茶の仮面と赤い瞼の幼鳥など。
- 中身を見る。完成した姿、骨格、筋肉、羽の配置を切り替えられる。

## 動かす

WebGL 2 が使えるブラウザで [zokko-dev.github.io/zokko-shimaenaga-3d](https://zokko-dev.github.io/zokko-shimaenaga-3d/?lang=ja) を開く。6 羽の群れが自分で動き始める。「冒頭の一連を再生」で、見どころを順に見られる。

手元で動かすには、Node.js 22.12 以降が必要。

```sh
git clone https://github.com/zokko-dev/zokko-shimaenaga-3d.git
cd zokko-shimaenaga-3d
npm install
npm run dev        # http://localhost:5232/?lang=ja
```

| キー                  |                                                                |
| --------------------- | -------------------------------------------------------------- |
| W A S D               | 跳ねる。空中では進路                                           |
| Shift / Ctrl または N | 急ぐ / 慎重に。空中では加速 / 下降                             |
| Space                 | 短押しで一跳び、長押しで離陸。空中では上昇                     |
| E                     | 選んだ所か、近くの枝へ飛び移る                                 |
| F                     | 枝をついばむ。長押しでぶら下がる（雪の上では、ついばむ・採餌） |
| J / I / U             | ぶら下がる / つららの樹液を飲む / 群れでだんごになる、ほどく   |
| Q / X                 | 鳴く / 警戒。長押しで警戒声                                    |
| G R T C Z B           | 羽づくろい、伸び、身震い、羽を膨らませる、眠る、水浴び         |
| V / H                 | 視点を切り替える / 画面の部品を隠す                            |

URL に `?flock=8` で仲間の数、`?quality=ultra`（`high`、`medium`、`low`）で品質、`?seed=5` で乱数の種を選べる。

## 自分のシーンで使う

`src/enaga` を、three.js r188 を使う TypeScript のプロジェクトに写す。ビューワーには依存しない。ファイルどうしを `.ts` 付きの名前で読み込んでいるので、`tsconfig.json` で `allowImportingTsExtensions` を有効にし、`erasableSyntaxOnly` は無効にする。

```ts
import { Enaga, EnagaFlock } from './enaga/index.ts'

const lead = new Enaga({ world, quality: 'high', seed: 1, autonomous: true })
lead.prepare(renderer) // 羽の絵を GPU で描く。最初の描画の前に一度だけ
scene.add(lead.object)

const flock = new EnagaFlock(world, lead)
flock.onJoin = (b) => {
  b.prepare(renderer)
  scene.add(b.object)
}
flock.resize(5)

// 毎フレーム。単位は秒
lead.update(deltaTime)
flock.update(deltaTime)

lead.play('Hang')
flock.huddle(true)
```

- 1 単位が 1 m。前が +Z、上が +Y、鳥の左が +X。
- `world` で、地面の高さ・枝・虫・水場・つららの先・障害物を伝える（[`EnagaWorld.ts`](src/enaga/EnagaWorld.ts)）。枝に `tree` の名前を付けると、群れが木ごとに移る。
- GLB で書き出すときは、パネルの「品質と音」にある「GLB を書き出す」を押す。全動作入りは `npm run dev` を動かしたまま `node tools/glb.mjs`。羽の膨らみ、つま先の適応、視線、群れの行動はコードの側にあり、GLB には入らない。

## 作り

| 場所          | 内容                                                                      |
| ------------- | ------------------------------------------------------------------------- |
| `src/enaga/`  | 鳥の本体。入口は `Enaga.ts`、群れは `EnagaFlock.ts`、声は `EnagaVoice.ts` |
| `src/viewer/` | ビューワー。冬の林、カメラ、操作、パネル                                  |
| `tests/`      | 寸法、羽色、骨の長さ、跳躍、飛行、ぶら下がり、停空、群れ、声の検査        |
| `tools/`      | ブラウザでの検査、フレーム時間、コマ撮り、GLB。Google Chrome が必要       |

体は描画用の単位で作り、全体を 0.7 倍して実寸にしている。体が小さいぶん、重力が効く動きの長さと速さも力学的相似（長さの平方根）で縮めた。

```sh
npm test                  # ブラウザは不要
npm run dev               # 下の二つは、これを動かしたまま使う
npm run test:browser      # 入力、一時停止、品質の切り替え、後始末
node tools/bench.mjs      # 品質ごとのフレーム時間
```

### 根拠

- 寸法は、全長 141 mm、自然翼長 58 mm、尾長 76 mm、跗蹠 17.5 mm、嘴峰 6 mm（顔の羽から出ているのは約 4 mm）、体重 8 g。日本のエナガの測定値（赤塚 2012、[Bird Research News 9-7](https://bird-research.jp/1/seitai/9_7caudatus.pdf) ほか）の範囲から選んだ。
- 風切羽の長さは、奈良で採られた標本（[Featherbase #8955](https://www.featherbase.info/en/specimen/8955)）のもの。尾羽は、同じサイトの標本に多い形（中央がやや短い）に合わせた。
- 頭の白と後頭の黒の境、白い下面、葡萄色の肩羽、三列風切の白、三音節の声とジュリリの高さと長さは、白頭の個体を調べた Bot ほか（2012）_[Dutch Birding](https://www.dutchbirding.nl/journal/34/3)_ 34: 151-159 による。
- 瞼の色、幼鳥の羽色、群れの大きさ、集団塒、採餌は赤塚（2012）による。
- 形・比率・模様は、白頭の個体の写真と照らして確かめた。[Wikimedia Commons にある写真](https://commons.wikimedia.org/wiki/Category:Aegithalos_caudatus_caudatus)もその一部。

## 分かっている制約

- 亜種シマエナガだけの測定値の表は見つからず、同じ種の日本の個体と、同じ白頭の基亜種の資料で補った。
- 実際のシマエナガの映像と並べた比較はしていない。跳ねる頻度、羽ばたきの振幅、停空の姿勢は見積もり。
- 地鳴き（チュッ）と警戒声は、言葉での記述から作った。測定値があるのは三音節の声とジュリリの二つ。
- 確かめたのは Apple M5 Pro の Chrome だけ（群れ 6 羽、2880×1800 で 60 fps）。
- 飛んでいる間、翼が枝をすり抜けることがある。
- 筋肉の表示は模式図で、測った力ではない。

## ライセンス

コードも、そこから作られるものも [MIT](LICENSE)。写真と論文の図版は、形・比率・色の参考にしただけで、含まれていない。

コードの多くは Claude と一緒に書いた。[three.js](https://threejs.org/)（MIT）を使っている。
