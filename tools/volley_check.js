// 동시 사격 도합 — 방아쇠 하나에 함께 나가는데 위키 무장 표에 따로 적힌 무장 묶음(2026-12-08)
//   node tools/volley_check.js
//
// ① 묶음 판정은 core.linkedFireGroups 한 곳. 사용자가 정한 범위: 「X(内)で同時使用」 4기 + 고트라탄 「連動して自動発射」.
//    프리덤(기준 무장이 합계를 이미 든다) · F90I · 리젤 C형(격투에 붙는다)은 묶지 않는다.
// ② 무장 표가 묶음 끝에 「동시 사격 도합」 을 붙이고, 그 합이 데이터(위력 × 발수)와 맞는가.
// ③ 플린트 120mm 머신건의 「※連動により実質3発同時発射」 는 다른 무장 몫까지 센 발수다 — 그 무장의 전탄으로 곱하지 않는다.
const GBO2Browser = require('./lib/browser.js');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const C = require(path.join(ROOT, 'src', 'core.js'));
const W = require(path.join(ROOT, 'data', 'weapons.json'));

let fails = 0;
const check = (label, ok, extra) => {
  console.log((ok ? '  PASS ' : '  FAIL ') + label + (!ok && extra ? '  — ' + extra : ''));
  if (!ok) fails++;
};
const msOf = e => String((e.names || [])[0] || '').normalize('NFC').replace(/_LV\d+$/, '');
const pageOf = ms => Object.values(W).find(e => msOf(e) === ms);

// ── ① 묶음 판정 ──
console.log('■ 묶음 판정 (core.linkedFireGroups)');
check('core 가 linkedFireGroups 를 내놓는다', typeof C.linkedFireGroups === 'function');
if (typeof C.linkedFireGroups === 'function') {
  const all = [];
  for (const e of Object.values(W)) for (const g of C.linkedFireGroups(e.weapons)) all.push({ ms: msOf(e), lead: g.lead.name, n: g.members.length });
  for (const g of all) console.log('     ' + g.ms + ' — ' + g.lead + ' + ' + g.n);
  check('묶음이 5개 이상', all.length >= 5, all.length + '개');
  const want = [['フルアーマーガンダム［タイプB］', '大型ミサイル・ランチャー（一斉射撃）', 3], ['フリント', '120mmマシンガン［連動射撃］', 2],
    ['F90［Sタイプ］', 'メガビーム・キャノンx2［連動射撃］', 2], ['FAエンゲージガンダム［Aプラン］', '腹部ハイ・メガ・キャノン［連動射撃］', 3],
    ['ゴトラタン', 'メガ・ビーム・キャノン［リミッター解除］（ビーム部分）', 1]];
  for (const [ms, lead, n] of want) {
    const g = all.find(x => x.ms === ms && x.lead === lead);
    check(ms + ' — 기준 「' + lead + '」 에 ' + n + '개가 묶인다', g && g.n === n, g ? g.n + '개' : '묶음 없음');
  }
  for (const ms of ['フリーダムガンダム', 'F90Iタイプ［木星決戦仕様］', 'リゼルC型［DaU装備］'])
    check(ms + ' 는 묶지 않는다(범위 밖)', !all.some(x => x.ms === ms));
}

// ── ②③ 화면 ──
let puppeteer, findChrome;
try {
  puppeteer = require('puppeteer-core');
  ({ findChrome } = require('./lib/wiki_fetch.js'));
} catch { console.log('SKIP  puppeteer-core 없음'); process.exit(fails ? 1 : 0); }
const CHROME = findChrome();
if (!CHROME) { console.log('SKIP  Chrome 없음'); process.exit(fails ? 1 : 0); }
const FILE = path.join(ROOT, 'dist', 'gbo2-simulator.html');
const URL = 'file:///' + FILE.replace(/\\/g, '/').replace(/ /g, '%20');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const num = s => Number(String(s).replace(/,/g, ''));

/** 데이터로 잰 도합(위력 × 발수) — 레벨마다. 화면이 어느 레벨을 보여 주든 그 레벨 값과 맞아야 한다. */
const expectByLv = (ms, shots) => {
  const e = pageOf(ms);
  const ws = e.weapons.filter(w => shots[w.name] != null);
  const lvs = Object.keys(ws[0].levels);
  const out = {};
  for (const lv of lvs) {
    let s = 0;
    for (const w of ws) { const d = w.levels[lv] || {}; const p = d.power != null ? d.power : d.powerCharged; if (p == null) { s = null; break; } s += p * shots[w.name]; }
    if (s != null) out[s] = lv;
  }
  return out;
};

async function pickMs(pg, q) {
  await pg.evaluate(q => { const el = document.querySelector('#msQuery'); el.value = q; el.dispatchEvent(new Event('input', { bubbles: true })); }, q);
  await sleep(700);
  await pg.evaluate(() => document.querySelector('.ms-card').click());
  await sleep(900);
  await pg.evaluate(() => { const g = document.querySelector('#infoGo'); if (g) g.click(); });
  await sleep(1500);
}
const readTable = pg => pg.evaluate(() => [...document.querySelectorAll('#weaponList > *')].map(r => ({
  volley: r.classList.contains('w-volley'),
  nm: ((r.querySelector('.w-nm-top') || {}).textContent || '').replace(/\s+/g, ' ').trim(),
  dmg: ((r.querySelector('.w-dmg') || {}).textContent || '').replace(/\s+/g, ' ').trim(),
  tot: ((r.querySelector('.wv-tot') || {}).textContent || '').trim(),
  parts: ((r.querySelector('.wv-parts') || {}).textContent || '').trim(),
  note: ((r.querySelector('.wv-note') || {}).textContent || '').trim()
})));

(async () => {
  const br = await GBO2Browser.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--allow-file-access-from-files'] });
  const pg = await br.newPage();
  await pg.setViewport({ width: 1500, height: 1000 });
  await pg.goto(URL, { waitUntil: 'load', timeout: 120000 });
  await sleep(1500);

  // 풀 아머 건담[타입 B] — 일제 사격
  console.log('\n■ 풀 아머 건담[타입 B] — 일제 사격');
  await pickMs(pg, '풀 아머 건담[타입 B]');
  let rows = await readTable(pg);
  let vi = rows.findIndex(r => r.volley);
  check('도합 줄이 있다', vi >= 0);
  if (vi >= 0) {
    const v = rows[vi];
    console.log('     ' + v.tot + ' | ' + v.parts + (v.note ? ' | ' + v.note : ''));
    const exp = expectByLv('フルアーマーガンダム［タイプB］', { '大型ミサイル・ランチャー（一斉射撃）': 2, '多連装ミサイル・ランチャー（一斉射撃）': 10,
      'ミサイル・ベイ［肩部］（一斉射撃）': 12, '［タイプB］用頭部バルカン（一斉射撃）': 12 });
    const t = num((v.tot.match(/^[\d,]+/) || [])[0]);
    check('도합이 데이터(위력 × 발수)와 맞는다', exp[t] != null, t + ' — 기대 ' + Object.keys(exp).join(' / '));
    const sum = [...v.parts.matchAll(/([\d,]+)(?:×(\d+))?(?= \+|$)/g)].reduce((s, m) => s + num(m[1]) * (m[2] ? Number(m[2]) : 1), 0);
    check('내역의 합이 도합과 같다', sum === t, sum + ' vs ' + t);
    check('묶음 마지막 무장(머리 발칸 일제 사격) 바로 아래에 붙는다', /머리 발칸.*일제 사격/.test(rows[vi - 1].nm), rows[vi - 1].nm);
    check('사거리가 짧은 무장을 적는다', /250m/.test(v.note), v.note);

    // 이미지 상세 카드 맨 아래에도 같은 도합이 실린다(2026-12-08) — 캔버스 글자는 밖에서 못 읽어 fillText 를 적어 둔다
    await pg.evaluate(() => {
      const P = CanvasRenderingContext2D.prototype, orig = P.fillText;
      window.__ft = [];
      P.fillText = function (t, x, y, ...rest) { if (window.__ft && this.canvas.width > 2000) window.__ft.push({ t: String(t), y }); return orig.call(this, t, x, y, ...rest); };
    });
    await pg.evaluate(() => document.querySelector('#pngBtn').click());
    await sleep(200);
    await pg.evaluate(() => { const it = [...document.querySelectorAll('.png-menu-item')][1]; if (it) it.click(); });
    await sleep(2500);
    const ft = await pg.evaluate(() => { const f = window.__ft || []; window.__ft = null; return f; });
    const lb = ft.find(f => f.t === '동시 사격 도합');
    check('상세 카드에 「동시 사격 도합」 이 있다', !!lb, ft.length + '개 글자');
    if (lb) {
      const totTx = (v.tot.match(/^[\d,]+/) || [])[0];
      check('카드의 도합이 무장 표와 같다', ft.some(f => f.y === lb.y && f.t === totTx), totTx);
      const lastRowY = Math.max(...ft.filter(f => /머리 발칸|일제 사격/.test(f.t) && f.y < lb.y).map(f => f.y));
      const footY = Math.max(...ft.filter(f => f.t === 'GBO2 커스텀 파츠 시뮬레이터').map(f => f.y));
      check('무장 행 아래 · 바닥글 위에 있다', lb.y > lastRowY && lb.y < footY, lastRowY + ' < ' + lb.y + ' < ' + footY);
      check('카드에 내역이 실린다', ft.some(f => f.y > lb.y && f.y < footY && /×12/.test(f.t)));
    }
    await pg.evaluate(() => { const c = document.querySelector('#pngModal .close, #pngClose, dialog[open] .modal-close'); if (c) c.click(); else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    await sleep(300);
  }

  // 플린트 — 연동 사격, 「実質3発」 을 기준 무장 전탄으로 곱하지 않는다
  console.log('\n■ 플린트 — 연동 사격');
  await pickMs(pg, '플린트');
  rows = await readTable(pg);
  const lead = rows.find(r => /120mm 머신건/.test(r.nm) && /연동/.test(r.nm));
  check('120mm 머신건[연동 사격] 행을 찾았다', !!lead);
  if (lead) check('기준 무장 칸에 「전탄」 이 없다(다른 무장 몫까지 센 3발)', !/전탄/.test(lead.dmg) && !/3발 동시/.test(lead.nm), lead.nm + ' | ' + lead.dmg);
  vi = rows.findIndex(r => r.volley);
  check('도합 줄이 있다', vi >= 0);
  if (vi >= 0) {
    const exp = expectByLv('フリント', { '120mmマシンガン［連動射撃］': 1, 'フリント用頭部バルカン砲x2［連動射撃］': 1, '胸部マシンガンx2［連動射撃］': 1 });
    const t = num((rows[vi].tot.match(/^[\d,]+/) || [])[0]);
    console.log('     ' + rows[vi].tot + ' | ' + rows[vi].parts);
    check('도합이 세 무장 1발씩의 합이다', exp[t] != null, t + ' — 기대 ' + Object.keys(exp).join(' / '));
  }

  // 프리덤 — 묶지 않는다(기준 무장이 이미 합계)
  console.log('\n■ 프리덤 건담 — 묶지 않는다');
  await pickMs(pg, '프리덤 건담');
  rows = await readTable(pg);
  check('무장 표가 그려졌다', rows.length > 3, rows.length + '행');
  check('도합 줄이 없다', !rows.some(r => r.volley));

  await br.close();
  console.log(fails ? '\n' + fails + '건 실패' : '\n동시 사격 도합 통과');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('실패:', e.message); process.exit(1); });
