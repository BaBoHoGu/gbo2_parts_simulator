// 파츠 화면의 「현재 HP」 — HP 조건 스킬이 HP 로 켜지고, 내구 지표가 HP 구간별로 세어지는가.
//   node tools/build.js && node tools/hpbuild_check.js
//
// 왜 (2026-12-01 사용자 요청 — 「파츠 적용에서도 스킬을 적용하면 체력이 조정되도록」)
//   대결은 11-18 부터 「HP 가 근원, 스킬은 HP 를 따른다」 였는데, 파츠 화면은 HP 조건 스킬을 손으로 켜고
//   그 경감을 **HP 전체**에 걸었다. 「HP 50% 이하 −30%」 를 켜면 내구 지표가 만피부터 0 까지 −30% 로 세어져
//   부풀었다 — 실측(빔 내구, 파츠 없이) 게마르크 사이코 필드 +54% · Z건담 3호기 P2 +43% · 자쿠Ⅲ 개 +33% · 사자비 +11%.
//
// 재는 것
//   ① core.hpBands — 시작 HP 에서 0 까지 문턱마다 끊는다(겹친 문턱 하나로 · 시작보다 높은 문턱은 버림)
//   ② HP 조건 방어 스킬이 있는 기체 — 「현재 HP」 줄이 뜨고 단추는 100 과 그 문턱
//   ③ 내구 지표 = 구간 폭으로 가중한 값: 꺼진 값 × (1 − p) + 켜진 값 × p  (만피 · 문턱 p 이하 하나일 때)
//   ④ 단추·칩을 **진짜 마우스로** 누르면 HP 가 문턱으로 옮겨지고, 지표는 「(HP p%부터)」 = 켜진 값 × p
//   ⑤ 켜진 HP 조건 칩은 끌 수 없다(HP 를 바꿔야 꺼진다 — 대결과 같은 사용자 결정)
//   ⑥ 공격 버프: HP 로 켜지는 것은 누르면 HP 가 옮겨지며 켜지고, 직접 발동 + HP 조건은 HP 밖으로 나가면 꺼졌다 돌아오면 다시 켜진다
//   ⑦ 기체를 바꾸면 HP 100 으로 · HP 조건 스킬이 없는 기체엔 「현재 HP」 줄이 없다(죽은 손잡이 금지)
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const C = require(path.join(ROOT, 'src', 'core.js'));
const DIST = path.join(ROOT, 'dist', 'gbo2-simulator.html');

let pass = 0, fail = 0;
const ok = (label, good, extra) => {
  console.log((good ? '  PASS ' : '  FAIL ') + label + (!good && extra !== undefined ? '  — ' + JSON.stringify(extra) : ''));
  good ? pass++ : fail++;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const near = (a, b, tol = 2) => Math.abs(a - b) <= tol;

/* ── ① core.hpBands ─────────────────────────────────────────── */
{
  const b = C.hpBands(100, [{ op: 'le', pct: 50 }, { op: 'ge', pct: 80 }, { op: 'le', pct: 50 }]);
  ok('문턱마다 끊는다 — 100→80→50→0, 겹친 문턱은 하나', JSON.stringify(b.map(x => [x.hi, x.lo])) === '[[100,80],[80,50],[50,0]]', b);
  const c = C.hpBands(40, [{ op: 'le', pct: 50 }]);
  ok('시작보다 높은 문턱은 버린다 — 40→0 한 구간', c.length === 1 && c[0].hi === 40 && c[0].lo === 0, c);
  ok('HP 만으로 켜지는 문턱만 — 다른 동작·한 방 크기·절대값은 거른다',
    !C.hpAutoGate({ op: 'le', pct: 50, andCond: true }) && !C.hpAutoGate({ op: 'le', pct: 50, hitCond: '2000 이하' })
    && !C.hpAutoGate({ op: 'ge', abs: 1000 }) && !!C.hpAutoGate({ op: 'le', pct: 50 }));
}

(async () => {
  if (!fs.existsSync(DIST)) { console.log('  (건너뜀) dist 가 없다 — node tools/build.js 먼저'); process.exit(1); }
  const GBO2Browser = require('./lib/browser.js');
  const { findChrome } = require('./lib/wiki_fetch.js');
  const br = await GBO2Browser.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox', '--allow-file-access-from-files'] });
  const pg = await br.newPage();
  await pg.setViewport({ width: 1500, height: 1000, deviceScaleFactor: 1 });
  await pg.goto('file:///' + DIST.split(path.sep).join('/').replace(/ /g, '%20'), { waitUntil: 'load', timeout: 180000 });
  await sleep(2500);

  /* 시험할 기체를 데이터에서 고른다(이름을 박지 않는다 — 데이터가 바뀌어도 꼴이 맞는 기체를 찾는다) */
  const pick = await pg.evaluate(() => {
    const T = window.GBO2UiTest, out = {};
    for (const m of T.msData()) {
      T.setMs(m);
      const h = T.buildHp();
      const g = h.gates;
      if (!out.def) {
        const d = g.find(x => x.kind === 'def' && x.gate.op === 'le' && g.filter(y => y.kind === 'def').length === 1 && !g.some(y => y.kind !== 'def'));
        if (d) {
          const on = T.enduranceSpans(h.total, [], { skillMs: m, startPct: 100, skills: new Set([d.name]) });
          const off = T.enduranceSpans(h.total, [], { skillMs: m, startPct: 100, skills: new Set() });
          if (on.beam.value > off.beam.value * 1.05) out.def = { ms: m.MS名, name: d.name, ko: d.ko, p: d.gate.pct, on: on.beam.value, off: off.beam.value };
        }
      }
      if (!out.buff) { const x = g.find(y => y.kind === 'buff' && y.gate.op === 'le'); if (x) out.buff = { ms: m.MS名, ko: x.ko, name: x.name, p: x.gate.pct }; }
      if (!out.manual) { const x = g.find(y => y.kind === 'manual' && y.gate.op === 'le'); if (x) out.manual = { ms: m.MS名, ko: x.ko, name: x.name, p: x.gate.pct }; }
      if (!out.none && !g.length) out.none = m.MS名;
      if (out.def && out.buff && out.manual && out.none) break;
    }
    return out;
  });
  ok('시험할 기체를 찾았다 (HP 조건 방어 · HP 자동 버프 · 직접 발동 버프 · 없음)', !!(pick.def && pick.buff && pick.manual && pick.none), pick);
  console.log('  기체: 방어 ' + (pick.def && pick.def.ms) + ' / 자동 버프 ' + (pick.buff && pick.buff.ms) + ' / 직접 발동 ' + (pick.manual && pick.manual.ms) + ' / 없음 ' + pick.none);

  /** 기체 선택 화면에서 그 기체 카드를 진짜 마우스로 눌러 파츠 화면으로 */
  async function openMs(name) {
    await pg.evaluate(() => { const b = document.querySelector('#stepper li[data-step="select"]'); if (b) b.click(); });
    await sleep(500);
    await pg.evaluate(q => { const i = document.querySelector('#msQuery'); i.value = q; i.dispatchEvent(new Event('input', { bubbles: true })); }, name);
    await sleep(800);
    const at = await pg.evaluate(n => {
      const c = [...document.querySelectorAll('#msList .ms-card')].find(e => e.dataset.ms === n);
      if (!c) return null;
      c.scrollIntoView({ block: 'center' });
      const r = c.getBoundingClientRect(), x = r.left + 30, y = r.top + 20;
      const h = document.elementFromPoint(x, y);
      return { x, y, hit: !!(h && c.contains(h) && !h.closest('.ms-info, .ms-fav')) };
    }, name);
    if (!at || !at.hit) return false;
    await pg.mouse.click(at.x, at.y);
    await sleep(1500);
    return pg.evaluate(() => document.body.classList.contains('view-build'));
  }
  /** 선택자의 요소를 진짜 마우스로 — 닿는지(elementFromPoint) 먼저 본다 */
  async function clickEl(fnSrc, arg) {
    const at = await pg.evaluate(new Function('arg', `
      const e = (${fnSrc})(arg); if (!e) return null;
      e.scrollIntoView({ block: 'center' });
      const r = e.getBoundingClientRect(), x = r.left + Math.min(12, r.width / 2), y = r.top + r.height / 2;
      const h = document.elementFromPoint(x, y);
      return { x, y, hit: !!(h && (h === e || e.contains(h) || (e.control && h === e.control))) };`), arg);
    if (!at || !at.hit) return at || { miss: true };
    await pg.mouse.click(at.x, at.y);
    await sleep(700);
    return { ok: true };
  }
  const hpNow = () => pg.evaluate(() => window.GBO2UiTest.buildHp());
  const duraDom = () => pg.evaluate(() => {
    const row = [...document.querySelectorAll('#statBody .dura-row')].find(r => /내구 지표/.test((r.querySelector('.dura-lb') || {}).textContent || ''));
    if (!row) return null;
    const cells = [...row.querySelectorAll('.dura-cell')].map(c => Number((c.querySelector('.dura-v') || {}).textContent.replace(/,/g, '')));
    return { label: row.querySelector('.dura-lb').textContent, solid: cells[0], beam: cells[1], melee: cells[2] };
  });
  const hpRow = () => pg.evaluate(() => {
    const r = document.querySelector('#statBody .hp-row');
    return r ? { btns: [...r.querySelectorAll('.hp-b')].map(b => b.textContent), val: r.querySelector('.hp-in').value } : null;
  });

  /* ── ② ③ HP 조건 방어 스킬 ────────────────────────────────── */
  if (pick.def) {
    const D = pick.def;
    ok('② 방어 기체로 들어간다 (' + D.ms + ')', await openMs(D.ms));
    const row = await hpRow();
    ok('② 「현재 HP」 줄이 뜨고 단추는 100 과 문턱 ' + D.p + '%', !!row && row.btns.includes('100%') && row.btns.includes(D.p + '%') && row.val === '100', row);
    const d0 = await duraDom();
    const want = D.off * (1 - D.p / 100) + D.on * (D.p / 100);
    ok('③ 만피 내구 지표(빔) = 꺼진 값 × (1 − p) + 켜진 값 × p  (' + D.off + '·' + D.on + ' → ' + Math.round(want) + ')',
      !!d0 && near(d0.beam, want), { 화면: d0 && d0.beam, 기대: Math.round(want) });
    ok('③ 예전처럼 HP 전체에 건 값(' + D.on + ')보다 작다', !!d0 && d0.beam < D.on, d0);

    /* ④ 문턱 단추를 진짜 마우스로 */
    const c1 = await clickEl(`p => [...document.querySelectorAll('#statBody .hp-row .hp-b')].find(b => b.textContent === p + '%')`, D.p);
    const h1 = await hpNow(), d1 = await duraDom();
    ok('④ 「' + D.p + '%」 단추 → 현재 HP ' + D.p, !!c1.ok && h1.hp === D.p, { c1, hp: h1.hp });
    ok('④ 지표 이름에 「(HP ' + D.p + '%부터)」 · 값 = 켜진 값 × p', !!d1 && /HP \d+%부터/.test(d1.label) && near(d1.beam, D.on * D.p / 100), { d1, 기대: Math.round(D.on * D.p / 100) });

    /* 100% 로 돌리고, 방어 스킬 칩을 눌러 HP 를 옮긴다 */
    await clickEl(`() => [...document.querySelectorAll('#statBody .hp-row .hp-b')].find(b => b.textContent === '100%')`);
    ok('④ 「100%」 단추 → 만피로', (await hpNow()).hp === 100);
    await pg.evaluate(() => {
      const h = [...document.querySelectorAll('#statBody .stg-head')].find(e => /방어 스킬/.test(e.textContent));
      if (h && h.getAttribute('aria-expanded') !== 'true') h.click();
    });
    await sleep(500);
    const chipSel = `n => [...document.querySelectorAll('#statBody .stg-chk.hp-auto')].find(l => (l.querySelector('.stg-nm') || {}).textContent === n)`;
    const chip0 = await pg.evaluate(new Function('n', `const l = (${chipSel})(n); return l ? { on: l.classList.contains('on'), dis: l.querySelector('input').disabled, cond: l.querySelector('.stg-cond').textContent } : null;`), D.ko);
    ok('④ HP 조건 칩은 「HP ' + D.p + '% 이하에서 자동」 · 만피에선 꺼짐', !!chip0 && !chip0.on && /에서 자동/.test(chip0.cond), chip0);
    const c2 = await clickEl(chipSel, D.ko);
    ok('④ 꺼진 HP 조건 칩을 누르면 HP 가 문턱으로', !!c2.ok && (await hpNow()).hp === D.p, c2);
    const chip1 = await pg.evaluate(new Function('n', `const l = (${chipSel})(n); return l ? { on: l.classList.contains('on'), dis: l.querySelector('input').disabled } : null;`), D.ko);
    ok('⑤ 켜진 HP 조건 칩은 끌 수 없다 (HP 를 바꿔야 꺼진다)', !!chip1 && chip1.on && chip1.dis, chip1);
  }

  /* ── ⑥ 공격 버프 ─────────────────────────────────────────── */
  const openMenu = async () => {
    await pg.evaluate(() => { document.querySelectorAll('#skillMenu').forEach(m => { if (!m.hidden) document.querySelector('#skillBtn').click(); }); });
    await sleep(200);
    const r = await clickEl(`() => document.querySelector('#skillBtn')`);
    await sleep(300);
    return r;
  };
  const itemSel = `n => [...document.querySelectorAll('.skill-item')].find(l => (l.querySelector('.k') || {}).textContent === n && l.getClientRects().length)`;
  if (pick.buff) {
    const B = pick.buff;
    ok('⑥ 자동 버프 기체로 들어간다 (' + B.ms + ')', await openMs(B.ms));
    await openMenu();
    const it0 = await pg.evaluate(new Function('n', `const l = (${itemSel})(n); return l ? { checked: l.querySelector('input').checked, txt: l.textContent } : null;`), B.ko);
    ok('⑥ 메뉴에 「HP ' + B.p + '% 이하에서 자동」 · 만피에선 꺼짐', !!it0 && !it0.checked && /에서 자동/.test(it0.txt), it0);
    const c = await clickEl(itemSel, B.ko);
    const h = await hpNow();
    ok('⑥ 누르면 HP 가 ' + B.p + '% 로 옮겨지고 그 버프가 켜진다', !!c.ok && h.hp === B.p && h.buffs.includes(B.name), { c, hp: h.hp, buffs: h.buffs });

    /* ⑥-2 HP 로 켜지는 버프가 **내성**을 올리면(바이오센서 「HP 50% 이하 내성 +15」) 구간마다 성능 합계도 달라야 한다.
       문턱 위 구간은 버프 없이 — 그래서 (만피 값 − p 값) = (100 − p)/10 × (p+10 값 − p 값). 현재 HP 의 합계 하나로 세면 깨진다(만들다 잡은 버그). */
    await pg.evaluate(() => { const m = document.querySelector('#skillMenu'); if (m && !m.hidden) document.querySelector('#skillBtn').click(); });
    await sleep(300);
    const setHpInput = async v => {
      const r = await clickEl(`() => document.querySelector('#statBody .hp-row .hp-in')`);
      if (!r.ok) return r;
      await pg.keyboard.down('Control'); await pg.keyboard.press('KeyA'); await pg.keyboard.up('Control');
      await pg.keyboard.type(String(v)); await pg.keyboard.press('Enter'); await sleep(700);
      return { ok: (await hpNow()).hp === v };
    };
    const vAt = async v => { const r = await setHpInput(v); const d = await duraDom(); return r.ok && d ? d.beam : null; };
    const v100 = await vAt(100), vp = await vAt(B.p), vq = await vAt(B.p + 10);
    const lhs = v100 - vp, rhs = (100 - B.p) / 10 * (vq - vp);
    ok('⑥-2 HP 입력칸에 쳐서 바꿀 수 있다', v100 != null && vp != null && vq != null, { v100, vp, vq });
    ok('⑥-2 문턱 위 구간은 버프 없이 센다 — (만피 − ' + B.p + '%) = ' + (100 - B.p) / 10 + ' × (' + (B.p + 10) + '% − ' + B.p + '%)',
      v100 != null && Math.abs(lhs - rhs) <= Math.max(3, (100 - B.p) / 10 * 2), { lhs, rhs, v100, vp, vq });
  }
  if (pick.manual) {
    const M = pick.manual;
    ok('⑥ 직접 발동 기체로 들어간다 (' + M.ms + ')', await openMs(M.ms));
    await openMenu();
    const it0 = await pg.evaluate(new Function('n', `const l = (${itemSel})(n); return l ? { checked: l.querySelector('input').checked, txt: l.textContent } : null;`), M.ko);
    ok('⑥ 메뉴에 「HP ' + M.p + '% 이하에서 직접 발동」', !!it0 && /에서 직접 발동/.test(it0.txt), it0);
    const c = await clickEl(itemSel, M.ko);
    let h = await hpNow();
    ok('⑥ HP 밖에서 누르면 HP 를 ' + M.p + '% 로 옮기고 켠다', !!c.ok && h.hp === M.p && h.buffs.includes(M.name), { c, hp: h.hp, buffs: h.buffs });
    await pg.evaluate(() => { const m = document.querySelector('#skillMenu'); if (m && !m.hidden) document.querySelector('#skillBtn').click(); });
    await sleep(300);
    await clickEl(`() => [...document.querySelectorAll('#statBody .hp-row .hp-b')].find(b => b.textContent === '100%')`);
    h = await hpNow();
    ok('⑥ HP 를 올리면 꺼진다', h.hp === 100 && !h.buffs.includes(M.name), h);
    await clickEl(`p => [...document.querySelectorAll('#statBody .hp-row .hp-b')].find(b => b.textContent === p + '%')`, M.p);
    h = await hpNow();
    ok('⑥ 다시 내리면 고른 그대로 켜진다', h.hp === M.p && h.buffs.includes(M.name), h);
  }

  /* ── ⑦ 기체를 바꾸면 100 · 없는 기체엔 줄이 없다 ───────────────── */
  if (pick.none) {
    ok('⑦ HP 조건 스킬이 없는 기체로 들어간다 (' + pick.none + ')', await openMs(pick.none));
    ok('⑦ 기체를 바꾸면 현재 HP 100', (await hpNow()).hp === 100);
    ok('⑦ HP 조건 스킬이 없는 기체엔 「현재 HP」 줄이 없다', (await hpRow()) === null);
  }

  await br.close();
  console.log('\n' + pass + ' PASS / ' + fail + ' FAIL');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
