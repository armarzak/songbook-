/* Screen navigation lives in browser history; rendering and editing do not add duplicate entries. */
window.FCNavigation=(()=>{
  const marker='fireChordsNavigation',saved=history.state?.[marker];
  let active=null,restoring=false,pending=!!saved,scrollTimer=0;
  const records=new Map();
  try{history.scrollRestoration='manual'}catch{}
  const key=r=>r.view+'|'+(r.id||'')+'|'+(r.view==='shape'?JSON.stringify([r.shape?.name,r.shape?.vi]):'');
  function fields(){return [...app.querySelectorAll('input[id],textarea[id],select[id]')].filter(e=>e.type!=='file'&&e.type!=='password').map(e=>({id:e.id,value:e.value,checked:e.checked}))}
  function capture(){return {view:S.view,id:S.view==='song'?S.cur:S.view==='edit'?(document.getElementById('form')?.dataset.editId||null):null,q:S.q||'',tag:S.tag||null,sort:S.sort,y:SCR.scrollTop,form:['edit','import','shape'].includes(S.view)?fields():null,tags:S.view==='edit'?[...ED.tags]:null,shape:S.view==='shape'?{name:SE.orig,vi:SE.vi,frets:[...SE.frets],base:SE.base}:null}}
  function write(route,replace){const entry={...route,entry:route.entry||crypto.randomUUID()};history[replace?'replaceState':'pushState']({...history.state,[marker]:entry},'');active=entry;records.set(entry.entry,entry)}
  function update(){if(!active||restoring||pending)return;const now=capture();if(key(now)!==key(active))return;Object.assign(active,now);records.set(active.entry,{...active});if(history.state?.[marker]?.entry===active.entry)history.replaceState({...history.state,[marker]:active},'')}
  function observe(){if(restoring||pending||!S.loaded)return;const next=capture();if(!active){write(next,true);return}if(key(next)===key(active)){update();return}write(next,false)}
  function restore(route){
    if(!S.loaded){pending=true;setTimeout(()=>restore(route),50);return}
    restoring=true;pending=false;
    try{
      closeSheet();if(S.stage)exitStage();stopScroll();
      S.q=typeof route.q==='string'?route.q:'';S.tag=route.tag||null;if(['title','artist','new'].includes(route.sort))S.sort=route.sort;
      switch(route.view){
        case 'song':if(findSong(route.id))renderSong(route.id);else{S.cur=null;renderList()}break;
        case 'settings':renderSettings();break;
        case 'chart':renderChart();break;
        case 'circle':renderCircle();break;
        case 'scales':renderScales();break;
        case 'tuner':renderTuner();break;
        case 'metronome':renderMetronome();break;
        case 'drums':renderDrums();break;
        case 'edit':S.cur=route.id||null;renderEditor(route.id&&findSong(route.id)?route.id:null);break;
        case 'import':renderImport();break;
        case 'shape':renderShapeEditor(route.shape?.name,route.shape?.vi);if(route.shape){SE.frets=route.shape.frets;SE.base=route.shape.base;fillShapeEditor()}break;
        default:S.cur=null;renderList();
      }
      for(const f of route.form||[]){const el=document.getElementById(f.id);if(el&&el.closest('#app')&&el.type!=='file'){el.value=f.value;if(el.type==='checkbox')el.checked=f.checked}}
      if(route.view==='edit'&&route.tags){ED.tags=route.tags;fillTagpick()}
      if(route.view==='import'&&document.getElementById('imp-src')?.value)fillImport();
      active={...capture(),y:route.y||0,entry:route.entry||crypto.randomUUID()};records.set(active.entry,active);
      history.replaceState({...history.state,[marker]:active},'');
      requestAnimationFrame(()=>{SCR.scrollTop=Math.max(0,route.y||0)});
    }finally{queueMicrotask(()=>{restoring=false})}
  }
  addEventListener('popstate',e=>{if(!e.state?.[marker])return;if(active)records.set(active.entry,{...active,...capture(),entry:active.entry});const route=e.state[marker];restore(records.get(route.entry)||route)});
  // Capture the departing screen before existing click handlers mutate S or replace the DOM.
  document.addEventListener('click',update,true);
  document.addEventListener('input',()=>queueMicrotask(update));document.addEventListener('change',()=>queueMicrotask(update));
  SCR.addEventListener('scroll',()=>{clearTimeout(scrollTimer);scrollTimer=setTimeout(update,120)},{passive:true});
  new MutationObserver(observe).observe(app,{childList:true});
  if(saved)restore(saved);else{const init=()=>{if(S.loaded)observe();else setTimeout(init,50)};init()}
  return {current:()=>active?.view};
})();
