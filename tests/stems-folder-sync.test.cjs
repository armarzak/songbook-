/* Run with node tests/stems-folder-sync.test.cjs. Uses installed Chrome and Node built-ins. */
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
 const p=await tab();
 async function waitFor(expr){for(let n=0;n<100;n++){try{if(await p.eval(expr))return}catch{}await delay(100)}throw Error('Timed out: '+expr+' | '+JSON.stringify(await p.eval('({loaded:typeof S!=="undefined"&&S.loaded,busy:typeof GH!=="undefined"&&GH.busy,message:typeof GH!=="undefined"&&GH.msg,gets:window.mockSyncGets,folder:typeof S!=="undefined"&&findSong(S.cur)?.stemsFolderUrl})')))}
 const ids=await p.eval('S.songs.slice(0,2).map(s=>s.id)');
 const a='https://drive.google.com/drive/folders/fixtureA',b='https://drive.google.com/drive/folders/fixtureB';
 await p.eval('FCDrive.prepare=()=>Promise.resolve();renderSong('+JSON.stringify(ids[0])+');FCStems.open()');
 await p.eval('(()=>{const e=document.getElementById("stems-folder-link");e.value='+JSON.stringify(a)+';e.dispatchEvent(new Event("change",{bubbles:true}))})()');
 await waitFor('findSong(S.cur).stemsFolderUrl==='+JSON.stringify(a));
 await p.eval('closeSheet();FCStems.open()');
 assert.equal(await p.eval('document.getElementById("stems-folder-link").value'),a,'reopen restores song link');
 await p.eval('renderSong('+JSON.stringify(ids[1])+');FCStems.open()');
 assert.equal(await p.eval('document.getElementById("stems-folder-link").value'),'','each song has its own folder');
 await p.eval('document.getElementById("stems-folder-link").value='+JSON.stringify(b)+';document.querySelector("[data-stems=folder-save]").click()');
 await waitFor('findSong(S.cur).stemsFolderUrl==='+JSON.stringify(b));
 await p.eval('document.getElementById("stems-folder-link").value="https://evil.example/folders/no";document.querySelector("[data-stems=folder-save]").click()');
 await delay(50);
 assert.equal(await p.eval('findSong(S.cur).stemsFolderUrl'),b,'bad URL cannot replace saved link');
 await p.eval('document.getElementById("stems-folder-link").value="";document.querySelector("[data-stems=folder-save]").click()');
 await waitFor('findSong(S.cur).stemsFolderUrl===""');
 assert.ok(await p.eval('findSong(S.cur).stemsFolderAt>0'),'clearing is timestamped for sync');
 assert.equal(await p.eval('findSong('+JSON.stringify(ids[0])+').stemsFolderUrl'),a);
 await p.eval('renderSong('+JSON.stringify(ids[0])+');FCStems.open()');
 // A background sync must not overwrite an unsaved field the user is editing.
 await p.eval('(async()=>{document.getElementById("stems-folder-link").value="https://drive.google.com/drive/folders/draft";await store.patch(S.cur,{stemsFolderUrl:"https://drive.google.com/drive/folders/incoming",stemsFolderAt:Date.now()})})()');
 assert.equal(await p.eval('document.getElementById("stems-folder-link").value'),'https://drive.google.com/drive/folders/draft');
 await p.eval('closeSheet();FCStems.open()');
 assert.equal(await p.eval('document.getElementById("stems-folder-link").value'),'https://drive.google.com/drive/folders/incoming');
 // Checking saves before the result, while OAuth stays within the initiating gesture.
 await p.eval('FCDrive.listStemFolder=async()=>{window.folderCallInClick=window.testClick;return {folder:{name:"Fixture"},tracks:[{id:"v",name:"song (Vocals).wav",size:100}]}};document.getElementById("stems-folder-link").value="https://drive.google.com/drive/folders/checked";window.testClick=true;document.querySelector("[data-stems=folder-check]").click();window.testClick=false');
 await waitFor('!!document.querySelector("[data-stems=folder-download]")');
 assert.equal(await p.eval('window.folderCallInClick'),true,'OAuth initiation must not wait for asynchronous storage');
 assert.equal(await p.eval('findSong(S.cur).stemsFolderUrl'),'https://drive.google.com/drive/folders/checked');
 await p.eval('FCDrive.listStemFolder=async()=>{throw Error("Mock cancelled Google login")};document.getElementById("stems-folder-link").value="https://drive.google.com/drive/folders/remembered";document.querySelector("[data-stems=folder-check]").click()');
 await waitFor('findSong(S.cur).stemsFolderUrl==="https://drive.google.com/drive/folders/remembered"');
 // Simulate another device's newer link, alongside an older copy of the song text.
 const remote=await p.eval('(()=>{const song=findSong(S.cur);return {app:"songbook",version:1,songs:[{...song,body:"older remote text",updatedAt:1,stemsFolderAt:Date.now()+60000,stemsFolderUrl:"https://drive.google.com/drive/folders/remoteDevice"}],shapes:{},deleted:{}}})()');
 const oldBody=await p.eval('findSong(S.cur).body');
 const content=Buffer.from(JSON.stringify(remote),'utf8').toString('base64');
 const init=String.raw`(()=>{const original=window.fetch;window.mockSyncGets=0;window.mockSyncPuts=[];window.fetch=(input,options={})=>{const url=String(input);if(url.startsWith('https://api.github.com/repos/test/firechords-fixture/')){if(url.includes('/contents/songbook.json')){if(options.method==='PUT'){window.mockSyncPuts.push(JSON.parse(options.body));return Promise.resolve(Response.json({sha:'written'}))}window.mockSyncGets++;return Promise.resolve(Response.json({sha:'fixture',content:CONTENT}))}return Promise.resolve(Response.json([]))}return original(input,options)}})()`.replace('CONTENT',JSON.stringify(content));
 new (require('node:vm').Script)(init);
 await p.send('Page.enable');
 await p.send('Page.addScriptToEvaluateOnNewDocument',{source:init});
 await p.eval('localStorage.setItem("sb.gh",JSON.stringify({repo:"test/firechords-fixture",token:"TEST_ONLY",last:0}))');
 await p.send('Page.reload');
 await delay(500);
 await waitFor('typeof FCStems!=="undefined"&&S.loaded&&window.mockSyncGets>0&&!GH.busy&&findSong('+JSON.stringify(ids[0])+').stemsFolderUrl==="https://drive.google.com/drive/folders/remoteDevice"');
 assert.equal(await p.eval('findSong('+JSON.stringify(ids[0])+').body'),oldBody,'link sync does not replace newer local lyrics');
 await p.eval('FCDrive.prepare=()=>Promise.resolve();renderSong('+JSON.stringify(ids[0])+');FCStems.open()');
 assert.equal(await p.eval('document.getElementById("stems-folder-link").value'),'https://drive.google.com/drive/folders/remoteDevice');
 assert.ok(await p.eval('window.mockSyncPuts.length>0'),'startup sync writes merged songs back');
 assert.equal(await p.eval('findSong('+JSON.stringify(ids[1])+').stemsFolderUrl'),'','cleared second-song link survives restart');
 const merge=await p.eval('(()=>{const local={id:"test",updatedAt:200,stemsFolderUrl:"",stemsFolderAt:300},remote={...local,updatedAt:400,stemsFolderUrl:"old",stemsFolderAt:100};return mergeData({songs:[local],shapes:{}},{songs:[remote],shapes:{}}).songs[0]})()');
 assert.equal(merge.stemsFolderUrl,'','a newer clear must beat an unrelated later edit containing a stale link');
 console.log('PASS per-song folder save/clear/validation, draft protection, save despite cancelled authorization, synchronous OAuth start, restart and automatic cross-device merge');
 }finally{clearTimeout(fatal);clients.forEach(c=>c.close());chrome.kill();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
