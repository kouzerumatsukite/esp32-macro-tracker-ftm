// The expert conversion: samples as they are, waves from several voices, finer steps.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readFamiTracker,famiTrackerProject,answer,KINDS} from '../importer.mjs';
import {tracker} from './tracker.mjs';
import {module} from './module.mjs';
const {newClock,advanceSong,projectFromJSON,engineHz}=await tracker('engine'), {PwmRenderer}=await tracker('audio-buffer');
const A3=[10,3,0,15], one=(patterns,more={})=>({songs:[{frames:[[0,0,0,0,0]],patterns,...more}]}), TRI='Triangle';
const read=options=>readFamiTracker(module(options));
function play(m,options,most=Infinity){
  const {project,notes}=famiTrackerProject(m,0,options);assert.deepEqual(structuredClone(project),project);
  const p=projectFromJSON(structuredClone(project)),clock=newClock(p.voiceCount),ticks=[];
  while(ticks.length<most){const f=advanceSong(clock,{...p,songLoop:false});if(f.row===null)break;ticks.push(f.voices);}
  return {p,notes,ticks,names:p.mixer.map(v=>v.name),hz:engineHz(p)};
}
// Voices of one channel, rendered by the tracker and added up.
function sound({p,ticks,hz,names},name,rate=48000){
  const mine=names.flatMap((n,v)=>n===name||n.startsWith(name+' +')?[v]:[]),r=new PwmRenderer(rate,p.voiceCount),out=[];let at=0;
  ticks.forEach((voices,t)=>{const end=Math.floor((t+1)*rate/hz),n=end-at,ch=voices.map(()=>new Float32Array(n));at=end;r.render(ch,0,n,voices);for(let i=0;i<n;i++)out.push(mine.reduce((sum,v)=>sum+ch[v][i],0));});
  return out;
}
const partial=(x,f,rate=48000)=>{let re=0,im=0;x.forEach((v,i)=>{const w=.5-.5*Math.cos(2*Math.PI*i/x.length),a=2*Math.PI*f*i/rate;re+=v*w*Math.cos(a);im+=v*w*Math.sin(a);});return Math.hypot(re,im);};
const close=(x,y)=>{let xy=0,xx=0,yy=0;for(let i=0;i<Math.min(x.length,y.length);i++){xy+=x[i]*y[i];xx+=x[i]**2;yy+=y[i]**2;}return -10*Math.log10(1-xy*xy/xx/yy);};   // dB of sound over difference

// Without a wish, or with the first choice of everything, nothing changes.
const plugin=JSON.parse(readFileSync(new URL('../plugin.json',import.meta.url))),first=Object.fromEntries(plugin.options.map(o=>[o.id,o.choices[0].id]));
const plain=one({'0/0':{0:A3,8:[1,4,0,9]},'2/0':{0:A3,3:[0,0,64,16,[6,3]],6:[14],8:[1,3,0,15],12:[5,2,0,15]},'3/0':{4:[3,0,0,12]}});
assert.deepEqual(famiTrackerProject(read(plain),0,first),famiTrackerProject(read(plain)));
assert.deepEqual(answer({api:1,name:'a.ftm',bytes:module(plain),options:first}),answer({api:1,name:'a.ftm',bytes:module(plain)}));

// A triangle from two, three and four pulses: the third partial of a square is at -9.5 dB, that of a triangle at -19.
let before;
for(const [layers,most] of [['2',-11.5],['3',-15.5],['4',-16]]){
  const s=play(read(plain),{layers});assert.equal(s.p.voiceCount,2+Number(layers));assert.deepEqual(s.names.slice(1,3),[TRI,TRI+' +1']);assert.match(s.notes.join(),/extra voice/);
  const x=sound(s,TRI).slice(0,14000),f=1789773/32/(Math.round(1789773/16/440)),third=20*Math.log10(partial(x,3*f)/partial(x,f)),even=20*Math.log10(partial(x,2*f)/partial(x,f));
  assert(third<most&&even<-35,layers+' pulses: '+third.toFixed(1)+' '+even.toFixed(1));before=third;
}
// Slides, new volumes and loops keep the pulses where they belong: the places of all voices are only set after silence.
function locked(s,name){
  const mine=s.names.flatMap((n,v)=>n===name||n.startsWith(name+' +')?[v]:[]),place=mine.map(()=>0);let was=false,sets=0;const seen=new Set();
  for(const voices of s.ticks){
    const now=mine.map(v=>voices[v]);if(!now[0]){was=false;continue;}
    now.forEach((x,k)=>{if(x.phaseSet!==undefined)place[k]=x.phaseSet;if(x.phaseAdd)place[k]=place[k]+x.phaseAdd&255;});
    if(now[0].phaseSet!==undefined){assert(now.every(x=>x.phaseSet!==undefined));if(was&&!now[0].trigger)assert.fail('a place was set while the voice sounds');sets++;}
    was=now[0].volume>0;if(!now.every(x=>x.volume&&x.duty)){continue;}
    assert(now.every(x=>x.pitch===now[0].pitch&&(x.fine??0)===(now[0].fine??0)),'one pitch');
    seen.add(now.map((x,k)=>x.duty+':'+(place[k]-place[0]&255)).join(' '));
  }
  return {sets,seen:seen.size};
}
const slides=read(one({'2/0':{0:A3,1:[0,0,64,16,[10,0x47]],3:[0,0,64,16,[10,0]],4:[0,0,64,16,[11,0x4f]],6:[0,0,64,16,[7,9]],9:[3,3,0,15],11:[14],13:[5,4,0,15]}}));
assert.deepEqual(locked(play(slides,{layers:'3'}),TRI),{sets:2,seen:1});

// Samples: a tone that fades, drawn by one voice and by two, against the sample itself.
const tone=(length,f,fade)=>{const bits=new Uint8Array(length);let level=32;for(let i=0;i<length*8;i++){const want=32+28*Math.sin(2*Math.PI*f*i/33143.9)*Math.exp(-i/fade);const up=want>level;if(up)bits[i>>3]|=1<<(i&7);level+=up?1:-1;}return [...bits];};
const wave=bits=>{let level=64;const out=[];for(let i=0;i<bits.length*8;i++){level=Math.max(0,Math.min(127,level+(bits[i>>3]>>(i&7)&1?2:-2)));out.push(1/(1/(7.5/8227+level/22638)+100));}return out;};   // as the mixer of the NES gives it
const at48=(list,loops)=>{const n=Math.floor(list.length*48000/33143.9*loops);return Array.from({length:n},(_,i)=>list[Math.floor((i+.5)*33143.9/48000)%list.length]);};
const level0=(list,hz=35)=>{const a=Math.exp(-2*Math.PI*hz/48000);let y=0,b=list[0];return list.map(x=>{y=a*(y+x-b);b=x;return y;});};
const low=list=>{let y=0,z=0;return list.map(x=>(y+=.4*(x-y),z+=.4*(y-z)));};
const bits=tone(497,180,5000),keys=loop=>[['Drum',{keys:{36:[1,loop?15|128:15,64]}}]],drum=(loop,b)=>read({...one({'4/0':{0:[1,3,0,16]}},{rows:16}),samples:[['tone',b]],instruments:keys(loop)});
const results=['wave','wave2'].map((samples,i)=>{
  const s=play(drum(false,bits),{samples});assert.equal(s.hz,1920);assert.equal(s.p.voiceCount,1+i);assert.equal(s.ticks.length,96*32);
  const x=sound(s,'Samples').slice(0,5700);assert(s.ticks.at(-1).every(v=>!v?.volume));return close(low(x),low(level0(at48(wave(bits),1))));
});
assert(results[0]>18&&results[1]>results[0]+3,'samples: '+results.map(n=>n.toFixed(1)));
// One that loops goes on in time.
const round=tone(16,33143.9/64,1e9),loops=play(drum(true,round),{samples:'wave'}),x=sound(loops,'Samples');
const list=wave(round),again=[...list,...list,...list].slice(-list.length),turns=level0(at48(again,1000)).slice(24000,48000);let best=-99;
for(let by=0;by<100;by++)best=Math.max(best,close(low(x.slice(24000+by,44000+by)),low(turns)));
assert(best>12,'a looped sample: '+best.toFixed(1));
const pal=play(readFamiTracker(module({...one({'4/0':{0:[1,3,0,16]}}),samples:[['tone',bits]],instruments:keys(false),rate:400})),{samples:'wave'});assert.equal(pal.hz,1600);

// Random songs on every chip: whatever the wishes, pitch and loudness of each channel stay those of the usual conversion.
let checked=0;
for(let seed=1;seed<=24;seed++){
  let z=seed*7919;const R=n=>{z=z*1103515245+12345&0x7fffffff;return (z>>>8)%n;},P=x=>R(100)<x;
  const m=read({...plain,samples:[['tone',bits]]}),kinds=[['2A03','2A03','TRI','NOISE','VRC7','VRC7'],['2A03','TRI','VRC6','SAW','S5B','S5B'],['TRI','NOISE','N163','N163','MMC5']][seed%3],used=new Set();
  m.channels=kinds.map(kind=>{const id=KINDS.findIndex((k,i)=>k===kind&&!used.has(i));used.add(id);return id;});m.n163=2;m.title='Random';
  const list=(n,most)=>P(50)?null:{items:Array.from({length:1+R(n)},()=>R(most)),loop:P(50)?0:-1,release:-1,setting:0};
  m.instruments=new Map(Array.from({length:6},(_,i)=>[i,{name:'I'+i,chip:['2A03','VRC6','VRC7','N163','S5B','2A03'][i],patch:{number:R(16),own:Array.from({length:8},()=>R(256))},sequences:[list(8,16),list(4,8),list(4,3),null,list(4,2)],
    waves:i===3?Array.from({length:4},()=>Array.from({length:32},()=>R(16))):null}]));
  const patterns=new Map(),rows=24;m.songs=[{name:'',speed:2+R(5),tempo:150,rows,frames:[m.channels.map(()=>0),m.channels.map(()=>1)],patterns}];
  kinds.forEach((kind,c)=>{for(const f of [0,1]){const cells=new Map();for(let r=0;r<rows;r++)if(P(35)||!r)cells.set(r,{note:r?[0,0,1+R(12),1+R(12),14][R(5)]:1+R(12),octave:2+R(4),inst:r&&P(60)?64:{VRC7:2,N163:3,S5B:4,VRC6:1,SAW:1}[kind]??(P(50)?0:5),vol:P(30)?1+R(15):16,
    fx:P(35)?[[[6,R(256)],[7,R(40)],[8,R(40)],[10,R(256)],[11,R(256)],[14,R(6)]][R(6)]]:[]});patterns.set(c+'/'+f,cells);}});
  const usual=play(m,{macros:'many'});
  for(const wish of [{layers:'2'},{layers:'4',steps:'fine'},{steps:'fine'},{layers:'3',samples:'wave2'}]){
    const s=play(m,wish),by=s.hz/usual.hz;assert(Number.isInteger(by));assert.equal(s.ticks.length,usual.ticks.length*by);
    usual.names.forEach((name,v)=>{
      const nth=usual.names.slice(0,v).filter(n=>n===name).length,w=s.names.flatMap((n,i)=>n===name?[i]:[])[nth],wide=s.names.slice(w+1).findIndex(n=>!/ \+\d$/.test(n)),count=wide<0?s.names.length-w:wide+1;
      for(let t=usual.hz/60-1;t<usual.ticks.length;t+=usual.hz/60){                  // at the end of each of FamiTracker's ticks
        const a=usual.ticks[t][v],k=t*by+by-1,b=s.ticks[k].slice(w,w+count);checked++;
        const loud=b.some(x=>x?.volume>0);if(!a?.volume||a.volume<12){if(!a?.volume)assert(!loud||s.p.macros.length>900||wish.steps==='fine',[seed,name,t,JSON.stringify(wish)].join());continue;}
        assert(loud||a.volume<30,'silent: '+[seed,name,t,JSON.stringify(wish),a.volume].join());if(!loud||a.noiseFreq)continue;
        const metal=name==='Noise';if(!metal)assert(b.filter(x=>x?.volume).every(x=>Math.abs((x.pitch-a.pitch)*256+(x.fine??0)-(a.fine??0))<100),'pitch: '+[seed,name,t,JSON.stringify(wish),a.pitch,b[0].pitch].join());
      }
      if(count>1&&!wish.samples)locked({...s,names:s.names.map((n,i)=>i>=w&&i<w+count?n:'')},name);
    });
  }
}
console.log('PASS: usual choices change nothing; triangle partial 3 down to '+before.toFixed(1)+' dB; samples '+results.map(n=>n.toFixed(1)).join(' and ')+' dB, looped '+best.toFixed(1)+' dB; '+checked+' ticks of random songs keep their pitch');
