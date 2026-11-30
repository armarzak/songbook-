/* Long PCM WAV sets: decode a bounded window, schedule every stem on one clock. */
(function(root){
 const CHUNK=2,AHEAD=8;
 const text=(a,p,n)=>String.fromCharCode(...a.subarray(p,p+n));
 async function waveLayout(blob){
  const head=new Uint8Array(await blob.slice(0,12).arrayBuffer());
  if(text(head,0,4)!=='RIFF'||text(head,8,4)!=='WAVE')throw Error('Нужен WAV-файл');
  let fmt=null,dataOffset=0,dataSize=0;
  for(let p=12;p+8<=blob.size;){
   const h=new Uint8Array(await blob.slice(p,p+8).arrayBuffer()),v=new DataView(h.buffer),id=text(h,0,4),size=v.getUint32(4,true);
   if(p+8+size>blob.size)throw Error('WAV повреждён');
   if(id==='fmt '){if(size<16||size>65536)throw Error('Некорректный формат WAV');fmt=new Uint8Array(await blob.slice(p+8,p+8+size).arrayBuffer())}
   if(id==='data'){dataOffset=p+8;dataSize=size}
   if(fmt&&dataOffset)break;p+=8+size+(size%2);
  }
  if(!fmt||!dataSize)throw Error('В WAV нет аудио');
  const v=new DataView(fmt.buffer),format=v.getUint16(0,true),channels=v.getUint16(2,true),rate=v.getUint32(4,true),align=v.getUint16(12,true),bits=v.getUint16(14,true);
  let encoding=format;
  if(format===65534){const guid=[0,0,16,0,128,0,0,170,0,56,155,113];if(fmt.length<40||v.getUint16(16,true)<22||!guid.every((n,i)=>fmt[28+i]===n))throw Error('Неподдерживаемый WAV');encoding=v.getUint32(24,true)}
  if(![1,3].includes(encoding)||![1,2].includes(channels)||rate<8000||rate>192000||![8,16,24,32].includes(bits)||(encoding===3&&bits!==32)||align!==channels*bits/8||dataSize%align)throw Error('Для длинных стемов нужен WAV PCM или Float, моно или стерео');
  return {blob,fmt,encoding,dataOffset,dataSize,align,rate,channels,duration:dataSize/align/rate};
 }
 async function waveChunk(layout,start,seconds=CHUNK){
  const first=Math.round(start*layout.rate),last=Math.min(layout.dataSize/layout.align,Math.round((start+seconds)*layout.rate));
  if(last<=first)return null;
  const size=(last-first)*layout.align,fmt=layout.fmt,pad=fmt.length%2,fact=layout.encoding===3?12:0,header=new Uint8Array(28+fmt.length+pad+fact),v=new DataView(header.buffer);
  header.set([82,73,70,70]);v.setUint32(4,header.length+size+(size%2)-8,true);header.set([87,65,86,69,102,109,116,32],8);v.setUint32(16,fmt.length,true);header.set(fmt,20);let p=20+fmt.length+pad;
  if(fact){header.set([102,97,99,116],p);v.setUint32(p+4,4,true);v.setUint32(p+8,last-first,true);p+=12}header.set([100,97,116,97],p);v.setUint32(p+4,size,true);
  const audio=layout.blob.slice(layout.dataOffset+first*layout.align,layout.dataOffset+last*layout.align);
  return new Blob([header,audio,...(size%2?[new Uint8Array(1)]:[])],{type:'audio/wav'}).arrayBuffer();
 }
 class StreamMixer extends root.FCStemsCore.Mixer{
  constructor(context,tracks,destination,decode){
   super(context,tracks,destination);this.decode=decode;this.epoch=0;this.timer=0;this.preparing=false;this.streaming=true;this.next=0;this.underruns=0;
  }
  get bufferBytes(){return this.sources.reduce((n,s)=>n+(s.buffer?s.buffer.length*s.buffer.numberOfChannels*4:0),0)}
  async group(start){return Promise.all(this.tracks.map(async track=>{if(start>=track.buffer.duration)return null;const raw=await waveChunk(track.layout,start);if(!raw)return null;return {track,buffer:await this.decode(raw)}}))}
  schedule(group,start){
   const target=this.when+start-this.position;
   if(target<this.context.currentTime-.001)this.underruns++;
   for(const item of group){if(!item)continue;const {track,buffer}=item,late=Math.max(0,this.context.currentTime+.005-target);if(late>=buffer.duration){this.underruns++;continue}
    const source=this.context.createBufferSource();source.buffer=buffer;source.connect(track.gain);source.onended=()=>{source.disconnect();const i=this.sources.indexOf(source);if(i>=0)this.sources.splice(i,1)};
    source.start(target+late,late);this.sources.push(source);
   }
  }
  async play(){
   if(this.playing)return;if(this.position>=this.duration)this.position=0;
   const run=++this.epoch;this.playing=true;this.preparing=true;this.when=Infinity;
   try{const first=await this.group(this.position);if(run!==this.epoch||!this.playing)return;
    this.when=this.context.currentTime+.08;this.preparing=false;this.schedule(first,this.position);this.next=this.position+CHUNK;this.pump(run);
   }catch(e){if(run===this.epoch){this.pause();throw e}}
  }
  async pump(run){
   try{if(run===this.epoch&&this.time()>=this.duration){this.pause();return}while(run===this.epoch&&this.playing&&this.next<this.duration&&this.next<this.time()+AHEAD){
     // After a throttled tab resumes, skip expired windows without moving the common clock.
     if(this.next+CHUNK<=this.time()){this.next=this.position+Math.floor((this.time()-this.position)/CHUNK)*CHUNK;this.underruns++}
     const start=this.next,group=await this.group(start);if(run!==this.epoch||!this.playing)return;this.schedule(group,start);this.next=start+CHUNK;
    }
    if(run===this.epoch&&this.playing)this.timer=setTimeout(()=>this.pump(run),200);
   }catch(e){if(run===this.epoch){this.pause();this.onerror?.(e)}}
  }
  pause(){++this.epoch;clearTimeout(this.timer);this.timer=0;this.preparing=false;super.pause()}
  seek(time){const playing=this.playing;this.pause();this.position=Math.min(this.duration,Math.max(0,time));if(playing&&this.position<this.duration)return this.play()}
 }
 root.FCStemsCore.waveLayout=waveLayout;root.FCStemsCore.waveChunk=waveChunk;root.FCStemsCore.StreamMixer=StreamMixer;
})(typeof window==='undefined'?globalThis:window);
