/* Browser-only Google Drive audio sync. Access tokens never enter persistent storage. */
window.FCDrive=(()=>{
 const CLIENT_ID='179004700108-7k24hntra35o7m47nr2r3b6rjjis5206.apps.googleusercontent.com';
 const SCOPE='https://www.googleapis.com/auth/drive.file';
 const READ_SCOPE='https://www.googleapis.com/auth/drive.readonly';let readToken='',readExpires=0;
 let token='',expires=0,grantedScopes='',loading=null,running=false,files=[],folder='',status='Подключите тот же Google-аккаунт на компьютере и телефоне.';
 const valid=()=>!!token&&Date.now()<expires;
 function note(text){status=text;const el=document.getElementById('drive-status');if(el)el.textContent=text}
 function identity(){if(window.google?.accounts?.oauth2)return Promise.resolve();if(loading)return loading;loading=new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='https://accounts.google.com/gsi/client';script.onload=resolve;script.onerror=()=>{loading=null;script.remove();reject(Error('Не удалось загрузить вход Google. Проверьте интернет.'))};document.head.append(script)});return loading}
 async function api(path,options={}){
  if(!valid())throw Error('Войдите в Google Диск заново');
  const headers=new Headers(options.headers);headers.set('Authorization','Bearer '+token);
  const r=await fetch(path.startsWith('https://www.googleapis.com/')?path:'https://www.googleapis.com/drive/v3/'+path,{...options,headers});
  if(r.status===401){token='';expires=0;throw Error('Вход Google истёк. Подключите Диск заново.')}
  if(!r.ok){let message='';try{message=(await r.json()).error?.message||''}catch{}throw Error('Google Диск: '+r.status+(message?' · '+message:''))}return r;
 }
 async function list(query){let next='',all=[];do{const params=new URLSearchParams({q:query,fields:'nextPageToken,files(id,name,size,mimeType,appProperties,modifiedTime)',pageSize:'1000',spaces:'drive'});if(next)params.set('pageToken',next);const data=await(await api('files?'+params)).json();all.push(...data.files);next=data.nextPageToken||''}while(next);return all}
 const norm=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/ё/g,'е').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 async function key(song){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(norm(song.artist)+'|'+norm(song.title))))].map(x=>x.toString(16).padStart(2,'0')).join('')}
 async function refresh(){files=await list("trashed = false and appProperties has { key='firechordsAudio' and value='1' }")}
 async function ensureFolder(){if(folder)return folder;const found=await list("trashed = false and mimeType = 'application/vnd.google-apps.folder' and appProperties has { key='firechordsFolder' and value='1' }");if(found.length){folder=found[0].id;return folder}const r=await api('files?fields=id',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'FireChords — минусы',mimeType:'application/vnd.google-apps.folder',appProperties:{firechordsFolder:'1'}})});folder=(await r.json()).id;return folder}
 async function find(song){const k=await key(song);return files.filter(f=>f.appProperties?.songKey===k||f.appProperties?.songId===song.id).sort((a,b)=>String(b.modifiedTime).localeCompare(String(a.modifiedTime)))[0]}
 async function ensureLocal(song){
  if(!valid())return null;const existing=await trackGet(song.id);if(existing)return existing;
  const file=await find(song);if(!file)return null;
  if(+file.size>150*1024*1024)throw Error('Минус больше 150 МБ: '+file.name);
  const r=await api('files/'+encodeURIComponent(file.id)+'?alt=media'),buf=await r.arrayBuffer();
  if(file.size&&buf.byteLength!==+file.size)throw Error('Минус скачался не полностью: '+file.name);
  const rec={buf,name:file.name,type:file.mimeType||'audio/mpeg',size:buf.byteLength,added:Date.now()};await trackPut(song.id,rec);
  await store.patch(song.id,{track:{...song.track,name:file.name,driveId:file.id},updatedAt:Date.now()});return rec;
 }
 async function upload(song){
  const rec=await trackGet(song.id);if(!rec)return 'missing';if(await find(song))return 'exists';
  const blob=rec.blob||new Blob([rec.buf],{type:rec.type||'audio/mpeg'});if(blob.size>150*1024*1024)throw Error('Минус больше 150 МБ: '+song.title);
  const parent=await ensureFolder(),songKey=await key(song),name=rec.name||song.track?.name||song.title+'.mp3';
  const started=await api('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size,mimeType,appProperties,modifiedTime',{method:'POST',headers:{'Content-Type':'application/json','X-Upload-Content-Type':blob.type||'audio/mpeg','X-Upload-Content-Length':String(blob.size)},body:JSON.stringify({name,parents:[parent],appProperties:{firechordsAudio:'1',songKey,songId:song.id}})});
  const location=started.headers.get('Location');if(!location||!location.startsWith('https://www.googleapis.com/'))throw Error('Google не выдал адрес загрузки');
  const file=await(await api(location,{method:'PUT',headers:{'Content-Type':blob.type||'audio/mpeg'},body:blob})).json();files.push(file);
  await store.patch(song.id,{track:{...song.track,name,driveId:file.id},updatedAt:Date.now()});return 'uploaded';
 }
 async function sync(mode){
  if(running)throw Error('Синхронизация уже идёт');if(!valid())throw Error('Сначала войдите в Google Диск');
  running=true;let done=0,skipped=0,errors=0;
  try{await refresh();const songs=S.songs.filter(s=>!s.demo&&!String(s.id).startsWith('_'));for(let i=0;i<songs.length;i++){
    note((mode==='upload'?'Загрузка на Диск':'Скачивание')+': '+(i+1)+' / '+songs.length+' · '+songs[i].title);
    try{if(mode==='upload'){const result=await upload(songs[i]);if(result==='uploaded')done++;else skipped++}else{if(await trackGet(songs[i].id)){skipped++;continue}if(await ensureLocal(songs[i]))done++;else skipped++}}catch(e){errors++;note(e.message);if(!valid())throw e}
  }
  const current=S.cur&&findSong(S.cur);if(current&&S.view==='song'&&(!TR.el||TR.el.paused))await trackLoad(current);
  note((mode==='upload'?'Загружено на Диск: ':'Скачано на устройство: ')+done+'. Без изменений: '+skipped+'. Ошибок: '+errors+'.');
  }finally{running=false}
 }
 function connect(){
  if(valid()){sync('download').catch(e=>note(e.message));return}
  if(!window.google?.accounts?.oauth2){note('Подождите загрузки входа Google и нажмите ещё раз.');identity().catch(e=>note(e.message));return}
  const client=google.accounts.oauth2.initTokenClient({client_id:CLIENT_ID,scope:SCOPE,callback:result=>{
    if(result.error){note('Вход Google: '+result.error);return}token=result.access_token;grantedScopes=result.scope||'';expires=Date.now()+(+result.expires_in||3600)*1000-30000;files=[];folder='';note('Google Диск подключён.');sync('download').catch(e=>note(e.message));
  },error_callback:()=>note('Вход отменён или окно входа заблокировано браузером.')});client.requestAccessToken({prompt:''});
 }
 function open(){sheet.innerHTML='<div class="panel" role="dialog" aria-label="Google Диск — минусы"><div class="panel-top"><h2 class="ptitle">Google Диск · минусы</h2><button class="btn" data-act="close">Закрыть</button></div><p>Минусы хранятся в папке «FireChords — минусы» вашего Диска и скачиваются в память устройства для игры без интернета.</p><p id="drive-status" role="status"></p><div class="actions" style="flex-wrap:wrap"><button class="btn primary" data-drive="connect">Войти и скачать недостающие</button><button class="btn" data-drive="upload">Загрузить минусы этого устройства на Диск</button><button class="btn" data-drive="download">Скачать недостающие на это устройство</button><button class="btn" data-drive="disconnect">Отключить</button></div><p class="hint">Используйте один Google-аккаунт и одинаковые названия песен и исполнителей на устройствах. Уже имеющиеся файлы не заменяются и не удаляются. После замены минуса его облачную копию пока нужно удалить вручную в папке Диска и загрузить заново. Вход Google требуется при новом сеансе; офлайн-проигрывание скачанных файлов работает без входа.</p></div>';sheet.hidden=false;note(status);identity().catch(e=>note(e.message))}
 document.addEventListener('click',e=>{const b=e.target.closest('[data-drive]');if(!b)return;const action=b.dataset.drive;if(action==='connect')connect();else if(action==='disconnect'){if(running){note('Дождитесь окончания синхронизации.');return}token='';expires=0;grantedScopes='';readToken='';readExpires=0;files=[];folder='';note('Диск отключён. Скачанные минусы остались на устройстве.')}else sync(action).catch(e=>note(e.message))});

 async function uploadStemBlob(metadata,blob){
  if(blob.size>100*1024*1024)throw Error('Стем больше 100 МБ');
  const response=await api('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size,mimeType,appProperties',{method:'POST',headers:{'Content-Type':'application/json','X-Upload-Content-Type':blob.type||'application/octet-stream','X-Upload-Content-Length':String(blob.size)},body:JSON.stringify(metadata)});
  const location=response.headers.get('Location');if(!location||!location.startsWith('https://www.googleapis.com/'))throw Error('Не удалось начать загрузку стема');return (await api(location,{method:'PUT',headers:{'Content-Type':blob.type||'application/octet-stream'},body:blob})).json();
 }
 async function uploadStems(song,set,load,progress){
  const songKey=await key(song),existing=await list("trashed = false and appProperties has { key='firechordsStemManifest' and value='1' } and appProperties has { key='songKey' and value='"+songKey+"' } and appProperties has { key='sourceRevision' and value='"+set.revision+"' }");if(existing.length)return false;const parent=await ensureFolder(),setId=crypto.randomUUID(),tracks=[];
  for(let i=0;i<set.tracks.length;i++){progress('На Диск: '+(i+1)+' / '+set.tracks.length);const t=set.tracks[i],rec=await load(t);if(!rec?.blob)throw Error('Нет локального файла '+t.name);
   const f=await uploadStemBlob({name:t.name,parents:[parent],appProperties:{firechordsStem:'1',songKey,setId}},rec.blob);tracks.push({fileId:f.id,name:t.name,label:t.label,size:rec.blob.size,duration:t.duration});
  }
  const manifest={version:1,setId,tracks,duration:set.duration,sourceRevision:set.revision};
  await uploadStemBlob({name:song.artist+' — '+song.title+'.stems.json',parents:[parent],mimeType:'application/json',appProperties:{firechordsStemManifest:'1',songKey,setId,sourceRevision:set.revision}},new Blob([JSON.stringify(manifest)],{type:'application/json'}));return true;
 }
 async function downloadStems(song,save,progress){
  const songKey=await key(song),found=await list("trashed = false and appProperties has { key='firechordsStemManifest' and value='1' } and appProperties has { key='songKey' and value='"+songKey+"' }");
  const latest=found.sort((a,b)=>String(b.modifiedTime).localeCompare(String(a.modifiedTime)))[0];if(!latest)throw Error('На Диске нет набора стемов этой песни');
  const response=await api('files/'+encodeURIComponent(latest.id)+'?alt=media');const text=await response.text();if(text.length>100000)throw Error('Некорректный манифест стемов');const set=JSON.parse(text);
  if(set.version!==1||!Array.isArray(set.tracks)||!set.tracks.length||set.tracks.length>12||set.setId!==latest.appProperties.setId)throw Error('Некорректный набор стемов');let total=0;
  for(let i=0;i<set.tracks.length;i++){const t=set.tracks[i];if(typeof t.fileId!=='string'||typeof t.name!=='string'||typeof t.label!=='string'||!Number.isFinite(t.size)||t.size<=0||t.size>100*1024*1024)throw Error('Некорректная дорожка');total+=t.size;if(total>450*1024*1024)throw Error('Набор больше 450 МБ');
   progress('С Диска: '+(i+1)+' / '+set.tracks.length);const meta=await(await api('files/'+encodeURIComponent(t.fileId)+'?fields=id,size,appProperties')).json();if(meta.appProperties?.setId!==set.setId||meta.appProperties?.songKey!==songKey||+meta.size!==t.size)throw Error('Файл не соответствует набору');
   const blob=await(await api('files/'+encodeURIComponent(t.fileId)+'?alt=media')).blob();if(blob.size!==t.size)throw Error('Стем скачался не полностью');await save(t,blob);
  }return set;
 }


 function folderId(link){let url;try{url=new URL(link)}catch{throw Error('Вставьте ссылку на папку Google Диска')}const match=url.pathname.match(/\/folders\/([a-zA-Z0-9_-]+)/);if(url.protocol!=='https:'||url.hostname!=='drive.google.com'||!match)throw Error('Нужна ссылка вида https://drive.google.com/drive/folders/…');return match[1]}
 function authorizeFolderRead(){
  if(readToken&&Date.now()<readExpires)return Promise.resolve();
  if(valid()&&grantedScopes.split(/\s+/).includes(READ_SCOPE)){readToken=token;readExpires=expires;return Promise.resolve()}
  if(!window.google?.accounts?.oauth2){identity().catch(e=>note(e.message));return Promise.reject(Error('Вход Google загружается. Нажмите «Проверить папку» ещё раз через несколько секунд.'))}
  return new Promise((resolve,reject)=>{const client=google.accounts.oauth2.initTokenClient({client_id:CLIENT_ID,scope:READ_SCOPE,include_granted_scopes:false,callback:r=>{if(r.error){reject(Error('Google: '+r.error));return}if(!r.access_token){reject(Error('Google не выдал доступ на чтение'));return}readToken=r.access_token;readExpires=Date.now()+(+r.expires_in||3600)*1000-30000;resolve()},error_callback:()=>reject(Error('Вход отменён или окно Google заблокировано'))});client.requestAccessToken({prompt:''})});
 }
 async function folderRead(path){
  if(!readToken||Date.now()>=readExpires)throw Error('Повторите «Проверить папку», чтобы обновить доступ Google');const response=await fetch('https://www.googleapis.com/drive/v3/'+path,{headers:{Authorization:'Bearer '+readToken}});
  if(response.status===401){readToken='';throw Error('Доступ Google истёк. Нажмите «Проверить папку» заново.')}
  if(!response.ok)throw Error('Google Диск: '+response.status+'. Проверьте аккаунт и доступ к папке.');return response;
 }
 async function listStemFolder(link){
  const id=folderId(link);await authorizeFolderRead();const meta=await(await folderRead('files/'+encodeURIComponent(id)+'?supportsAllDrives=true&fields=id,name,mimeType')).json();if(meta.mimeType!=='application/vnd.google-apps.folder')throw Error('По ссылке должна быть папка');let tracks=[],next='';
  do{const params=new URLSearchParams({q:"'"+id+"' in parents and trashed = false",pageSize:'100',fields:'nextPageToken,files(id,name,size,mimeType)',supportsAllDrives:'true',includeItemsFromAllDrives:'true'});if(next)params.set('pageToken',next);const data=await(await folderRead('files?'+params)).json();tracks.push(...(data.files||[]).filter(f=>/\.wav$/i.test(f.name)));next=data.nextPageToken||'';if(tracks.length>24)throw Error('В папке слишком много WAV. Выберите папку одной песни.')}while(next);
  if(!tracks.length)throw Error('В папке не найдены WAV-файлы');return {folder:meta,tracks:tracks.map(f=>({...f,size:+f.size}))};
 }
 async function downloadFolderTrack(file){
  if(!/^[a-zA-Z0-9_-]+$/.test(file.id)||!Number.isFinite(file.size)||file.size<=0||file.size>100*1024*1024)throw Error('Некорректный или слишком большой WAV');const blob=await(await folderRead('files/'+encodeURIComponent(file.id)+'?alt=media&supportsAllDrives=true')).blob();if(blob.size!==file.size)throw Error('Файл скачался не полностью: '+file.name);return blob;
 }

 return {open,ensureLocal,connected:valid,uploadStems,downloadStems,folderId,listStemFolder,downloadFolderTrack,prepare:identity};
})();
