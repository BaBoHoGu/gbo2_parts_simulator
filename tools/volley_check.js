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

/* ── ④ 대결(2026-12-08) — 묶음의 탄은 동시든 연속이든 **하나하나가 자기 히트**다(사용자 지시).
   무장마다 대결의 한 무장 셈(자기 속성 내성 · 경감)으로 한 히트를 얻어 히트 수만큼 더하고, HP 로 바꿔 합친다.
   값은 DOM 이 아니라 GBO2Duel.attack() 결과(duelgate.measure)로 잰다. */
const { measure } = require('./lib/duelgate.js');
const TYPEB = 'フルアーマーガンダム［タイプB］';
const TB_HITS = { '大型ミサイル・ランチャー（一斉射撃）': 2, '多連装ミサイル・ランチャー（一斉射撃）': 10,
  'ミサイル・ベイ［肩部］（一斉射撃）': 12, '［タイプB］用頭部バルカン（一斉射撃）': 12 };
/** 맞는 쪽 HP 비율을 손으로 따라간다 — fracOf(f) 는 그 HP 에서 한 번 쏠 때 깎는 비율 */
const follow = fracOf => { let f = 1, n = 0; while (f > 1e-9 && n < 500) { f = Math.round((f - fracOf(f)) * 1e9) / 1e9; n++; } return n; };
const fracSum = v => v.무장.reduce((s, x) => s + x.한발 / x.내구, 0);

async function duelPart(pg) {
  console.log('\n■ 대결 — 풀 아머 건담[타입 B] 일제 사격 → 건담');
  const v0 = await measure(pg, { me: TYPEB, foe: 'ガンダム', weaponExact: '大型ミサイル・ランチャー（一斉射撃）' });
  const V = v0 && v0.묶음;
  check('attack() 에 묶음 전체(r.volley)가 실린다', !!(V && V.무장), v0 && (v0.오류 || JSON.stringify(v0.묶음)));
  if (V && V.무장) {
    check('묶음 무장 4개', V.무장.length === 4, V.무장.length);
    check('무장마다 히트 수가 무장 표와 같다(2 · 10 · 12 · 12)', V.무장.every(x => TB_HITS[x.이름] === x.히트), V.무장.map(x => x.이름 + '×' + x.히트).join(' '));
    // 화면 — 머리 숫자가 묶음 발수, 결론도 묶음 발수로
    const ui = await pg.evaluate(sel => {
      // 결론은 양쪽 무장이 다 골라져야 나온다 — 오른쪽(건담)은 첫 사격 무장
      const D = window.GBO2Duel, S = D.state;
      const rw = D.weaponsOf(S.R).find(w => !w.melee && w.power > 0);
      if (rw) { S.R.wKey = rw.key; D.use({}); }
      const c = document.querySelector(sel);
      const k = c && c.querySelector('.dc-kill');
      const vd = document.querySelector('#duelModal .dc-verdict');
      return { kill: k ? parseInt(k.textContent, 10) : null, verdict: vd ? vd.textContent : '' };
    }, v0.카드);
    check('카드 머리 숫자가 묶음 발수다', ui.kill === V.발수, ui.kill);
    check('결론도 묶음 발수로 견준다', new RegExp('^나 ' + V.발수 + '발').test(ui.verdict.trim()), ui.verdict);

    // 「이 무장만」 단추 — 진짜 마우스로 누르면 한 무장 셈으로 돌아간다
    const press = async tx => {
      const pt = await pg.evaluate(tx => {
        const b = [...document.querySelectorAll('.duel-side[data-side="L"] .ds-volley .seg-btn')].find(e => e.textContent.trim() === tx);
        if (!b) return null;
        b.scrollIntoView({ block: 'center' });
        const r = b.getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        const top = document.elementFromPoint(x, y);
        return { x, y, hit: !!top && (top === b || b.contains(top)) };
      }, tx);
      if (!pt || !pt.hit) return pt;
      await pg.mouse.click(pt.x, pt.y);
      await sleep(300);
      return pt;
    };
    const p1 = await press('이 무장만');
    check('「이 무장만」 단추가 보이고 눌린다', !!(p1 && p1.hit), JSON.stringify(p1));
    const k1 = await pg.evaluate(sel => { const k = document.querySelector(sel + ' .dc-kill'); return k ? parseInt(k.textContent, 10) : null; }, v0.카드);
    check('「이 무장만」 이면 기준 무장 하나의 발수', k1 === v0.발수, k1 + ' vs ' + v0.발수);
    await press('묶음 전체');
    const k2 = await pg.evaluate(sel => { const k = document.querySelector(sel + ' .dc-kill'); return k ? parseInt(k.textContent, 10) : null; }, v0.카드);
    check('「묶음 전체」 로 돌아오면 묶음 발수', k2 === V.발수, k2);
    // 무장마다 한 히트 = 그 무장을 「이 무장만」 으로 고른 한 무장 셈의 한 히트 — 위력을 먼저 더하지 않았다
    for (const x of V.무장) {
      const one = await measure(pg, { me: TYPEB, foe: 'ガンダム', weaponExact: x.이름, volley: false });
      check('「' + x.이름 + '」 한 히트가 그 무장 하나의 셈과 같다', one && one.한방 === x.한방 && one.내구 === x.내구, one && (one.한방 + ' vs ' + x.한방));
      check('「' + x.이름 + '」 한 발 = 한 히트 × 히트 수 + 고정', x.한발 === x.한방 * x.히트 + x.고정, x.한발);
    }
    check('1발 HP = 무장별 HP 의 합', V.HP눈금 === V.무장.reduce((s, x) => s + x.HP, 0), V.HP눈금);
    const want = follow(() => fracSum(V));
    check('격파 발수 = 무장별 깎는 비율의 합으로 따라간 것 (' + want + '발)', V.발수 === want, V.발수);
    check('묶음 발수가 기준 무장 하나보다 적다', V.발수 < v0.발수, V.발수 + ' vs ' + v0.발수);
    // 경직 — 묶음의 히트가 각자 누적치를 쌓는다
    const S = Math.round(V.무장.reduce((s, x) => s + x.경직히트당 * x.히트, 0) * 100) / 100;
    check('경직 — 묶음 한 번 누적치 = 무장별 히트당 × 히트 수의 합', V.경직 && V.경직.sum === S, V.경직 && V.경직.sum + ' vs ' + S);
    check('경직 — 묶음 몇 번 = 임계 ÷ 묶음 한 번 올림', V.경직 && V.경직.trig === Math.ceil(V.경직.threshold / S), V.경직 && V.경직.trig);
    check('사거리가 짧은 무장을 적는다', (V.알림 || []).some(t => /250m/.test(t)), V.알림);
  }

  // 맞는 쪽 HP 조건 스킬 — 프로토타입 사이코 건담 폭주(50% 이하 받는 피해 ×1.35)를 묶음도 따라간다
  console.log('\n■ 대결 — 묶음이 맞는 쪽 HP 구간을 따라간다 (프로토타입 사이코 건담)');
  const h100 = await measure(pg, { me: TYPEB, foe: 'プロトタイプ・サイコ・ガンダム', weaponExact: '大型ミサイル・ランチャー（一斉射撃）' });
  const h50 = await measure(pg, { me: TYPEB, foe: 'プロトタイプ・サイコ・ガンダム', weaponExact: '大型ミサイル・ランチャー（一斉射撃）', hp: 50 });
  if (h100 && h100.묶음 && h50 && h50.묶음 && h100.묶음.무장) {
    const a = fracSum(h100.묶음), b = fracSum(h50.묶음);
    check('50% 에서는 묶음 한 번이 더 깎는다(폭주)', b > a, a + ' vs ' + b);
    const want = follow(f => (f > 0.5 ? a : b));
    check('만피에서 격파 = 50% 까지 스킬 없이, 그 뒤 폭주로 따라간 것 (' + want + '발)', h100.묶음.발수 === want, h100.묶음.발수);
  } else check('HP 구간 셈이 나온다', false, JSON.stringify(h100 && h100.묶음));

  // 속성이 섞인 묶음 — 고트라탄 빔 + 실탄을 각자의 내성으로 (건탱크Ⅱ: 내실탄 ≠ 내빔)
  console.log('\n■ 대결 — 고트라탄 빔 + 실탄 → 건탱크Ⅱ (내성이 다르다)');
  const g = await measure(pg, { me: 'ゴトラタン', foe: 'ガンタンクⅡ', weapon: '（ビーム部分）' });
  const GV = g && g.묶음;
  if (GV && GV.무장) {
    const bm = GV.무장.find(x => x.속성 === 'beam'), sd = GV.무장.find(x => x.속성 === 'solid');
    check('빔 · 실탄 무장이 둘 다 있다', !!bm && !!sd);
    if (bm && sd) {
      check('빔은 내빔, 실탄은 내실탄으로 — 내성 값이 다르다', bm.내성 !== sd.내성 && bm.내구 !== sd.내구, bm.내성 + ' / ' + sd.내성);
      check('같은 내구 자가 아니라고 안다', GV.같은내구 === false);
      for (const x of [bm, sd]) {
        const one = await measure(pg, { me: 'ゴトラタン', foe: 'ガンタンクⅡ', weaponExact: x.이름, volley: false });
        check('「' + x.이름 + '」 한 히트가 그 무장 하나의 셈과 같다', one && one.한방 === x.한방 && one.내구 === x.내구, one && (one.오류 || one.한방 + ' vs ' + x.한방));
      }
      check('격파 발수 = 무장별 깎는 비율의 합으로 따라간 것', GV.발수 === follow(() => fracSum(GV)), GV.발수);
    }
  } else check('고트라탄 묶음이 나온다', false, JSON.stringify(g && (g.오류 || g.묶음)));

  // 배리어 — 깨질 때까지 몇 번은 히트 피해 합으로, 합계는 「깨지는 묶음의 남은 히트」 만큼 범위
  console.log('\n■ 대결 — 묶음이 배리어를 깬다 (ν건담 핀 판넬［防御］ HP 3000)');
  const b = await measure(pg, { me: TYPEB, foe: 'νガンダム', weaponExact: '大型ミサイル・ランチャー（一斉射撃）', barrier: true });
  const BV = b && b.묶음 && b.묶음.배리어;
  if (BV) {
    let s = 0;
    for (const x of b.묶음.무장) {
      const one = await measure(pg, { me: TYPEB, foe: 'νガンダム', weaponExact: x.이름, volley: false, barrier: true });
      s += (one && one.배리어 ? one.배리어.한히트HP : NaN) * x.히트;
    }
    check('배리어를 막는 묶음이다', BV.blocked === true && !BV.mixed, JSON.stringify(BV));
    check('배리어 깨기 = 배리어 HP ÷ 묶음 한 번(무장별 한 히트 × 히트 수의 합) 올림', BV.triggers === Math.ceil(BV.hp / s), BV.triggers + ' vs ' + Math.ceil(BV.hp / s) + ' (' + s + ')');
    check('합계 = 배리어 + 본체(만피부터)', BV.total === BV.triggers + b.묶음.발수, BV.total);
    check('깨지는 묶음의 남은 히트 몫으로 많아야 한 발 준다', BV.totalLo === BV.total - 1 || BV.totalLo === BV.triggers, BV.totalLo);
  } else check('배리어 셈이 나온다', false, JSON.stringify(b && (b.오류 || b.묶음)));

  // 실드 — 히트마다 그 무장의 실드 배율로
  console.log('\n■ 대결 — 묶음이 실드를 깬다 (건담)');
  for (const [me, wn] of [[TYPEB, '大型ミサイル・ランチャー（一斉射撃）'], ['フリント', '120mmマシンガン［連動射撃］']]) {
  // 2026-12-08 데이터: 묶음 무장 16개 모두 실드 배율 「표기 없음」 — 합 갈래는 배율이 생기면 그때 잰다
  const sh = await measure(pg, { me, foe: 'ガンダム', weaponExact: wn, shield: true });
  const SV = sh && sh.묶음 && sh.묶음.실드;
  if (SV) {
    let s = 0, ok = true;
    for (const x of sh.묶음.무장) {
      const one = await measure(pg, { me, foe: 'ガンダム', weaponExact: x.이름, volley: false, shield: true });
      if (!one || !one.실드 || one.실드.발수 == null) { ok = false; continue; }
      s += one.실드.한방아쇠 / one.히트 * x.히트;
    }
    console.log('     ' + me + ' 실드 ' + JSON.stringify(SV));
    if (ok) check('실드 = 실드 HP ÷ 묶음 한 번(무장별 실드 한 히트 × 히트 수의 합) 올림', SV.hits === Math.ceil(SV.hp / s), SV.hits + ' vs ' + Math.ceil(SV.hp / s));
    else check('실드 배율을 모르는 무장을 적는다', SV.hits == null && SV.bad.length > 0, JSON.stringify(SV));
  } else check('실드 셈이 나온다', false, JSON.stringify(sh && (sh.오류 || sh.묶음)));
  }

  // 프리덤 — 묶음이 아니다: 단추도 r.volley 도 없다
  console.log('\n■ 대결 — 프리덤은 묶지 않는다');
  const fr = await measure(pg, { me: 'フリーダムガンダム', foe: 'ガンダム', weapon: 'フルバースト' });
  check('프리덤 — r.volley 가 없다', fr && !fr.오류 && fr.묶음 == null, fr && (fr.오류 || JSON.stringify(fr.묶음)));
  const btnN = await pg.evaluate(() => document.querySelectorAll('.duel-side[data-side="L"] .ds-volley').length);
  check('프리덤 — 「동시」 단추가 없다', btnN === 0, btnN);
  await pg.evaluate(() => window.GBO2Duel.close());
}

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

  await duelPart(pg);
  await br.close();
  console.log(fails ? '\n' + fails + '건 실패' : '\n동시 사격 도합 통과');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('실패:', e.message); process.exit(1); });
