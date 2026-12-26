// FamiTracker modules, written here byte by byte.
import assert from 'node:assert/strict';
import {readFamiTracker,famiTrackerProject as convert,isFamiTracker,answer,API} from '../importer.mjs';
import {tracker} from './tracker.mjs';
const {newClock,advanceSong,projectFromJSON,noiseFrequency,transportTimeline,NOISE_TOP}=await tracker('engine');
const famiTrackerProject=(...args)=>{const {project,notes}=convert(...args);assert.deepEqual(structuredClone(project),project);return {project:projectFromJSON(structuredClone(project)),notes};};

const int=n=>[n&255,n>>8&255,n>>16&255,n>>24&255], ascii=s=>[...s].map(c=>c.charCodeAt(0)), pad=(s,n)=>[...ascii(s),...Array(n-s.length).fill(0)];
const block=(name,version,data)=>[...pad(name,16),...int(version),...int(data.length),...data];
// songs: [{name, speed, tempo, rows, frames, patterns: {'channel/index': {row: [note, octave, instrument, volume, ...[effect, parameter]]}}}], one effect column
function module({songs,chips=0,channels=[0,1,2,3,4],sequences=[],instruments=[['Lead',{}]],samples=[],n163=null,waves=1,extra=null,json=null,grooves=null,old=false,params=6,pal=0,rate=0}){
  const list=sequences.map(([kind,items,{loop=-1,release=-1,setting=0}={}],i)=>({kind,items,loop,release,setting,i}));
  return new Uint8Array([...ascii('FamiTracker Module'),...int(0x440),
    ...block('PARAMS',params,[chips,...int(channels.length),...int(pal),...int(rate),...(params<3?[]:int(1)),...(params<4?[]:[...int(4),...int(16)]),...(params>4&&chips&16?int(waves):[]),...(params<6?[]:int(32))]),
    ...(extra?block('PARAMS_EXTRA',2,[...int(extra[0]),extra[1]&255,extra[2]&255]):[]),...(json?block('JSON',1,[...ascii(JSON.stringify(json)),0]):[]),...(grooves?block('GROOVES',1,grooves):[]),
    ...block('INFO',1,[...pad('Test tune',32),...pad('Nobody',32),...pad('',32)]),
    ...block('HEADER',3,[songs.length-1,...songs.flatMap(s=>[...ascii(s.name??'New song'),0]),...channels.flatMap(id=>[id,...songs.map(()=>0)])]),
    ...block('INSTRUMENTS',old?2:6,[...int(instruments.length),...instruments.flatMap(([name,use],i)=>[...int(i),...(use.raw??[1,...int(5),...[0,1,2,3,4].flatMap(k=>use[k]===undefined?[0,0]:[1,use[k]]),...Array.from({length:96},(_,k)=>use.keys?.[k]??(old?[0,0]:[0,0,0])).flat()]),...int(name.length),...ascii(name)])]),
    ...block('SEQUENCES',6,[...int(list.length),...list.flatMap(s=>[...int(s.i),...int(s.kind),s.items.length,...int(s.loop),...s.items.map(n=>n&255)]),...list.flatMap(s=>[...int(s.release),...int(s.setting)])]),
    ...(n163?block('SEQUENCES_N163',1,n163):[]),
    ...block('FRAMES',3,songs.flatMap(s=>[...int(s.frames.length),...int(s.speed??6),...int(s.tempo??150),...int(s.rows??16),...s.frames.flat()])),
    ...block('PATTERNS',5,songs.flatMap((s,t)=>Object.entries(s.patterns).flatMap(([key,rows])=>{const [c,i]=key.split('/').map(Number);return [...int(t),...int(c),...int(i),...int(Object.keys(rows).length),
      ...Object.entries(rows).flatMap(([row,[note=0,octave=0,inst=64,vol=16,[effect,param]=[0,0]]])=>[...int(Number(row)),note,octave,inst,vol,effect,param])];}))),
    ...(samples.length?block('DPCM SAMPLES',1,[samples.length,...samples.flatMap(([name,bits],i)=>[i,...int(name.length),...ascii(name),...int(bits.length),...bits])]):[]),
    ...ascii('END')]);
}
const play=bytes=>{const {project,notes}=famiTrackerProject(readFamiTracker(bytes)),p={...project,songLoop:false},clock=newClock(project.voiceCount),out=[];for(;;){const f=advanceSong(clock,p);if(f.row===null)break;out.push(f.voices);}return {project,notes,out};};
const hz=v=>32.7032*2**((v.pitch+(v.fine??0)/256)/48), near=(v,f,cents=3)=>assert(Math.abs(1200*Math.log2(hz(v)/f))<cents,hz(v)+' Hz, wanted '+f);
const chip=(note,by=16)=>{const p=Math.round(1789773/16/32.7032/2**(note/12))-1;return 1789773/by/(p+1);};
const A3=[10,3,0,15], one=(patterns,more={})=>({songs:[{frames:[[0,0,0,0,0]],patterns,...more}]});

// One note: A-3 is 440 Hz, 12.5% pulse; the triangle sounds an octave lower; noise 15 is the fastest.
const a=play(module(one({'0/0':{0:A3},'2/0':{0:A3},'3/0':{0:[4,1,0,15],4:[1,0,0,8]}})));
assert.equal(a.project.voiceCount,3);assert.equal(a.project.tempo,150);assert.deepEqual(a.project.groove,[6]);assert.equal(a.out.length,96);
near(a.out[0][0],chip(45));assert.equal(a.out[0][0].duty,32);near(a.out[0][1],chip(45,32));assert.equal(a.out[0][1].duty,128);
assert.equal(noiseFrequency(a.out[0][2].noiseFreq),32000);assert(noiseFrequency(a.out[30][2].noiseFreq)<450);
assert.deepEqual(projectFromJSON(JSON.parse(JSON.stringify(a.project))),a.project);assert.equal(a.project.artist,'Nobody');assert.deepEqual(a.notes,[]);

// Instrument sequences: a volume list that waits at its release point, an arpeggio that loops, a fixed note.
const b=play(module({...one({'0/0':{0:A3,2:[13]},'1/0':{0:[1,3,1,15],8:[1,3,2,15]}}),sequences:[[0,[15,10,5,0],{release:1}],[1,[0,4,7],{loop:0}],[1,[57,0],{setting:1}]],instruments:[['Swell',{0:0}],['Chord',{1:1}],['Drum',{1:2}]]}));
const loud=b.out.map(v=>v[0]?.volume??0);assert(loud[0]>loud[1]&&loud[1]===loud[11]&&loud[11]>=loud[12]&&loud[13]<loud[12]&&loud[14]===0);
[0,4,7,0,4].forEach((n,i)=>near(b.out[i][1],chip(36+n)));near(b.out[48][1],chip(57));near(b.out[50][1],chip(36));

// Effects: 0xy, 3xx, Qxy, Pxx, Axy, Sxx, Gxx, 4xy.
const fx=(effect,param,cell=A3)=>[...cell,[effect,param]];
const c=play(module(one({'0/0':{0:fx(10,0x47),4:fx(10,0),6:fx(20,0x12),8:fx(6,2,[1,4,0,15]),12:fx(6,0,[0])},'1/0':{0:fx(13,0x7e),2:fx(13,0x80),3:fx(22,0x04),6:fx(22,0),7:fx(23,3),8:fx(14,4),10:fx(11,0x4f)}})));
[0,4,7,0].forEach((n,i)=>near(c.out[i][0],chip(45+n)));near(c.out[30][0],chip(45));near(c.out[47][0],chip(47));
assert(hz(c.out[48][0])>chip(45)&&hz(c.out[60][0])>hz(c.out[48][0]));near(c.out[71][0],chip(48));
near(c.out[0][1],1789773/16/(Math.round(1789773/16/440)+2),3);assert(c.out[20][1].volume<c.out[18][1].volume);
assert(c.out[44][1]?.volume>0&&!(c.out[45][1]?.volume>0));assert(!(c.out[51][1]?.volume>0));near(c.out[52][1],chip(45));
const wobble=c.out.slice(60,76).map(v=>hz(v[1]));assert(Math.max(...wobble)>chip(45)*1.2&&Math.min(...wobble)<chip(45)/1.2);

// Order: B jumps, D skips and starts later, C ends the song. The loop starts where the song returns to.
const jump=play(module({songs:[{frames:[[0,0,0,0,0],[1,0,0,0,0],[2,0,0,0,0]],patterns:{'0/0':{0:A3,7:[0,0,64,16,[3,4]]},'0/1':{4:A3,15:[0,0,64,16,[2,1]]},'0/2':{0:A3}}}]}));
assert.deepEqual(jump.project.patterns.map(p=>[p.name,p.rows.length]),[['Frame 00',8],['Frame 01',12],['Frame 01',16],['Frame 02 (not in the song)',16]]);
assert.equal(jump.project.songLoopStart,2);assert.equal(jump.project.songOrder.length,3);assert.match(jump.notes.join(),/never reaches/);
assert.equal(play(module(one({'0/0':{0:A3,3:[0,0,64,16,[4,0]]}}))).project.songLoop,false);

// Speed for a whole frame is a slot groove, in the middle of one it is written per row, like a new tempo.
const slot=play(module({songs:[{frames:[[0,0,0,0,0],[1,0,0,0,0]],patterns:{'0/0':{0:fx(1,3)},'0/1':{0:fx(1,8)}}}]}));
assert.deepEqual(slot.project.songSlots?.map(s=>s?.groove??slot.project.groove),[[3],[8]]);assert.equal(slot.out.length,16*11);
const change=play(module(one({'0/0':{0:A3,8:[0,0,64,16,[1,3]],12:[0,0,64,16,[1,75]]}})));
assert.deepEqual(change.project.patterns[0].frames,[...Array(8).fill(6),...Array(8).fill(0).map((_,i)=>i<4?3:6)]);
// Tempo 0 switches the tempo off: speed 5 is five ticks per row, and F28 is speed 40, not a tempo.
const free=play(module(one({'0/0':{0:A3,8:[0,0,64,16,[1,3]],12:[0,0,64,16,[1,40]]}},{speed:5,tempo:0})));
assert.equal(free.out.length,8*5+4*3+4*40);assert.equal(play(module(one({'0/0':{0:A3}},{speed:5,tempo:0}))).project.tempo,150);

// Samples: a falling tone becomes a pulse at its pitch, hiss becomes noise, and a key without a sample is left out.
const dmc=(ms,wave)=>{const n=Math.round(ms*33.144/8),bits=Array(n).fill(0);let level=64;for(let i=0;i<n*8;i++)if(wave(i/33144)>=level){bits[i>>3]|=1<<(i&7);level=Math.min(126,level+2);}else level=Math.max(0,level-2);return bits;};
let roll=9;const hiss=Array.from({length:900},()=>(roll=(roll*1103515245+12345)&0x7fffffff)>>16&1?100:28);const drums={samples:[['boom.dmc',dmc(100,t=>64+40*Math.exp(-t*12)*Math.sin(2*Math.PI*220*t))],['tss.dmc',dmc(100,t=>hiss[Math.floor(t*9000)%900])]],instruments:[['Kit',{keys:{36:[1,15,255],37:[2,15,255]}}]]};
const kit=play(module({...one({'0/0':{0:A3},'4/0':{0:[1,3,0,15],4:[2,3,0,16],8:[3,3,0,16],12:[14,0,64,16]}}),...drums}));
assert.equal(kit.project.voiceCount,2);assert.deepEqual(kit.notes,['DPCM samples became pulses and noise']);
for(const i of [0,1,2,3])near(kit.out[i][1],220,30);
assert(kit.out[0][1].volume>kit.out[3][1].volume&&kit.out[3][1].volume>0&&!(kit.out[8][1]?.volume>0));assert(kit.out[25][1].noiseFreq>0&&kit.out[25][1].volume>0);
assert.equal(kit.project.patterns[0].rows[0][1].base,144);assert.equal(kit.project.patterns[0].rows[8][1],null);
const mute=play(module(one({'0/0':{0:A3},'4/0':{0:[1,3,0,15]}})));assert.equal(mute.project.voiceCount,1);assert.deepEqual(mute.notes,['DPCM notes without a sample were left out']);

// The hardware sweep: twice per tick the period grows by a part of itself, so a tick has two pitches. Other voices are not disturbed.
const bent=(...halves)=>1789773/16/(halves.reduce((p,down)=>p+(p>>down),Math.round(1789773/16/440)-1)+1);
const sweep=play(module(one({'0/0':{0:fx(9,1),2:[0,0,64,8],4:A3,6:fx(8,0x12)},'1/0':{0:A3,8:[14]}},{speed:2})));
assert.equal(sweep.project.timingHz,120);assert.equal(sweep.out.length,16*4);[bent(),bent(1),bent(1,1),bent(1,1,1)].forEach((f,i)=>near(sweep.out[i][0],f));
assert(!(sweep.out[5][0]?.volume>0),'a period above 7FF is silent');for(let i=16;i<24;i++)near(sweep.out[i][0],chip(45));
const p0=Math.round(1789773/16/440)-1,p1=p0-(p0>>2)-1;[p0,p0,p1,p1].forEach((p,i)=>near(sweep.out[24+i][0],1789773/16/(p+1)));
for(let i=0;i<32;i++)near(sweep.out[i][1],chip(45));assert(!(sweep.out[32][1]?.volume>0));
assert.equal(play(module(one({'0/0':{0:fx(9,0)}}))).project.timingHz,60);

// Zxx on the sample channel turns triangle and noise down, and up again. Pulses have an output of their own.
const quiet=play(module(one({'0/0':{0:A3},'2/0':{0:A3},'3/0':{0:A3},'4/0':{4:[0,0,64,16,[15,0x7f]],8:[0,0,64,16,[15,0x80]]}}))),level=(tick,v)=>quiet.out[tick][v].volume*(quiet.out[tick][v].gain??1);
assert.deepEqual(quiet.notes,[]);assert.equal(level(24,0),level(0,0));for(const v of [1,2]){assert(level(24,v)/level(0,v)>.40&&level(24,v)/level(0,v)<.47);assert.equal(level(48,v),level(0,v));}

// Instruments of a chip that is switched off: skipped, and one with sequences plays them on the channel it is used on.
const seqs=on=>[...int(5),...[0,1,2,3,4].flatMap(k=>on===k?[1,0]:[0,0])],foreign=module({...one({'0/0':{0:A3,8:[10,3,2,15],12:[10,3,3,15]}}),
  instruments:[['Lead',{}],['FM',{raw:[3,...int(2),...Array(8).fill(1)]}],['Wave',{raw:[5,...seqs(1),...int(32),...int(0),...int(2),...Array(64).fill(7)]}],
    ['Disk',{raw:[4,...Array(96).fill(1),...Array(12).fill(0),...Array.from({length:3},()=>[2,...int(-1),...int(-1),...int(0),5,6]).flat()]}],['Last',{}]],
  n163:[...int(1),...int(0),...int(1),2,...int(0),...int(-1),...int(0),0,12]});
const kept=readFamiTracker(foreign);assert.deepEqual([...kept.instruments.values()].map(i=>i.chip+' '+i.name),['2A03 Lead','VRC7 FM','N163 Wave','FDS Disk','2A03 Last']);
const wave=play(foreign);[45,57,45,57].forEach((n,i)=>near(wave.out[48+i][0],chip(n)));near(wave.out[72][0],chip(45));

// Files of FamiTracker 0.3.6: older blocks, and a split of 21 between speed and tempo.
const aged=play(module({...one({'0/0':{0:A3,8:[0,0,64,16,[1,25]]}}),old:true,params:4}));near(aged.out[0][0],chip(45));assert.equal(aged.project.patterns[0].frames[12],36);
// 0CC and Dn: slides that count semitones, a tuning, and grooves.
const linear=play(module({...one({'0/0':{0:fx(16,8),2:[0,0,64,16,[16,0]],4:[1,2,0,15,[17,8]]}}),extra:[1,0,0]}));near(linear.out[11][0],chip(45+12*8/32),6);near(linear.out[24+11][0],chip(24-12*8/32),6);
const tuned=play(module({...one({'0/0':{0:A3}}),extra:[0,1,33]}));near(tuned.out[0][0],440*2**(1.33/12),5);
const swing=play(module({...one({'0/0':{0:A3,8:[0,0,64,16,[34,1]]}},{speed:0}),grooves:[2,0,2,7,5,1,3,4,4,2,1,1]}));assert.deepEqual(swing.project.patterns[0].frames,[7,5,7,5,7,5,7,5,4,4,2,4,4,2,4,4]);

// The other chips. The numbers of the channels in the file are not to be trusted.
const all={'0/0':{0:A3},'5/0':{0:A3}}, frame=n=>({frames:[Array(n).fill(0)]});
const sunsoft=play(module({...one({...all,'6/0':{0:fx(18,3)},'7/0':{0:[10,3,0,12,[18,2]],2:[0,0,64,16,[39,31]]}},frame(8)),chips:32,channels:[0,1,2,3,4,5,6,7]})),of=(song,name,tick)=>song.out[tick][song.project.mixer.findIndex(v=>v.name===name)];
near(of(sunsoft,'5B square 1',0),220);assert.equal(of(sunsoft,'5B square 1',0).duty,128);near(of(sunsoft,'5B square 2',0),220);assert(of(sunsoft,'5B square 2',0).noiseFreq>0&&of(sunsoft,'5B square 2',0).duty===128);
assert.equal(of(sunsoft,'5B square 3',0).duty,255);assert(of(sunsoft,'5B square 3',20).noiseFreq>of(sunsoft,'5B square 3',0).noiseFreq);
assert(of(sunsoft,'5B square 1',0).volume>of(sunsoft,'Pulse 1',0).volume);
// An envelope that repeats 100 times a second is a sound of its own; one that does not repeat fades.
const buzz=play(module({...one({'5/0':{0:fx(18,4),1:[0,0,64,16,[32,35]],2:[0,0,64,16,[30,8]],8:[0,0,64,16,[18,5]],9:[0,0,64,16,[31,2]],10:[0,0,64,16,[30,1]]}},frame(8)),chips:32,channels:[0,1,2,3,4,5,6,7]}));near(buzz.out[14][0],1789773/16/32/35,5);assert(buzz.out[60][0].volume>20*(buzz.out[95][0]?.volume??0));
const table=[...int(5),...Array(10).fill(0),...int(32),...int(0),...int(2),...Array.from({length:32},(_,i)=>i<8?15:0),...Array.from({length:32},(_,i)=>i%16<8?15:0)];
const namco=play(module({...one({'5/0':{0:A3,4:[10,3,0,15,[18,1]]},'6/0':{0:A3}},frame(7)),chips:16,waves:2,channels:[0,1,2,3,4,11,12],instruments:[['Wave',{raw:[5,...table]}]]}));
near(namco.out[0][0],220);assert(Math.abs(namco.out[0][0].duty-64)<3);near(namco.out[24][0],440,8);
const louder=play(module({...one({...all},frame(6)),chips:16,channels:[0,1,2,3,4,11],instruments:[['Wave',{raw:[5,...table]}]],json:{'n163-offset':-60}})),plain=play(module({...one({...all},frame(6)),chips:16,channels:[0,1,2,3,4,11],instruments:[['Wave',{raw:[5,...table]}]]}));
const ratio=s=>of(s,'N163 wave 1',0).volume/of(s,'Pulse 1',0).volume;assert(Math.abs(ratio(louder)/ratio(plain)-.5)<.03);
// FM: a note rings on after it was let go, and the two bent patches differ in width.
const fm=play(module({...one({'5/0':{0:[10,3,0,15],8:[14]},'6/0':{0:[10,3,1,15]}},frame(11)),chips:2,channels:[0,1,2,3,4,20,21,22,23,24,25],instruments:[['Bell',{raw:[3,...int(3),...Array(8).fill(0)]}],['Own',{raw:[3,...int(0),1,33,63,0,240,240,0,15]}]]}));
near(fm.out[5][0],1789773/16/(Math.round(1789773/16/220)),12);assert(fm.out[50][0].volume>0&&fm.out[90][0].volume<fm.out[50][0].volume);assert.equal(fm.out[5][1].duty,128);

// 50 Hz: at the same tempo a row has fewer, longer ticks.
const pal=play(module({...one({'0/0':{0:A3}}),pal:1}));assert.equal(pal.project.timingHz,50);assert.equal(transportTimeline({...pal.project,songLoop:false}).ticks,16*5);near(pal.out[0][0],440,6);

// Several songs in one file, and files that are refused in words.
const two=readFamiTracker(module({songs:[{name:'First',frames:[[0,0,0,0,0]],patterns:{'0/0':{0:A3}}},{name:'Second',rows:8,frames:[[0,0,0,0,0]],patterns:{'0/0':{0:[1,3,0,15]}}}]}));
assert.deepEqual(two.songs.map(s=>s.name),['First','Second']);assert.equal(famiTrackerProject(two,1).project.name,'Test tune · Second');assert.equal(famiTrackerProject(two,1).project.patterns[0].rows.length,8);
const good=module(one({'0/0':{0:A3}}));assert(isFamiTracker(good));assert(!isFamiTracker(new Uint8Array([1,2,3])));
assert.throws(()=>readFamiTracker(new Uint8Array(40)),/not a FamiTracker/);assert.throws(()=>readFamiTracker(module({...one({'0/0':{0:A3}},{frames:[[0,0,0,0,0,0]]}),chips:4,channels:[0,1,2,3,4,19]})),/FDS/);
assert.throws(()=>readFamiTracker(module({...one({'0/0':{0:A3}}),params:10})),/unknown version/);assert.throws(()=>famiTrackerProject(readFamiTracker(module(one({})))),/no notes/);
for(let n=20;n<good.length-3;n+=7)assert.throws(()=>famiTrackerProject(readFamiTracker(good.slice(0,n))),Error);
// Numbers that would keep it busy forever.
assert.throws(()=>readFamiTracker(module(one({'0/0':{0:A3}},{speed:3e8}))),/damaged in FRAMES/);
assert.throws(()=>famiTrackerProject(readFamiTracker(module(one({'0/0':{0:A3}},{speed:255,tempo:1,rows:256})))),/hours long/);
// The plugin protocol.
assert.equal(NOISE_TOP,(await import('../importer.mjs')).NOISE_TOP);
const ask=(bytes,more={})=>answer({api:API,name:'a.ftm',bytes:bytes.buffer,...more}),many=module({songs:[{name:'First',frames:[[0,0,0,0,0]],patterns:{'0/0':{0:A3}}},{name:'',frames:[[0,0,0,0,0]],patterns:{'0/0':{0:A3}}}]});
assert.deepEqual(Object.keys(ask(good)),['project','notes']);assert.deepEqual(ask(many),{songs:['First','Song 2']});assert.equal(ask(many,{song:0}).project.name,'Test tune · First');
assert.equal(ask(good,{name:'C:\\x\\my_tune.ftm.0cc'}).project.name,'Test tune');{const plain=good.slice(),at=plain.indexOf(84,60);plain.fill(0,at,at+9);assert.equal(ask(plain,{name:'my_tune.ftm.0cc'}).project.name,'my tune');assert.equal(ask(plain,{name:undefined}).project.name,'FamiTracker song');}
assert.match(ask(many,{song:7}).error,/no such song/);assert.match(ask(new Uint8Array(40)).error,/not a FamiTracker/);assert.match(answer({api:99,bytes:good.buffer}).error,/update/);
console.log('PASS: FamiTracker modules: pitches, sequences, effects, order, speed and tempo changes, PAL, several songs, sweeps, Zxx, instruments of other chips, older files, linear pitch, grooves, 5B, N163, VRC7, refused files');
