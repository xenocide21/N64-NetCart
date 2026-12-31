// The app's own pictures for the itch.io page: launcher, hosting, controls and controller test, with a pretend gamepad.
//   xvfb-run -a -s "-screen 0 2400x1600x24" node itch/shots.js <NetCart Desktop's program> <folder with ROMs> [out folder]
// Needs Playwright. The folder's name is in the picture, so give it one that may be seen.
const { _electron: electron } = require("playwright");
const fs=require("fs"),path=require("path"),cp=require("child_process");
const [EXE,ROMS,OUT=path.join(__dirname,"images")]=process.argv.slice(2); fs.mkdirSync(OUT,{recursive:true});
const T=fs.readFileSync(path.join(__dirname,"../desktop/test/app-controls.js"),"utf8");
const pretend=eval("("+T.slice(T.indexOf("function pretend"),T.indexOf("(async () =>"))+")");
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const dir=fs.mkdtempSync("/tmp/ncd-");
 fs.writeFileSync(dir+"/settings.json",JSON.stringify({name:"ALPHA",romDir:ROMS,rom:path.join(ROMS,"Street Racer 64.z64"),picture:"4",core:"auto",mode:"offline"}));
 const app=await electron.launch({executablePath:EXE,args:["--no-sandbox","--force-device-scale-factor=1.5"],env:{...process.env,NETCART_USER_DATA:dir}});
 const win=await app.firstWindow(); await app.context().addInitScript(pretend,0); await win.reload(); await sleep(2500);
 const shot=n=>win.screenshot({path:`${OUT}/${n}.png`});
 console.log(await win.evaluate(()=>[innerWidth,innerHeight,devicePixelRatio,document.querySelector("#version").textContent,document.querySelector("#rom-dir").value,document.querySelector("#core-note").textContent,document.querySelector("#picture-note").textContent]));
 await shot("01-launcher");
 await win.click("[data-mode=host]"); await sleep(300); await shot("08-host");
 await win.click("[data-mode=offline]");
 await win.evaluate(()=>window.addPad("Xbox 360 Controller (XInput STANDARD GAMEPAD)","standard",[0,0,0,0]));
 await win.evaluate(()=>window.press(0,0,1)); await sleep(200); await win.evaluate(()=>window.press(0,0,0));
 await win.click("#show-controls"); await sleep(400); await shot("09-controls"); await win.click("[data-act=close-controls]");
 await win.click("#show-pad-test"); await sleep(300);
 await win.evaluate(()=>{window.press(0,0,1);window.press(0,7,.6);window.pads[0].axes=[.6,-.5,0,0]}); await sleep(400); await shot("10-controller-test");
 await app.close();
})().catch(e=>{console.error(e);process.exit(1)});
