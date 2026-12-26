// The channels of the VRC7, N163 and 5B, and linear pitch on every chip, against the real ones, as in driver.mjs.
import assert from 'node:assert/strict';
import {Channel, KINDS} from '../importer.mjs';
const hash = (sum, n) => Math.imul(sum ^ n, 0x01000193) >>> 0;
export function randomSong(seed, emit = () => {}) {
  let z = seed * 7919; const R = n => {z = z * 1103515245 + 12345 & 0x7fffffff; return (z >>> 8) % n;}, P = x => R(100) < x;
  const n163 = 1 + R(8), linear = P(50), tuning = P(30) ? (R(200) - 100) / 100 : 0, m = {newVibrato: P(50), cpu: 1789773, rate: 60, linear, tuning, n163, instruments: new Map()}; let number = 0;
  emit(m.cpu, +m.newVibrato, +linear, n163, tuning, 60);
  [1, 2, 5, 6, 5, 3, 3, 6].forEach((type, i) => {
    const chip = {1: '2A03', 2: 'VRC6', 3: 'VRC7', 5: 'N163', 6: 'S5B'}[type], sequences = [], words = [];
    if (type === 3) {
      const patch = {number: P(40) ? 0 : 1 + R(15), own: Array.from({length: 8}, () => R(256))};
      m.instruments.set(i, {chip, patch, sequences: [null, null, null, null, null]}); emit('i', i, 3, patch.number, ...patch.own); return;
    }
    for (let k = 0; k < 5; k++) {
      if (P(55)) {sequences.push(null); words.push(-1); continue;}
      const length = 1 + R(7), setting = k === 0 ? +(chip === 'VRC6' && P(40)) : k === 1 ? R(4) : k === 2 ? R(2) : 0;
      const items = Array.from({length}, () => k === 0 ? R(setting ? 64 : 16) : k === 1 ? (setting === 1 ? R(96) : setting === 3 ? R(256) - 128 : R(25) - 12) : k === 4 ? (type === 6 ? R(256) - 128 : R(8)) : k === 3 ? R(5) - 2 : R(21) - 10);
      const s = {items, loop: P(50) ? R(length) : -1, release: P(40) ? R(length) : -1, setting}; sequences.push(s); words.push(number++, s.loop, s.release, setting, length, ...items);
    }
    m.instruments.set(i, {chip, sequences, waves: type === 5 ? Array.from({length: 16}, (_, w) => Array(16).fill(w)) : null}); emit('i', i, type, ...words, ...(type === 5 ? [16, 16] : []));
  });
  const ids = KINDS.map((_, i) => i).filter(i => KINDS[i] && KINDS[i] !== 'DPCM' && (KINDS[i] !== 'N163' || i < 11 + n163)), channels = new Map(ids.map(i => [i, new Channel(m, KINDS[i])])), ticks = [];
  const usual = [6, 6, 10, 10, 11, 12, 13, 14, 16, 17, 18, 20, 21, 22, 23, 25, 36, 38, 43, 44];
  for (let r = 0; r < 60; r++) {
    for (const [i, channel] of channels) {
      if (!P(45) && r) continue;
      const kind = KINDS[i], fm = kind === 'VRC7', note = r ? [0, 0, 0, 1 + R(12), 1 + R(12), 1 + R(12), 1 + R(12), 13, 14, 15][R(10)] : 1 + R(12), pick = () => fm ? 5 + R(2) : R(5) === 4 ? 7 : R(5);
      const x = {note, octave: note === 15 ? R(4) : fm ? 2 + R(6) : R(8), inst: r ? (P(40) ? (R(7) === 6 ? 255 : pick()) : 64) : pick(), vol: P(30) ? R(16) : 16, fx: []};
      for (let k = 0; k < 4; k++) if (P(30)) {
        const list = P(25) && (kind === 'S5B' || fm) ? (fm ? [34, 35, 18] : [30, 31, 32, 33, 18]) : usual, e = list[R(list.length)]; if (fm && (e === 43 || e === 21 || e === 38)) continue;
        x.fx.push([e, e === 14 || e === 23 || e === 36 ? R(6) : e === 43 ? R(4) : e === 13 ? 100 + R(56) : e === 18 ? R(fm ? 16 : 8) : P(20) ? 0 : R(256)]);
      }
      emit('n', i, x.note, x.octave, x.inst, x.vol, ...x.fx.flat(), ...Array(8 - 2 * x.fx.length).fill(0)); channel.row(x);
    }
    for (let k = 1 + R(6); k; k--) {emit('t'); ticks.push(new Map([...channels].map(([i, c]) => [i, [...c.tick().slice(0, 3)]])));}
  }
  return {ids, ticks};
}
// One number for what a channel played: period, duty and level where it can be heard.
export function checksum(ids, ticks) {
  let sum = 0x811c9dc5;
  for (const tick of ticks) for (const i of ids) {
    const [period, duty, level] = tick.get(i), kind = KINDS[i], heard = kind === 'TRI' ? +(level > 0) : level; sum = hash(sum, heard); if (!heard) continue;
    sum = hash(sum, period); if (kind !== 'N163' && kind !== 'TRI' && kind !== 'SAW') sum = hash(sum, kind === 'S5B' ? duty >> 5 & 7 : duty & ({VRC6: 7, VRC7: 15, NOISE: 1}[kind] ?? 3));
  }
  return sum.toString(36);
}

// What Dn-FamiTracker's handlers wrote to the chips in the same songs, one line per song and one sum per kind of channel.
const kinds = [...new Set(KINDS.filter(kind => kind && kind !== 'DPCM'))], REAL = [
  'rsqoxz t8zv89 1ovqlsa 3pg97u zas9nq 1brefec varagy yw8ok9 iy81iz',
  'e2tfwo drjxew i762vf 9nlqc2 1mq1fl8 14uo12k 1nhf7fi 1jhfy71 5etdc8',
  '96pym9 k60ckp 1v9mvi 1ioiorq rb383b u72k5d ggkqcj n2i7t8 anjz60',
  '1auf1d4 1czs460 1nne263 p9iv9z 191zysq 1f3c4gs 1tt2yq9 1nz73kz rv03eu',
  'wpgc7a r7ldsj 1dels81 cl3eaq 19asek0 i20u6o 1e51of2 1yg6cvl x4aoe5',
  '18oj593 589uqd 1ivsskx 57kgrd e6xj2e 1rupjbb grql19 az3pig 1kaerqe',
  '12jw71t 1cwf2jl q9cmob x7nxoi ifispf t3knx4 1t0a3v5 1iilyjd gptlr',
  '1w7bx4v 1ss5nzh 1j5kpfz xiup8d 1waovv5 133r3gm ob596u 1945du adcokn',
  'zz7vr4 37no9s 1cw6jwj mtor2c hbi71e uq2kv8 1wp39ge 24xoha 58d39g',
  '1oyo3u9 952rpf 76fly2 2jrepd 1viwj5t sh1hpi 1a5d2sa f0kef6 7bi8nz',
  'g4ga1p m8rmo8 1b9ig7g 1c7eqe8 130e5ma 1cv45id fwaz6y 1a4o2gp wvalne',
  'vf63fm vfsf9l 1e2qli 1wxex7 10z5jjv 1y6muyl 17zeyyk 1dr2rml mxf7zy',
  'ff75ry yvjbt4 1n5dvqi 18zb3ks 1ducmle 930d22 h95z9e 1ys6v2y 1fd7jw5',
  'jgeh03 tulwan ky5dqy dlwi4f 7ed9em 1xvud82 1s0wb8t f7zg2h tml51s',
  '13wr392 15wvo82 1ed87pm qploxz 1gvyo7g 1yahlz8 62ck9k 13khw4u 15goeyl',
  '1hns99q em89rr 1fe1tgz 1nixtzo maoaff zl8724 1j5n8m4 qht2l2 fbtxmw',
  '14bnlmt aq3g7o 1s8yjv8 13pdyul 1ugbx8a 3urgim 1yp6hat 1vj2l26 1x3fwm6',
  'bvv1e3 17hikqi p3qo8e 1wan0j5 civ7fs evxlg6 tcudof 1aic15z 15cwdw3',
  '10eb1rt 5jhzmu sk83bg tqiyaf uiht28 hc52fh 1liopxt 19xgygk j5jukb',
  'uv6fuz 79vink 1ifgd8c 1gikket ypcwkt 1h6ydm i39fix h4r4up rdgdi7',
  '12l2f2z 19yhg8b u1zzy0 rbbjod kqbz5p rv1lve 1d41l0o 12zhim titqld',
  '4ma2u4 z2mtvh 1xcuim0 1c6z4td 1kl7b3d p5hr8h 1ha4eks dszj9t 1rwj1cn',
  'tff1xy 1nq121k 190d5zt 1tw5wjz 107xdb4 4an98c ny8xlk 1txgvjd 11rf9e',
  '1yqogpe 1msvj3a 1r5jpdz 2tq6q5 1c4uc9k 196ynjx b4iznx 1gz0asa u719bn',
  '1sipza vivmsp w8s30h 1kk6xqi 16hz5nv 5vfa1q eb8898 1x4crtx 1mrk5nl',
  '1vvy1lk 13bdj5z 6p7ogk 1w2svi7 1a3suu5 1sb8ua9 16nqf7u v6qkvd 1c93gfq',
  '19n0m1m szt20h 3hikyf 1klcn6w 140xwy6 fv4l2i 18u5qx7 17d59xj 17iqtkt',
  '5xzmh8 1id6ak5 18krwin 1k20i82 18yski2 2zgkpz 1ex5mxo zhmyn1 1bcn7am',
  '1uqlms6 18s4tay 1tu4fd3 jl9h7b 1y14f9w rxnunw 9n0ntc 1c9xuvu 12q2gns',
  'ht1igs 9ylbo6 1wjncky 12yemoe 296eim 174f0gm 2x5df tmfhgx nzyglj',
  'xw7fhi yxyr9n f24f96 130a2c0 7gekyy 9y5bx9 1bpr1y4 ndxpct 1lo4ddm',
  '1lvy8a7 1lvpnq 1npjj6o 1lz68xq 1vjxmtm 9lrgj0 1g2x1m2 nt39gg 9wy2t8',
  '1xe5im1 1hmmv1k 1tp7el6 1uyx5pb gmi58t 121itqy cdi5o9 1mtcz75 7sotm7',
  '1rdstv3 mzv77v 5emjre 1n74jya 1pk0bmb z9u51 18qvcyn 1gojovb hn72l',
  '597pij 4aal44 pzlo0c xqe91i f8c4hc 1817u8l omwhg4 b9b89y vy9ho1',
  '1k6801p 11gbah7 we9x6t zjo25o 1go1370 jvgbwq 1sip7yl 16r40oi 1gh7an9',
  'mkosac unvcnl ibztbt z5dwan xrj15x ir05lu 1agji2l onsvx8 1t55wn3',
  '1dn5hm9 wo5zh3 p9zzo2 mvzf5l 1nz3trj p5o7t8 zeg1hv 5iejzw 1vrvvwt',
  'e0evvg rvoxep hripo 9f5ifc 3ezxkr jdg7r5 1m4d5iy k6mu94 uylrgv',
  '1kn8svk 2wx05v smzvbb 26rjkd 1vrxxf4 t1pnfv 1s8s8q 1kzifk6 1y779jo',
  '1mrr5sc kr1ie6 1n4h4om 7ys3hp pjh0xl db4huu 1sth7im 1lxm6ln 21jtc0',
  '1x1x61r otaozd 1w2x3ae 4gm3s l0hgu1 91ncdu hpwf4b 1l0mzby 1jjk1v7',
  'gp3br6 mjxzg1 4adw30 1t04gk1 1e8mopj 1m386p9 1b1kgb3 k2tcqv 8omxpm',
  '1k4fiw5 19d5y8h 1cnqz0g z0sev3 1ht4ea4 htrf5k 1o7octq 1wnvsk1 sdphuj',
  '11p4q8h 17hzum4 19sajuh qzvs7d 4b13tc 13qprih 1qbbqio 1dh2iux sntn59',
  '1g3f6pc t3etuh foeh6s rn7axb 1x1gx4d jk5iw4 n5jgwt 1p78h4e 1bu9rd3',
  '1w1p6bl 1rnz0g1 14txc03 1qmdi0m gl6y8 1imqisl 33avt9 3ib2s4 1u4sqh',
  '14n4mxd u6jfa3 zg6hq1 oe1u1w gv6tmu 1qj55x1 15muvx5 oud0vi o7nt0e',
  '1k4wmtp 5z83d1 474q6r 1p9eg1s jy3nhr ao04b8 1shfmvu 13k5y9y 12sdtc9',
  'bvktv8 14wc7o t1b7ij 1hjlsfq ukvh9g 1a6jhgq cht21m 14iar7u 1smdsh0',
  '1be1j3e kebk8w 1gvz3zp rabmod zrh9a6 1ccxknc qv8z47 1o5afri evuogm',
  'alrleu 16wa8t0 mfuuf3 ot3n7x gewqfr 1sloy6u 166t2qu w8oo4o zdydkv',
  '1l4m8to dx439s lh9go2 kh94kg xwh6io 1y74h5u 1h1l2gx 19jardp 1fgk26',
  '9gxgs6 m6ngyc 1ce5ko7 1p1xk5u 1rszhr8 1fyo09a q1qtfk 1qchqa u9yfz8',
  '1ya6m20 1gayofl 1r59i4a 1xms6pr 10hz2h7 hxrve1 1udsipu s8tmrx tnrshu',
  'leuhxr n1cut6 eggbsl 1m5i5rk uu6cn4 8rbzr2 1ft0809 u32nhl u11rj1',
  'k62omr 65u0z1 zie52h 4pfmbo 1ynsp9z 1iur9im rnfnj6 9070ud vhpqok',
  '11vou90 16ubkru 13e88co zr0u62 11fdqoy c9hxve 1utwxlc eqiui5 1ynjl5w',
  '1s9elzm 10yc6ob cmck99 1wffjqr 79gt6m 19foz9g 1ax8z5c 1h1adib 194qve9',
  '1jcm7xs fo5vfu hdf21s 1gat733 1x7rens 13ddf3s 1ivtxqz 14bc077 18934c'
];
let ticks = 0;
REAL.forEach((line, n) => {
  const song = randomSong(n + 1); ticks += song.ticks.length;
  line.split(' ').forEach((sum, k) => assert.equal(checksum(song.ids.filter(i => KINDS[i] === kinds[k]), song.ticks), sum, 'song ' + (n + 1) + ', ' + kinds[k]));
});

// The loudness of the FM patches (0 is one of its own) next to emu2413: just struck, held, and let go.
const LOUD = [[397,540,270],[1390,1253,476],[943,771,271],[1136,694,56],[994,635,251],[826,812,332],[1295,1103,351],[798,998,438],[718,592,224],[1284,980,102],[1334,1090,383],[630,624,227],[1090,1016,416],[1325,1088,383],[1518,1244,506],[1505,1393,176]];
const own = [33, 33, 26, 7, 242, 244, 36, 23]; let off = 0;
LOUD.forEach((real, number) => {
  const c = new Channel({newVibrato: true, cpu: 1789773, rate: 60, linear: false, n163: 1, instruments: new Map([[0, {chip: 'VRC7', patch: {number, own}, sequences: [null, null, null, null, null]}]])}, 'VRC7'), out = [];
  for (let i = 0; i < 60; i++) {
    if (i === 0) c.row({note: 8, octave: 3, inst: 0, vol: 15, fx: []}); if (i === 40) c.row({note: 13, octave: 0, inst: 64, vol: 16, fx: []});
    const [, , , sound] = c.tick(), wave = sound.draw(), mean = wave.reduce((a, b) => a + b) / wave.length; out.push((sound.loud * 2047) ** 2 * wave.reduce((sum, x) => sum + (x - mean) ** 2, 0) / wave.length);
  }
  [[4, 12], [12, 40], [44, 60]].forEach(([a, b], k) => {
    const mine = Math.sqrt(out.slice(a, b).reduce((x, y) => x + y) / (b - a)); if (real[k] < 20) return assert(mine < 40);
    const db = Math.abs(20 * Math.log10(mine / real[k])); off = Math.max(off, db); assert(db < 2, 'patch ' + number + ' is ' + db.toFixed(1) + ' dB off');
  });
});
console.log('PASS: ' + REAL.length + ' random songs, ' + ticks + ' ticks with linear pitch, VRC7, N163 and 5B, exactly as Dn-FamiTracker plays them; FM patches within ' + off.toFixed(1) + ' dB');
