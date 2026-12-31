// The itch.io cover: one moment of Street Racer 64, left as the console draws it, right in NetCart Desktop's HD.
//   node itch/cover.js <original picture> <the same field in HD>        ->  images/cover.png (1260x1000), cover-630x500.png
// Also images/02-original-and-hd.png, the same comparison as a screenshot. The two pictures come from Street-Racing-64's
// tools/snap.js with NETCART_PICTURE=1 and 4 and the same buttons.
// Needs Playwright and the Inter font.
"use strict";
const { chromium } = require("playwright"), fs = require("fs"), path = require("path");
const [low, high] = process.argv.slice(2), HERE = __dirname;
const url = (f, t) => `data:image/${t};base64,${fs.readFileSync(f).toString("base64")}`;
const html = `<style>
 *{margin:0;box-sizing:border-box} body{width:1260px;height:1000px;background:#0b1220;color:#e6ecf5;font-family:Inter,sans-serif;overflow:hidden;position:relative}
 .p{position:absolute;left:-298px;width:1856px;height:1392px;top:-137px;filter:brightness(1.3)}
 .lo{image-rendering:pixelated;clip-path:polygon(0 0,1008px 0,848px 1392px,0 1392px)}
 svg{position:absolute;inset:0} 
 .bot{position:absolute;inset:auto 0 0;height:124px;background:#0b1220}
 .t{position:absolute;top:46px;left:0;right:0;display:flex;justify-content:center;align-items:center;gap:30px} .t img{width:132px} h1{font-size:112px;font-weight:800;letter-spacing:-4px;line-height:1}
 .b{position:absolute;bottom:32px;left:0;right:0;text-align:center;font-size:50px;font-weight:700;letter-spacing:-.5px} .b i{font-style:normal;color:#ffd479;padding:0 14px}
 .k{position:absolute;top:236px;font-size:34px;font-weight:700;padding:8px 22px;border-radius:12px;background:#0b1220d9}
</style><img class=p src="${url(high, "png")}"><img class="p lo" src="${url(low, "png")}">
<svg viewBox="0 0 1260 1000"><path d="M694 0L579 1000" stroke="#ffd479" stroke-width="6"/></svg>
<div class=bot></div><div class=t style="background:#0b1220;inset:0 0 auto;height:210px"><img src="${url(path.join(HERE, "../desktop/renderer/icon.svg"), "svg+xml")}"><h1>NetCart Desktop</h1></div>
<div class=k style="left:40px">Original</div><div class=k style="right:40px;background:#3d8bfd">HD</div>
<div class=b>N64 homebrew<i>•</i>HD<i>•</i>4 players online</div>`;
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1260, height: 1000 } });
  await p.setContent(html); await p.evaluate(() => document.fonts.ready); fs.mkdirSync(path.join(HERE, "images"), { recursive: true });
  const big = await p.screenshot({ path: path.join(HERE, "images/cover.png") });
  await p.setViewportSize({ width: 1280, height: 960 });
  await p.setContent(`<style>*{margin:0} body{width:1280px;height:960px;background:#000;font:700 34px Inter,sans-serif;color:#e6ecf5} img,svg{position:absolute;width:1280px;height:960px}
   img+img{image-rendering:pixelated;clip-path:polygon(0 0,50% 0,50% 100%,0 100%)} b{position:absolute;bottom:24px;padding:8px 22px;border-radius:12px;background:#0b1220e6}</style>
   <img src="${url(high, "png")}"><img src="${url(low, "png")}"><svg viewBox="0 0 1280 960"><path d="M640 0V960" stroke="#ffd479" stroke-width="5"/></svg>
   <b style="right:660px">Original</b><b style="left:660px;background:#3d8bfd">HD (4x)</b>`);
  await p.screenshot({ path: path.join(HERE, "images/02-original-and-hd.png") });
  await p.setViewportSize({ width: 630, height: 500 });
  await p.setContent(`<style>*{margin:0}</style><img style="width:630px;height:500px;display:block" src="data:image/png;base64,${big.toString("base64")}">`);
  await p.screenshot({ path: path.join(HERE, "images/cover-630x500.png") }); await b.close();
})();
