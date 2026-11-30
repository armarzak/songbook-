/* Run with STEMS_TEST_ZIP set and node tests/stems-marking.test.cjs. Uses installed Chrome and Node built-ins. */
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {spawn}=require('node:child_process'),os=require('node:os'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
class CDP{
 constructor(url){this.ws=new WebSocket(url);this.id=0;this.pending=new Map();this.ready=new Promise((r,j)=>{this.ws.onopen=r;this.ws.onerror=j});this.ws.onmessage=e=>{const d=JSON.parse(e.data);if(d.id){const p=this.pending.get(d.id);this.pending.delete(d.id);d.error?p.reject(Error(d.error.message)):p.resolve(d.result)}}}
 async send(method,params={}){await this.ready;return new Promise((resolve,reject)=>{const id=++this.id;this.pending.set(id,{resolve,reject});this.ws.send(JSON.stringify({id,method,params}))})}
 async eval(expression){const r=await this.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value}
 close(){this.ws.close()}
}
(async()=>{
 const server=http.createServer((req,res)=>{const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);const fixture=pathname==='/__stems_fixture.zip'&&process.env.STEMS_TEST_ZIP;const file=fixture||path.join(root,pathname==='/'?'index.html':pathname);if(!fixture&&!file.startsWith(root+path.sep)){res.writeHead(403).end();return}fs.readFile(file,(err,b)=>{if(err){res.writeHead(404).end();return}res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.jpg':'image/jpeg','.png':'image/png'})[path.extname(file)]||'application/octet-stream');res.end(b)})});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port,profile=fs.mkdtempSync(path.join(os.tmpdir(),'fc-party-test-'));
 const chrome=spawn(process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless=new','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--disable-background-networking','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows','--autoplay-policy=no-user-gesture-required','--user-data-dir='+profile,'about:blank'],{stdio:['ignore','ignore','pipe']});
 let clients=[];const fatal=setTimeout(()=>{chrome.kill();server.close();console.error('Party test timed out');process.exitCode=1},180000);
 try{
 const debuggerPort=await new Promise((r,j)=>{let text='';chrome.stderr.on('data',b=>{text+=b;const m=text.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/);if(m)r(+m[1])});chrome.on('error',j);chrome.on('exit',code=>j(Error('Chrome exited '+code)))});
 async function tab(){const target=await(await fetch(`http://127.0.0.1:${debuggerPort}/json/new?${encodeURIComponent('http://127.0.0.1:'+port+'/index.html')}`,{method:'PUT'})).json();const p=new CDP(target.webSocketDebuggerUrl);clients.push(p);await p.send('Emulation.setDeviceMetricsOverride',{width:393,height:852,deviceScaleFactor:1,mobile:true});for(let n=0;n<100;n++){if(await p.eval(`typeof FCParty!=='undefined'&&typeof S!=='undefined'&&S.loaded`))break;await delay(100)}await p.eval(`document.getElementById('fc-splash')?.remove();document.getElementById('fc-campfire')?.remove();`);return p}
 const p=await tab();
 await p.send('Emulation.setTouchEmulationEnabled',{enabled:true});
 await p.eval('(async()=>{const id=S.songs[0].id;await store.patch(id,{body:["Первая строка","Вторая строка","Третья строка"].join(String.fromCharCode(10)),marks:[],hitmosMarks:[1,2,3]});renderSong(id);openMore()})()');
 assert.equal(await p.eval('!!document.querySelector("[data-act=ai-marking]")'),false);
 assert.equal(await p.eval('!!document.querySelector("script[src*=ai-marking]")'),false);
 await p.eval('(async()=>{await FCStems.open();const blob=await(await fetch("/__stems_fixture.zip")).blob();await FCStems.importFiles([new File([blob],"stems.zip",{type:"application/zip"})]);document.querySelector("[data-stems=mark]").click()})()');
 for(let n=0;n<150;n++){if(await p.eval('FCStems.marking'))break;await delay(100)}
 assert.equal(await p.eval('FCStems.marking'),true);
 assert.equal(await p.eval('document.getElementById("tools").hidden'),true);
 for(const [width,height] of [[393,852],[852,393]]){
  await p.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:true});
  await delay(100);
  const bounds=await p.eval('(()=>{const r=document.getElementById("markbar").getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:innerWidth,height:innerHeight}})()');
  assert.ok(bounds.left>=0&&bounds.right<=bounds.width+1&&bounds.top>=0&&bounds.bottom<=bounds.height+1,JSON.stringify(bounds));
 }
 await p.send('Emulation.setDeviceMetricsOverride',{width:393,height:852,deviceScaleFactor:1,mobile:true});
 // A finger-down records once; its following click must not create a second mark.
 for(const value of [5,12]){
  await p.eval('(()=>{const seek=document.getElementById("stems-mini-seek");seek.value='+value+';seek.dispatchEvent(new Event("input",{bubbles:true}));const tap=document.querySelector("[data-stems=mark-tap]");tap.dispatchEvent(new PointerEvent("pointerdown",{button:0,bubbles:true,cancelable:true}));tap.dispatchEvent(new MouseEvent("click",{detail:1,bubbles:true}))})()');
 }
 assert.equal(await p.eval('FCStems.marking'),true);
 await p.eval('document.querySelector("[data-stems=play]").click()');
 await delay(50);
 await p.eval('document.querySelector("[data-stems=mark-undo]").click()');
 assert.ok((await p.eval('document.getElementById("stems-mark-main").textContent')).includes('2 из 3'));
 await p.eval('document.querySelector("[data-stems=play]").click()');
 await delay(100);
 await p.eval('(()=>{const seek=document.getElementById("stems-mini-seek");seek.value=12;seek.dispatchEvent(new Event("input",{bubbles:true}));document.querySelector("[data-stems=mark-tap]").click()})()');
 await p.eval('document.querySelector("[data-stems=mark-done]").click()');
 await delay(250);
 const marks=await p.eval('findSong(S.cur).marks');
 assert.equal(marks.length,2);assert.ok(Math.abs(marks[0]-5)<.15);assert.ok(Math.abs(marks[1]-12)<.15);
 assert.deepEqual(await p.eval('findSong(S.cur).hitmosMarks'),[1,2,3]);
 await p.eval('FCStems.open()');
 await p.eval('document.querySelector("[data-stems=mark-resume]").click()');
 assert.equal(await p.eval('document.getElementById("stems-mark-from").value'),'2');
 await p.eval('document.querySelector("[data-stems=mark-go]").click()');
 await delay(100);
 await p.eval('(()=>{const seek=document.getElementById("stems-mini-seek");seek.value=20;seek.dispatchEvent(new Event("input",{bubbles:true}));document.querySelector("[data-stems=mark-tap]").click()})()');
 await delay(250);
 assert.equal(await p.eval('findSong(S.cur).marks.length'),3);
 const saved=await p.eval('findSong(S.cur).marks');
 assert.deepEqual(saved.slice(0,2),marks);
 await p.eval('FCStems.open()');
 await p.eval('document.querySelector("[data-stems=mark]").click()');
 await delay(100);
 await p.eval('document.querySelector("[data-stems=mark-tap]").click();document.querySelector("[data-stems=mark-cancel]").click()');
 await delay(100);
 assert.deepEqual(await p.eval('findSong(S.cur).marks'),saved);
 // Saved marks drive normal stem playback after leaving the editor.
 await p.eval('document.querySelector("[data-stems=play]").click()');
 await delay(100);
 await p.eval('(()=>{const seek=document.getElementById("stems-mini-seek");seek.value=13;seek.dispatchEvent(new Event("input",{bubbles:true}))})()');
 assert.equal(await p.eval('document.querySelector("#body .ln.cur")?.dataset.li'),'1');
 await p.eval('FCStems.pause()');
 console.log('PASS real stem marking clock, seek, touch deduplication, portrait/landscape toolbar, undo, save, resume, cancel, independent Hitmos and lyric following');
 }finally{clearTimeout(fatal);clients.forEach(c=>c.close());chrome.kill();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
