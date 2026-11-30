/* Run with node tests/party-native.test.cjs. Uses installed Chrome and Node built-ins. */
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
 const server=http.createServer((req,res)=>{const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);const file=path.join(root,pathname==='/'?'index.html':pathname);if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return}fs.readFile(file,(err,b)=>{if(err){res.writeHead(404).end();return}res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.jpg':'image/jpeg','.png':'image/png'})[path.extname(file)]||'application/octet-stream');res.end(b)})});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port,profile=fs.mkdtempSync(path.join(os.tmpdir(),'fc-party-test-'));
 const chrome=spawn(process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless=new','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--disable-background-networking','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows','--autoplay-policy=no-user-gesture-required','--user-data-dir='+profile,'about:blank'],{stdio:['ignore','ignore','pipe']});
 let clients=[];const fatal=setTimeout(()=>{chrome.kill();server.close();console.error('Party test timed out');process.exitCode=1},90000);
 try{
 const debuggerPort=await new Promise((r,j)=>{let text='';chrome.stderr.on('data',b=>{text+=b;const m=text.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/);if(m)r(+m[1])});chrome.on('error',j);chrome.on('exit',code=>j(Error('Chrome exited '+code)))});
 async function tab(){const target=await(await fetch(`http://127.0.0.1:${debuggerPort}/json/new?${encodeURIComponent('http://127.0.0.1:'+port+'/index.html')}`,{method:'PUT'})).json();const p=new CDP(target.webSocketDebuggerUrl);clients.push(p);await p.send('Emulation.setDeviceMetricsOverride',{width:393,height:852,deviceScaleFactor:1,mobile:true});for(let n=0;n<100;n++){if(await p.eval(`typeof FCParty!=='undefined'&&typeof S!=='undefined'&&S.loaded`))break;await delay(100)}await p.eval(`document.getElementById('fc-splash')?.remove();document.getElementById('fc-campfire')?.remove();`);return p}
 const host=await tab(),guest=await tab();
 const mock=String.raw`(()=>{const id=crypto.randomUUID(),bus=new BroadcastChannel('native-party-test'),linked=new Set();let invite=null;const emit=detail=>dispatchEvent(new CustomEvent('fc-native-party',{detail}));window.nativeOps=[];window.FCNativeParty={async request(op,payload={}){nativeOps.push(op);if(op==='host'){invite={app:'FireChordsNativeParty',version:1,id:'55555555-5555-4555-8555-555555555555',key:'11'.repeat(32)};return {invite}}if(op==='join'){bus.postMessage({type:'join',from:id,invite:payload.invite});return {}}if(op==='send'){bus.postMessage({type:'data',from:id,to:payload.peerId,data:payload.data});return {}}if(op==='stop'){bus.postMessage({type:'closed',from:id});invite=null;linked.clear();return {}}throw Error('Unknown op') }};bus.onmessage=e=>{const m=e.data;if(m.type==='join'&&invite&&m.invite.id===invite.id&&m.invite.key===invite.key){linked.add(m.from);bus.postMessage({type:'accepted',from:id,to:m.from});emit({type:'peer-open',peerId:m.from})}if(m.type==='accepted'&&m.to===id){linked.add(m.from);emit({type:'peer-open',peerId:m.from})}if(m.type==='data'&&m.to===id)emit({type:'message',peerId:m.from,data:m.data});if(m.type==='closed'&&linked.has(m.from)){linked.delete(m.from);emit({type:'peer-close',peerId:m.from})}}})()`;
 for(const p of [host,guest]){await p.send('Network.enable');await p.send('Network.setBlockedURLs',{urls:['https://*']});await p.eval(mock)}
 await host.eval('S.songs[0].body=["Am","First line","Second line","Third line","Fourth line"].join(String.fromCharCode(10));renderSong(S.songs[0].id);FCParty.open();document.querySelector("[data-party=invite]").click()');
 for(let n=0;n<40;n++){if(await host.eval('!!document.querySelector("#party-qr svg")'))break;await delay(100)}
 assert.equal(await host.eval('!!document.getElementById("party-camera-assist")'),false,'native UI does not offer hotspot workaround');
 const qr=await host.eval('(async()=>{const svg=document.querySelector("#party-qr svg"),canvas=document.createElement("canvas");canvas.width=900;canvas.height=900;const c=canvas.getContext("2d"),image=new Image();image.src="data:image/svg+xml;base64,"+btoa(new XMLSerializer().serializeToString(svg));await image.decode();c.fillStyle="white";c.fillRect(0,0,900,900);c.drawImage(image,0,0,900,900);const d=c.getImageData(0,0,900,900),code=jsQR(d.data,900,900);return {url:canvas.toDataURL("image/png"),frame:code?.data}})()');
 assert.ok(qr.frame.startsWith('FCPN1|'));
 await guest.eval('FCParty.open()');
 await guest.eval('(async()=>{const blob=await(await fetch('+JSON.stringify(qr.url)+')).blob(),dt=new DataTransfer();dt.items.add(new File([blob],"invite.png",{type:"image/png"}));const input=document.getElementById("party-image");input.files=dt.files;input.dispatchEvent(new Event("change",{bubbles:true}))})()');
 for(let n=0;n<80;n++){if(await guest.eval('FCParty.diagnostics().participants===1'))break;await delay(100)}
 assert.equal(await guest.eval('FCParty.diagnostics().participants'),1);assert.equal(await host.eval('FCParty.diagnostics().participants'),1);
 assert.equal(await guest.eval('FCParty.diagnostics().transport'),'apple-peer-to-peer');assert.equal(await guest.eval('!!document.getElementById("party-qr")'),false,'no response QR');
 assert.equal(JSON.stringify(await host.eval('FCParty.diagnostics()')).includes('111111111111111111111111'),false,'diagnostics omit invitation secret');
 await host.eval('closeSheet();const s=findSong(S.cur);s.marks=[0,3,6,9];s.wmarks=null;TR.el={paused:false,ended:false,currentTime:6.1,duration:100,playbackRate:1,pause(){this.paused=true}}');await delay(800);
 assert.equal(await guest.eval('document.querySelector(".ln.cur")?.dataset.li'),'2');assert.equal(await guest.eval('TR.el?.paused!==false'),true);
 await guest.eval('closeSheet();[...document.querySelectorAll("[data-act=viewmode]")].find(b=>b.dataset.v==="1").click();document.querySelector("[data-text-view=karaoke]").click()');await delay(300);
 assert.equal(await guest.eval('document.body.classList.contains("karaoke")'),true);assert.equal(await host.eval('document.body.classList.contains("karaoke")'),false);
 await host.eval('TR.el.currentTime=3.1;TR.el.paused=true');await delay(800);assert.equal(await guest.eval('document.querySelector(".ln.cur")?.dataset.li'),'1');
 await host.eval('FCParty.stop()');await delay(200);assert.equal(await guest.eval('FCParty.diagnostics().participants'),0);await guest.eval('FCParty.stop()');assert.equal(await guest.eval('document.body.classList.contains("party-guest")'),false);
 console.log('PASS native bridge UI, single invitation QR, silent guest, independent karaoke, clock/seek/pause, secret-free diagnostics and stop; transport mocked, physical iPhone test required');
 }finally{clearTimeout(fatal);clients.forEach(c=>c.close());chrome.kill();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
