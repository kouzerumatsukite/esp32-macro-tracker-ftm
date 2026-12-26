// The converted FamiTracker song: its shape, and a few sounds taken from the module by hand.
import assert from 'node:assert/strict';
import {example,tracker} from './tracker.mjs';
const {projectFromJSON,newClock,advanceSong,transportTimeline}=await tracker('engine');
const p=projectFromJSON(example('tsukite-the-bananafox'));
assert.deepEqual(projectFromJSON(JSON.parse(JSON.stringify(p))),p);
assert.equal(p.artist,'Kouzerumatsukite');assert.equal(p.voiceCount,10);assert.equal(p.songOrder.length,30);assert.equal(p.songLoopStart,4);
// Frame 00 ends after 16 rows, frames 06 and 13 after 32. Speed 6 in the first two, 3 after that, at tempo 100.
assert.deepEqual(p.patterns.map(q=>q.rows.length),Array.from({length:30},(_,i)=>i===0?16:i===6||i===19?32:64));
const once={...p,songLoop:false},{ticks}=transportTimeline(once);assert.equal(ticks,(16+64)*9+(64*26+32*2)*4.5);
const clock=newClock(10),frames=[];for(let i=0;i<ticks;i++)frames.push(advanceSong(clock,once));
const at=(order,row,tick=0)=>frames.find(f=>f.orderIndex===order&&f.row===row&&f.frameInRow===tick).voices;
const hz=v=>32.7032*2**((v.pitch+(v.fine??0)/256)/48),near=(v,f,cents)=>assert(Math.abs(1200*Math.log2(hz(v)/f))<cents,hz(v)+' Hz, wanted '+f);
// The kick and the snare were samples on the fifth channel, keys C-3 and C#3.
const drum=p.patterns[1].rows;assert.deepEqual([drum[0][4].base,drum[4][4].base],[144,148]);assert(/ripped00 · sample/.test(p.macros[drum[0][4].macro].name)&&/ripped02 · sample/.test(p.macros[drum[4][4].macro].name));
near(at(1,0)[4],81,60);near(at(1,0,2)[4],44,60);near(at(1,4)[4],209,40);near(at(1,4,2)[4],183,40);
// Only white keys: every note of the pulses and the saw that can be heard.
const drums=[2,3,4];for(const q of p.patterns)for(const row of q.rows)row.forEach((c,v)=>{if(c?.macro&&!drums.includes(v)&&!p.macros[c.macro].name.startsWith('blank'))assert(c.base%4===0&&[0,2,4,5,7,9,11].includes(c.base/4%12));});
console.log('PASS: Tsukite the Bananafox, 30 frames in '+(ticks/60).toFixed(1)+' s, with its kick and snare');
