// FamiTracker modules, written byte by byte.
export const int=n=>[n&255,n>>8&255,n>>16&255,n>>24&255], ascii=s=>[...s].map(c=>c.charCodeAt(0)), pad=(s,n)=>[...ascii(s),...Array(n-s.length).fill(0)];
export const block=(name,version,data)=>[...pad(name,16),...int(version),...int(data.length),...data];
// songs: [{name, speed, tempo, rows, frames, patterns: {'channel/index': {row: [note, octave, instrument, volume, ...[effect, parameter]]}}}], one effect column
export function module({songs,chips=0,channels=[0,1,2,3,4],sequences=[],instruments=[['Lead',{}]],samples=[],n163=null,waves=1,extra=null,json=null,grooves=null,old=false,params=6,pal=0,rate=0}){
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
