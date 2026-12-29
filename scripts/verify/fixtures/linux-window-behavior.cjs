const {app,BrowserWindow,nativeImage}=require('electron');
const fs=require('node:fs');const path=require('node:path');const assert=require('node:assert/strict');
const {execFile}=require('node:child_process');const {promisify}=require('node:util');const exec=promisify(execFile);
const repo=process.env.CYRENE_TEST_REPO;const root=process.env.CYRENE_TEST_ROOT;
const moduleRoot=process.env.CYRENE_TEST_CODE_PATH||repo;
if(!repo||!root||!process.env.HYPRLAND_INSTANCE_SIGNATURE)throw new Error('Run through the host verification script');
const testApp=path.join(root,'window-app');fs.mkdirSync(path.join(testApp,'dist/renderer/music'),{recursive:true});
fs.symlinkSync(path.join(repo,'dist/preload'),path.join(testApp,'dist/preload'),'dir');
fs.writeFileSync(path.join(testApp,'dist/renderer/music/index.html'),`<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';script-src 'unsafe-inline'"><title>Cyrene · 音乐</title><style>html,body{margin:0;background:transparent}#card{position:absolute;left:100px;top:100px;width:400px;height:250px;background:#00ff00}</style></head><body><div id="card">window regression</div></body></html>`);
app.setAppPath(testApp);app.setPath('userData',path.join(root,'data'));fs.mkdirSync(app.getPath('userData'),{recursive:true});
app.on('window-all-closed',()=>{});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const wait=async(test,label)=>{for(let i=0;i<160;i++){const value=await test();if(value)return value;await sleep(40);}throw new Error(`Timeout: ${label}`);};
const ctl=async(...args)=>(await exec('hyprctl',['-i',process.env.HYPRLAND_INSTANCE_SIGNATURE,...args],{timeout:2500})).stdout;
const clients=async()=>JSON.parse(await ctl('-j','clients'));
const mapped=window=>wait(async()=> (await clients()).find(c=>c.pid===process.pid&&c.title===window.getTitle()&&c.mapped&&!c.hidden),'mapped client');
const stableClient=async(window,label,quietMs=600)=>{let previous='';let unchangedSince=0;return wait(async()=>{const client=await mapped(window);const signature=JSON.stringify([client.at,client.size,client.floating,client.fullscreen,client.hidden]);const now=Date.now();if(signature!==previous){previous=signature;unchangedSince=now;return false;}return now-unchangedSince>=quietMs&&client;},label);};
app.whenReady().then(async()=>{
 let code=0;
 try{
  const placement=require(path.join(moduleRoot,'dist/main/main/linux/window-placement.js'));
  const mode=require(path.join(moduleRoot,'dist/main/main/linux/window-display-mode.js'));
  const {showWindowInactive,disposeInactiveWindowRules}=require(path.join(moduleRoot,'dist/main/main/linux/inactive-window.js'));
  const state=require(path.join(moduleRoot,'dist/main/main/windows/window-state.js'));state.markStartupPhaseReady();
  const {createReactChatWindowShell}=require(path.join(moduleRoot,'dist/main/main/windows/create-aux-windows.js'));
  const chat=createReactChatWindowShell();await chat.loadURL('data:text/html,<title>Cyrene · 聊天</title><body>chat window regression</body>');chat.show();
  await wait(async()=>{const c=await mapped(chat);return c.floating;},'chat floated');
  assert.equal(await mode.isWindowMaximized(chat),false);
  assert.equal(await mode.toggleWindowMaximized(chat),true);
  await wait(async()=>await mode.isWindowMaximized(chat),'compositor maximize');
  assert.equal((await mapped(chat)).fullscreen,1);
  assert.equal(await mode.toggleWindowMaximized(chat),true);
  await wait(async()=> (await mapped(chat)).fullscreen===0,'compositor restore');
  chat.hide();chat.show();await mapped(chat);assert.equal(await mode.isWindowMaximized(chat),false);
  const { watchPluginWindows } = require(path.join(moduleRoot, 'dist/main/main/linux/plugin-windows.js'));
  const pluginRoot = path.join(root, 'plugins');
  const stopWatching = watchPluginWindows([pluginRoot]);
  try {
    const page = path.join(pluginRoot, 'status', 'ui.html');
    fs.mkdirSync(path.dirname(page), { recursive: true });
    fs.writeFileSync(page, '<title>Cyrene plugin test</title><body style="background:#00ee00">Status</body>');
    const plugin = new BrowserWindow({ width: 860, height: 600, frame: false });
    await plugin.loadFile(page);
    await wait(async () => {
      const c = await mapped(plugin);
      return c.floating && c.size[0] === 860 && c.size[1] === 600;
    }, 'plugin opened above floating chat at requested size');
    const c = await stableClient(plugin, 'plugin location');
    const screenshot = path.join(root, 'plugin.png');
    await exec('grim', ['-g', (c.at[0]+400)+','+(c.at[1]+300)+' 10x10', screenshot], {timeout:3000});
    const pixels = nativeImage.createFromPath(screenshot).toBitmap();
    assert.ok(pixels[1] > 200 && pixels[0] < 40 && pixels[2] < 40, 'chat obscured plugin');
    plugin.hide(); plugin.show();
    await wait(async () => (await mapped(plugin)).floating, 'plugin remapped as floating');
    plugin.destroy();
    console.log('[window-behavior] visible plugin above floating chat, size and remap passed');
  } finally {
    stopWatching();
    chat.destroy();
  }
  console.log('[window-behavior] project chat maximize/restore/hide/show passed with compositor state');

  // 校验实际保存的 PNG，避免清空画布时连同截图底图一起擦除。
  const { annotateScreenshot } = require(path.join(moduleRoot, 'dist/main/main/annotation/annotation-window.js'));
  const source = path.join(root, 'annotation-source.png');
  const original = nativeImage.createFromBitmap(Buffer.alloc(320 * 280 * 4, 255), { width: 320, height: 280 });
  fs.writeFileSync(source, original.toPNG());
  let editor;
  const saved = annotateScreenshot(source, null, { onWindow(win) { editor = win; } });
  await wait(() => editor && editor.webContents.executeJavaScript('!document.querySelector("#save").disabled'), 'annotation ready');
  const changed = await editor.webContents.executeJavaScript(`(() => {
    const canvas = document.querySelector("canvas");
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "red";
    ctx.fillRect(0, 0, 20, 20);
    const red = ctx.getImageData(1, 1, 1, 1).data[1] === 0;
    document.querySelector("#clear").click();
    document.querySelector("#save").click();
    return red;
  })()`);
  assert.ok(changed);
  const cleared = nativeImage.createFromPath(await saved);
  assert.deepEqual(cleared.getSize(), original.getSize());
  assert.ok(cleared.toBitmap().equals(original.toBitmap()), 'clearing annotations changed the original pixels');
  console.log('[window-behavior] cleared PNG matches the original pixels');

  const {createMusicPlayerWindow}=require(path.join(moduleRoot,'dist/main/main/windows/create-music-player-window.js'));
  createMusicPlayerWindow();const music=state.musicPlayerWindow;
  await wait(()=>music&&!music.isDestroyed()&&music.isVisible(),'music visible');
  await wait(async()=>{const c=await mapped(music);return c.floating&&c.size[0]===960&&c.size[1]===660;},'music placed');
  const musicClient=await stableClient(music,'music position stable');
  const area={x:musicClient.at[0],y:musicClient.at[1],width:960,height:660};
  const behind=new BrowserWindow({...area,title:'Cyrene transparency background',show:false,frame:false,backgroundColor:'#ff00ff'});
  await behind.loadURL('data:text/html,<title>Cyrene transparency background</title><body style="margin:0;background:%23ff00ff">background</body>');
  placement.attachHyprlandWindowPlacement(behind,'transparency',area,false);behind.show();
  await wait(async()=>{const c=await mapped(behind);return c.floating&&c.at[0]===area.x&&c.at[1]===area.y;},'background placed');
  const back=await mapped(behind);
  await ctl('dispatch',`hl.dsp.window.alter_zorder({window=${JSON.stringify('address:'+back.address)},mode="bottom"})`);
  await ctl('dispatch',`hl.dsp.window.alter_zorder({window=${JSON.stringify('address:'+musicClient.address)},mode="top"})`);
  await ctl('dispatch',`hl.dsp.focus({window=${JSON.stringify('address:'+musicClient.address)}})`);
  await sleep(500);
  const file=path.join(root,'window-transparency.png');await exec('grim',['-g',`${area.x},${area.y} ${area.width}x${area.height}`,file],{timeout:3000});
  const image=nativeImage.createFromBuffer(fs.readFileSync(file));const size=image.getSize();const bitmap=image.toBitmap();
  const rgb=(x,y)=>{const offset=(Math.round(y*size.height/area.height)*size.width+Math.round(x*size.width/area.width))*4;return [bitmap[offset+2],bitmap[offset+1],bitmap[offset]];};
  const hole=rgb(35,35),card=rgb(200,200);
  assert.ok(hole[0]>180&&hole[1]<70&&hole[2]>180,`transparent area did not reveal background: ${hole}`);
  assert.ok(card[0]<70&&card[1]>180&&card[2]<70,`opaque area did not render green: ${card}`);
  assert.equal((await mapped(music)).xwayland,false);
  console.log(`[window-behavior] project music transparency passed: hole=${hole}, card=${card}, native Wayland`);

  await ctl('dispatch',`hl.dsp.cursor.move({x=${area.x+200},y=${area.y+200}})`);
  await ctl('dispatch',`hl.dsp.focus({window=${JSON.stringify('address:'+musicClient.address)}})`);
  await wait(async()=> music.isFocused()&&JSON.parse(await ctl('-j','activewindow')).address===musicClient.address,'music keyboard focus before inactive window');
  const inactive=new BrowserWindow({width:160,height:120,show:false,focusable:false,frame:false,skipTaskbar:true,resizable:false,title:'Cyrene inactive regression'});
  await inactive.loadURL('data:text/html,<title>Cyrene inactive regression</title><body>inactive</body>');
  const active=JSON.parse(await ctl('-j','activewindow')).address;await showWindowInactive(inactive);await mapped(inactive);await sleep(200);
  console.log('[window-behavior] inactive focus evidence',JSON.stringify({before:active,after:JSON.parse(await ctl('-j','activewindow')).address,music:musicClient.address,musicFocused:music.isFocused(),inactiveFocused:inactive.isFocused(),testClients:(await clients()).filter(c=>c.pid===process.pid).map(({address,title,floating,at,size})=>({address,title,floating,at,size}))}));
  assert.equal(inactive.isFocused(),false);assert.equal(JSON.parse(await ctl('-j','activewindow')).address,active);
  inactive.hide();await showWindowInactive(inactive);await sleep(200);assert.equal(JSON.parse(await ctl('-j','activewindow')).address,active);inactive.destroy();
  console.log('[window-behavior] non-focusable showInactive/remap did not take keyboard focus');
  const toastDirectory=path.join(testApp,'dist/renderer/toast');fs.mkdirSync(toastDirectory,{recursive:true});
  fs.writeFileSync(path.join(toastDirectory,'index.html'),'<html><head><title>Cyrene · 提醒</title></head><body style="margin:0;background:transparent">reminder regression</body></html>');
  const {createToastWindowShell}=require(path.join(moduleRoot,'dist/main/main/windows/create-toast-window.js'));
  const {createToastWindowController}=require(path.join(moduleRoot,'dist/main/main/toast/toast-window.js'));
  const {screen}=require('electron');
  const toast=createToastWindowController({createWindow:createToastWindowShell,showInactiveWindow:showWindowInactive,getChatWindow:()=>music,
    getDisplayMatching:bounds=>screen.getDisplayMatching(bounds),getCursorScreenPoint:()=>screen.getCursorScreenPoint()});
  await ctl('dispatch',`hl.dsp.focus({window=${JSON.stringify('address:'+musicClient.address)}})`);
  await wait(()=>music.isFocused(),'music focus before reminder');toast.preload();toast.updateHeight(120);toast.syncVisibility(true);
  await wait(()=>toast.isVisible(),'fallback toast visible');await sleep(200);
  assert.equal(music.isFocused(),true);assert.equal(JSON.parse(await ctl('-j','activewindow')).address,musicClient.address);
  toast.syncVisibility(false);toast.syncVisibility(true);await wait(()=>toast.isVisible(),'fallback toast remap');await sleep(100);
  assert.equal(music.isFocused(),true);toast.dispose();await disposeInactiveWindowRules();
  console.log('[window-behavior] project fallback reminder show/remap/cleanup kept existing keyboard focus');
  music.hide();await sleep(100);createMusicPlayerWindow();await wait(()=>music.isFocused(),'user action focuses existing music');
  assert.equal(state.musicPlayerWindow,music);
  await ctl('dispatch',`hl.dsp.focus({window=${JSON.stringify('address:'+back.address)}})`);
  await wait(()=>behind.isFocused(),'background focus');createMusicPlayerWindow();await wait(()=>music.isFocused(),'music reactivation');
  music.destroy();createMusicPlayerWindow();await wait(()=>state.musicPlayerWindow!==music&&state.musicPlayerWindow?.isVisible(),'music recreate');
  console.log('[window-behavior] explicit music activation/reuse/recreation passed');
 }catch(error){console.error(error);code=1;}
 finally{for(const window of BrowserWindow.getAllWindows())window.destroy();
  await require(path.join(moduleRoot,'dist/main/main/linux/inactive-window.js')).disposeInactiveWindowRules();app.exit(code);}
});
