// The channel driver of the FamiTracker import against the real one. Dn-FamiTracker's own channel handlers were compiled and
// fed with these random songs; below are the checksums of what they wrote to the chips, one line per song.
import assert from 'node:assert/strict';
import {Channel, KINDS as ALL} from '../importer.mjs';
const KINDS = ALL.slice(0, 10);
// Random notes, instruments and effects, the same for every seed. `emit` hears what FamiTracker has to be told.
function randomSong(seed, emit = () => {}) {
  let z = seed * 7919; const R = n => {z = z * 1103515245 + 12345 & 0x7fffffff; return (z >>> 8) % n;}, P = x => R(100) < x;
  const m = {newVibrato: P(50), cpu: P(50) ? 1789773 : 1662607, instruments: new Map()}; let number = 0;
  emit(m.cpu, +m.newVibrato);
  for (let i = 0; i < 6; i++) {
    const chip = P(50) ? '2A03' : 'VRC6', sequences = [], words = [];
    for (let k = 0; k < 5; k++) {
      if (P(55)) {sequences.push(null); words.push(-1); continue;}
      const length = 1 + R(7), setting = k === 0 ? +(chip === 'VRC6' && P(40)) : k === 1 ? R(4) : k === 2 ? R(2) : 0;
      const items = Array.from({length}, () => k === 0 ? R(setting ? 64 : 16) : k === 1 ? (setting === 1 ? R(96) : setting === 3 ? R(256) - 128 : R(25) - 12) : k === 4 ? R(8) : k === 3 ? R(5) - 2 : R(21) - 10);
      const s = {items, loop: P(50) ? R(length) : -1, release: P(40) ? R(length) : -1, setting}; sequences.push(s); words.push(number++, s.loop, s.release, setting, length, ...items);
    }
    m.instruments.set(i, {chip, sequences}); emit('i', i, chip === 'VRC6' ? 2 : 1, ...words);
  }
  const channels = KINDS.map(kind => kind === 'DPCM' ? null : new Channel(m, kind)), ticks = [], effects = [6, 6, 10, 10, 11, 12, 13, 14, 16, 17, 18, 20, 21, 22, 23, 25, 36, 38, 43, 44];
  for (let r = 0; r < 60; r++) {
    channels.forEach((ch, i) => {
      if (!ch || !P(45) && r) return;
      const note = r ? [0, 0, 0, 1 + R(12), 1 + R(12), 1 + R(12), 1 + R(12), 13, 14, 15][R(10)] : 1 + R(12), fx = [];
      const cell = {note, octave: note === 15 ? R(4) : R(8), inst: r ? (P(40) ? (R(7) === 6 ? (P(50) ? 255 : 9) : R(6)) : 64) : R(6), vol: P(30) ? R(16) : 16, fx};
      for (let k = 0; k < 4; k++) if (P(30)) {const e = effects[R(effects.length)]; fx.push([e, e === 14 ? R(6) : e === 23 || e === 36 ? (P(90) ? R(6) : R(i === 2 ? 128 : 256)) : e === 43 ? R(4) : e === 13 ? 100 + R(56) : P(20) ? 0 : R(256)]);}
      emit('n', i, note, cell.octave, cell.inst, cell.vol, ...fx.flat(), ...Array(8 - 2 * fx.length).fill(0)); ch.row(cell);
    });
    for (let k = 1 + R(6); k; k--) {emit('t'); ticks.push(channels.map(ch => ch ? ch.tick() : [0, 0, 0]));}
  }
  return ticks;
}
// What can be heard of a channel: the period and the duty only while there is a level.
const checksum = (ticks, i) => {
  const kind = KINDS[i], mask = {VRC6: 7, '2A03': 3, MMC5: 3, NOISE: 1}[kind] ?? 0; let sum = 7;
  for (const tick of ticks) {const [period, duty, level] = tick[i]; for (const x of level ? [period, duty & mask, kind === 'TRI' ? 15 : level] : [0]) sum = Math.imul(sum ^ x, 0x01000193) >>> 0;}
  return sum.toString(36);
};
const REAL = [
  '13ol28m 1nvvu08 1k5q8t0 12c976q 1296k2k 144cv30 15surzv fn3xj7 9smx13',
  '1k9q2oy swq587 4y0ejn 16n6fj8 1a49cq2 39f5nq 94dn3q vclg2i 1814nhm',
  'wzmrej 1952rsg 1f0uxrv v5msfl 1cz7q9o t3egvd 1c43jg7 gmrjqj a11mwy',
  '1dx0s86 ulovcp nt4hgf 1s3nucz 1eqacmd 1bnm6zj 8z3p10 1wf9a2l c6p39i',
  '1smpfef 117f23r 11kjnxs n3lgi sh5usp 1pujtbc 1w9oirn 1pbpqk5 1uy1219',
  '167vyie 1qv4vy5 1xz4016 11umlp5 9f1k20 1mjay5n 1uvlr2a 1f46c4p 14m4owx',
  '1ij2sjf 17g0p6e 1u4vscg 4nrmf1 64b553 e3jx3r 1oqfpl0 1bua34p 1oclg5j',
  'j89ex0 yynn7f z7p1ds pt4g71 18a11f4 15owihe 14vq6sv 1wdrlxj 12w5o0s',
  'nz181j 17mnral 1auxk0f 5yfm2a z7vcox 4gdlui 1a38a45 1ln7non 18hucxu',
  'zr7n98 h1roqg 1ww149l 199mtpv 1cfcxre 12r97l0 1o774g1 1gwta8r 1ihta1v',
  '1ubqrlu 12zk1r7 dpylhe 1drw7dn 1v8dkmj 18vpx5y dbmtp5 17czlut 1g31qi1',
  '1lv5l0y 1onyjli fil8dc 10p9nl0 5ahwrn 6y7sd7 huhnd pidou8 1isi4hq',
  '5om3pk a2y0er 1a5wq3i k471r5 wn87q 17ddux8 kcda1f 10dc6j7 5megci',
  '1ulzsd0 j0pkxo 1ulhh41 1l9bebf bf1h1 hkit8r fvlzaz 6g2q3b nuxbfq',
  '1ty9r0p ng4ifb 14vmgzd 1u91ky7 1fjsqvr 18gw4vn 1kto4vj 1u0whyx s8eueu',
  '4bflxd h7lxie 9y43l4 1u63skl 9e6c6p 1u9dqmb lqqd8i 1giz36z 4c1upo',
  'hpmm1x 10y0o9f 1045rap 1x9ycfr 1n00onq 1bjvq9b 1j7aje4 p3fgk8 w31386',
  'g6teg6 1ysjjf5 y0enlb bpw7vq q2uy6h eei925 1ft0hn6 18g3jia wh7ujv',
  '1tny883 c4mrfm 18nw9pz 1p1cs8i zz1jy8 1hljr96 1bi40q3 uelhmq i5k25e',
  '196xga 1x3issx 1k59oje 1ub5sci 909oqz qd7m96 7ssmih 9z9y7x vuf62m',
  '163i91c 1gh1xh3 lk264i mynynu 194hdqw 58jas0 985m70 9gdbcg 17deob3',
  'lz0xgl 1f67b9v lgen5q im4huh s8et51 dc46e6 cem0zk seskdh szq4ab',
  'aij0k6 1fbg5oo 1mb24ce 1oronb0 lckmb7 1kbpy9m 1p4p96r 1h4id6i 1lqlcux',
  '97nu0t y2eztg 4pdaj3 1fh8hca 1d9s54f 7ctt8a 1dnht1y 15lu1qa 1nropdn',
  'oy25yt oce4h4 dghaiv ztl7mi axssxv 1vgrbt 1pgguk4 1iixfxn 21rpw8',
  '4vkmdi ieccrq 92bpsz 1ybecup 1qewd3 vxg1g2 cwgmss eqa9le 17612il',
  '1yf4dzc efg1br 1yg64db aqnf67 2ab5e2 tltimm 1udbutp yz0y7c 1ox05hu',
  'd5r4jo 1v74jxv 1t5f29f 1tljd4z 12ch4gt bmw0pp dhld7t 17j59hk 7mqzf2',
  '1liu5pc wqvh60 82j9qt 1i8xemn i9ndb5 67xr4q 1hdy5at w7kzg b9zykj',
  'rjggry oxe7cz 189eea2 1dc0qmr 1o2o3a6 1om01xo kt2e5w 1438vl3 1yn34jm',
  '1nyv8gy 11cvf1v 1yyclaq 1glv35d iox39d g7nbgu 12die3v 14ykmat 1sy5gjk',
  '1kujq2u 18zlsan 9g22d6 p9agvw 1rvqbyi 66a8e2 15dabrh 1ytsmpl 1l0b82g',
  '1gim0jn 1v3726q 10c2sis glm94w 1akplr0 1a44rqq r3orb8 6b2od2 1bmqhgz',
  '1quturg 19eriae 1y23y0y 5vazev 1ajpwvq yo1jg 1cg7mij u4d8i5 f0sgr9',
  'zn9yyd nkyg9c 6uug9q 4wf3wa 1sshsq9 1rvnvvt 1qio6ol 1qbcokg hqdj42',
  'k01zkb 49fd5q x05dmt 2vuyzn 21sofb 1e5ibow ok1gb5 1qood7p oomtqq',
  'n9917r reamzy 1lcfgij 1ub4n0c 1cfd1k7 dfqx4q b7kgfx 15itxwx 1shdaty',
  'zjp4i1 3d9t16 1t2b7ci 1kqqy9j 12jfne1 1hpa4gv 186vrw 14lv52t f965g6',
  '22frn mfh43n kpz235 1agzjci 1rbvith m1afz3 zro6lq 1qqg336 1cwdbb',
  'c3b199 19s2fnu grjv7y mmfv0i 1coih4h 1o54ee3 12vos5x pda5sl 1t068bd',
  '7kw4co 38u231 wgtipo eqopzt 1rlihsd 8ys2pr k4a4ot 1yulx9d 1bszhxc',
  '15pmz2r 1vumzfq ircvh8 1hec8g2 4htnjd 17tenor lqg8c8 18va6nu dxrqtd',
  'hyc194 1875ils 2o9hmq 78ukut se7hwa 5stuob 6evgti mvi2kz 6msgwk',
  '15jkbwa ob3dog 1waer21 kewuju 7yuwhq 1jf74dr 1vx2yaz ryw4ql fyhhrd',
  '797r66 ajc3we d7x98j 14mo5f8 14jq3vm 1cueis9 1tubj43 1w5jw6c 2c3ikq',
  'gdn3re 5xouyd 8ftznq 1yyro4b 13i0h87 16mlab7 hhyvmk 11akwl4 1ugzjqm',
  '1r34ht 1ehmipf 8ggmwm fiic7t zfoa44 se9bup 104zdp8 xkokxa 1usxdtp',
  '1afwbuy 1ditrkx upvlmd 7i2hnk 1b25qlx au75pn k8gmtj 1dwxmkv zkx5yi',
  '1pyde8x 1j67p0s 1erhu90 1s6365q 1b6gyrs 1vcn51s e5vvaw 1ov7tp3 1ilhint',
  'zuybnf l0klsh zmd4v9 1s5olr8 ihawnp 8dcfq8 19qq186 9xq4jj 1dtjbxv',
  '9flsvp 12wfdn8 6lrwzl kpcp9f 16l57nk wecnkt hwsy02 11g6nxj 16bodj3',
  '1eggtw3 jzeo11 1m3a48s znsrxd 8s8do8 s9hda9 1g7tvg 1vhd4il zvydjp',
  'fbd8uw 1o27xjo 12l3nda 1ux3gxa 1jh2n11 1fr0tgz 4pj2hf 1nsg1ry 15i5556',
  'dmutuw jbz0us 1p9zwr1 1q3mph8 1rlaowe d6kft3 l11bfx 1kj49mo oz8g83',
  '1cgkvf4 xt8o4f cagniy 85xvr5 pa32a 19n58r 1eyptpn 1uopy6d qpaajf',
  'dfva8x 1554m60 h8orc5 jf4m4m 720uzp 1l2cjjc 1s2xgom flmuf9 rvejbp',
  '7oy3pg 7ohu3s tunrjr 1l8g3ye ypaffk i7zxbv 1i13sil 2gpm2r 15s1vtq',
  '1ddq1uz 1g6ygw0 15jjxy0 4j2su1 1530zgd 1pwuj4s 1eavmo6 kk9xuo 1qamuck',
  '2zo6xb 1vec48i zoyx0s 1cnyo1g g6ct1w u7u9i2 1r2tw7s e7ly4l 1262uyu',
  '1egs6xt 1ypf5uq 11m86gj sprw62 1tsic40 poc78i 1ehmllj 40cg76 15ou91q'
];
let ticks = 0;
REAL.forEach((line, n) => {
  const song = randomSong(n + 1); ticks += song.length;
  line.split(' ').forEach((sum, k) => {const i = [0, 1, 2, 3, 5, 6, 7, 8, 9][k]; assert.equal(checksum(song, i), sum, 'song ' + (n + 1) + ', channel ' + i + ' ' + KINDS[i]);});
});
console.log('PASS: ' + REAL.length + ' random songs, ' + ticks + ' ticks on nine channels, exactly as Dn-FamiTracker plays them');
