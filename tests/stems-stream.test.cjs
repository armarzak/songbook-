const assert=require('node:assert/strict');
require('../stems-core.js');require('../stems-stream.js');
const core=FCStemsCore,flush=()=>new Promise(r=>setImmediate(r));
function wav(duration=7.25,format=1){
 const rate=8000,channels=2,frames=duration*rate,b=Buffer.alloc(54+frames*4);
 b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEJUNK',8);b.writeUInt32LE(1,16);b[20]=7;
 b.write('fmt ',22);b.writeUInt32LE(16,26);b.writeUInt16LE(format,30);b.writeUInt16LE(channels,32);b.writeUInt32LE(rate,34);b.writeUInt32LE(rate*4,38);b.writeUInt16LE(4,42);b.writeUInt16LE(16,44);b.write('data',46);b.writeUInt32LE(frames*4,50);
 for(let i=0;i<frames;i++){b.writeInt16LE(i%32000,54+i*4);b.writeInt16LE(-(i%32000),56+i*4)}return new Blob([b]);
}
function audioContext(){const starts=[];return {starts,currentTime:1,destination:{},createGain:()=>({gain:{setTargetAtTime(v){this.target=v}},connect(){},disconnect(){}}),createBufferSource:()=>({connect(){},disconnect(){this.disconnected=true},start(when,offset){starts.push({when,offset,source:this})},stop(){this.stopped=true}})}}
(async()=>{
 const reads=[],blob=wav(),tracked={size:blob.size,slice(a,b){reads.push(b-a);return blob.slice(a,b)}},layout=await core.waveLayout(tracked);
 assert.equal(layout.duration,7.25);assert.equal(layout.dataOffset,54);assert.ok(reads.every(n=>n<=16),'headers are read without loading whole WAV');
 const pieces=[];for(let start=0;start<layout.duration;start+=2){const raw=await core.waveChunk(layout,start),part=await core.waveLayout(new Blob([raw]));pieces.push(Buffer.from(raw).subarray(part.dataOffset,part.dataOffset+part.dataSize))}
 assert.deepEqual(Buffer.concat(pieces),Buffer.from(await blob.arrayBuffer()).subarray(54),'chunks retain exact stereo PCM including the last partial window');
 const seekRaw=await core.waveChunk(layout,3.125),seekPart=await core.waveLayout(new Blob([seekRaw]));assert.equal(new DataView(seekRaw).getInt16(seekPart.dataOffset,true),25000,'seek reads the correct source frame');
 await assert.rejects(core.waveLayout(wav(1,17)),/PCM/);await assert.rejects(core.waveLayout(blob.slice(0,blob.size-1)),/повреждён/);
 // Logic can export Float32 and WAVE_FORMAT_EXTENSIBLE; keep valid standalone chunk headers.
 const float=Buffer.alloc(44+128);float.write('RIFF');float.writeUInt32LE(float.length-8,4);float.write('WAVEfmt ',8);float.writeUInt32LE(16,16);float.writeUInt16LE(3,20);float.writeUInt16LE(2,22);float.writeUInt32LE(8000,24);float.writeUInt32LE(64000,28);float.writeUInt16LE(8,32);float.writeUInt16LE(32,34);float.write('data',36);float.writeUInt32LE(128,40);
 for(let i=0;i<16;i++){float.writeFloatLE(.25,44+i*8);float.writeFloatLE(-.5,48+i*8)}
 const floatPart=await core.waveChunk(await core.waveLayout(new Blob([float])),0),floatInfo=await core.waveLayout(new Blob([floatPart]));assert.equal(floatInfo.encoding,3);assert.equal(floatInfo.dataOffset,56,'Float32 chunks include a fact sample count');
 const ext=Buffer.alloc(68+128);float.copy(ext,0,0,36);ext.writeUInt32LE(ext.length-8,4);ext.writeUInt32LE(40,16);ext.writeUInt16LE(65534,20);ext.writeUInt16LE(22,36);ext.writeUInt16LE(32,38);ext.writeUInt32LE(3,40);ext.set([3,0,0,0,0,0,16,0,128,0,0,170,0,56,155,113],44);ext.write('data',60);ext.writeUInt32LE(128,64);float.copy(ext,68,44);const extInfo=await core.waveLayout(new Blob([ext]));assert.equal(extInfo.encoding,3);assert.equal((await core.waveLayout(new Blob([await core.waveChunk(extInfo,0)]))).duration,.002);
 const ctx=audioContext(),decode=async raw=>{const p=await core.waveLayout(new Blob([raw]));return {duration:p.duration,length:Math.round(p.duration*22050),numberOfChannels:p.channels}},tracks=Array.from({length:6},(_,i)=>({id:String(i),buffer:{duration:400},layout,volume:1}));
 // The long layout repeats real PCM chunks to exercise scheduling without allocating 400 s buffers.
 const longBlob=wav(400),longLayout=await core.waveLayout(longBlob);for(const t of tracks)t.layout=longLayout;
 const mixer=new core.StreamMixer(ctx,tracks,null,decode);await mixer.play();for(let i=0;i<20&&mixer.sources.length<24;i++)await flush();
 assert.equal(mixer.streaming,true);assert.equal(ctx.starts.length,24,'only eight seconds across six tracks are scheduled');
 for(let g=0;g<4;g++)assert.equal(new Set(ctx.starts.slice(g*6,g*6+6).map(s=>s.when)).size,1,'every stem starts each window at the same audio-clock instant');
 assert.ok(mixer.bufferBytes<10*1024*1024,'decoded buffers stay below 10 MiB for six 6:40 stereo stems');
 tracks[1].solo=true;mixer.apply();assert.equal(tracks[0].gain.gain.target,0);assert.equal(tracks[1].gain.gain.target,1);tracks[1].mute=true;mixer.apply();assert.equal(tracks[1].gain.gain.target,0);
 await mixer.seek(398);assert.equal(mixer.time(),398);assert.equal(mixer.sources.length,6,'seek discards the old window and schedules the final two seconds');
 ctx.currentTime=mixer.when+1;assert.equal(mixer.time(),399);mixer.pause();const paused=mixer.time();ctx.currentTime+=10;assert.equal(mixer.time(),paused);assert.equal(mixer.sources.length,0);assert.equal(mixer.bufferBytes,0);assert.equal(mixer.timer,0);
 // Stale decodes must never restart playback after pause or navigation.
 let releases=[];const pending=new core.StreamMixer(ctx,tracks,null,raw=>new Promise(resolve=>releases.push(async()=>resolve(await decode(raw)))));
 const starting=pending.play();for(let i=0;i<30&&releases.length<6;i++)await flush();assert.equal(pending.preparing,true);pending.dispose();const before=ctx.starts.length;await Promise.all(releases.map(f=>f()));await starting;assert.equal(ctx.starts.length,before);assert.equal(pending.playing,false);
 mixer.dispose();console.log('PASS bounded stereo WAV windows, PCM continuity, exact source-frame seek, common clock, six 6:40 stems under 10 MiB, gain routing and cancellation');
})().catch(e=>{console.error(e);process.exitCode=1});
