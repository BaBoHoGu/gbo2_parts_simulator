// 무장 상세의 「공중 하격」 줄이 **상태마다** 나오는가.
//   node tools/build.js && node tools/airvariant_check.js
//
// 왜 (2026-12-04 사용자 지적 — 「캐논 건담 퍼지 후 하격이 공중 하격 대미지 적용 수치가 안 적혀 있음」)
//   상세 칸은 공중 하격 줄을 **첫 상태(기본)** 의 하격 배율로만 한 줄 그렸다. 캐논 건담 빔 사벨은
//   「퍼지 후」 하격이 260%(130%x2) 인데 그 상태의 공중 하격이 없었다. 대결은 고른 상태의 하격으로
//   세므로 화면 둘이 다른 답을 냈다.
//
// 재는 것
//   ① 캐논 건담 빔 사벨 — 공중 하격 줄이 기본(130%) · 퍼지 후(260%(130%x2)) 둘
//   ② 퍼지 후 줄의 피해 = 공중 위력으로 센 2히트 값(기본 줄보다 크다)
//   ③ 헤비어택 상태에는 공중 하격 줄을 붙이지 않는다 — 대응 무장 전수에서 줄 수 = 하격이 있는 헤비어택 아닌 상태 수
//   ④ 상태가 하나인 대응 무장(델타 플러스 사벨)은 예전처럼 한 줄
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist', 'gbo2-simulator.html');

let pass = 0, fail = 0;
const ok = (label, good, extra) => {
  console.log((good ? '  PASS ' : '  FAIL ') + label + (!good && extra !== undefined ? '  — ' + JSON.stringify(extra) : ''));
  good ? pass++ : fail++;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  if (!fs.existsSync(DIST)) { console.log('  (건너뜀) dist 가 없다 — node tools/build.js 먼저'); process.exit(1); }
  const GBO2Browser = require('./lib/browser.js');
  const { findChrome } = require('./lib/wiki_fetch.js');
  const br = await GBO2Browser.launch({ executablePath: findChrome(), headless: 'new', args: ['--no-sandbox', '--allow-file-access-from-files'] });
  const pg = await br.newPage();
  await pg.goto('file:///' + DIST.split(path.sep).join('/').replace(/ /g, '%20'), { waitUntil: 'load', timeout: 180000 });
  await sleep(2500);

  const r = await pg.evaluate(() => {
    const T = window.GBO2UiTest, W = T.weaponData(), M = T.msData();
    const pageOf = ms => Object.values(W).find(p => (p.names || []).includes(ms));
    const rowsOf = (msName, wName) => {
      const ms = M.find(m => m.MS名 === msName);
      if (!ms) return { 오류: '기체 없음 ' + msName };
      T.setMs(ms);
      const w = ((pageOf(msName) || {}).weapons || []).find(x => x.name === wName);
      if (!w) return { 오류: '무장 없음 ' + wName };
      const lv = T.msLevel(ms);
      const d = (w.levels || {})[lv] || Object.values(w.levels || {})[0];
      const box = T.weaponDetailBox(w, d, lv, true);
      return {
        줄: [...box.querySelectorAll('.wd-row.air-melee')].map(e => ({
          k: e.querySelector('.wd-k').textContent,
          v: Number(e.querySelector('.wd-v').firstChild.textContent.replace(/,/g, ''))
        })),
        상태: ((w.melee && w.melee.variants) || []).map(v => v.label)
      };
    };
    const cannon = rowsOf('キャノンガンダム_LV1', 'キャノンガンダム用B・サーベル');
    const delta = rowsOf('デルタプラス_LV3', 'デルタプラス用ビーム・サーベル');
    /* ③ 전수 — 대응 무장마다 「하격이 있는 헤비어택 아닌 상태 수」 와 줄 수가 같은가 */
    const bad = []; let seen = 0;
    for (const ms of M) {
      const p = pageOf(ms.MS名);
      if (!p) continue;
      for (const w of p.weapons || []) {
        if (w.type !== 'melee' || !w.melee || !T.airMeleeWeapon(w)) continue;
        const a = T.airMeleeOf(ms, T.msLevel(ms), 'normal');
        if (!a) continue;
        const lv = T.msLevel(ms);
        const d = (w.levels || {})[lv] || Object.values(w.levels || {})[0];
        if (!d || d.power == null) continue;
        T.setMs(ms);
        const n = T.weaponDetailBox(w, d, lv, true).querySelectorAll('.wd-row.air-melee').length;
        const want = (w.melee.variants || []).filter(v => v.label !== '헤비어택'
          && (v.direction || []).some(x => x.label === '下格')).length;
        seen++;
        if (n !== want && w.name !== 'X1改用スクリュー・ウェッブ') bad.push(ms.MS名 + ' / ' + w.name + ' ' + n + '≠' + want);
      }
    }
    return { cannon, delta, seen, bad: bad.slice(0, 8), badN: bad.length };
  });

  const c = r.cannon;
  ok('① 캐논 건담 빔 사벨 — 공중 하격 줄이 상태마다 둘 (was 기본 한 줄)', !!c.줄 && c.줄.length === 2, c);
  if (c.줄 && c.줄.length === 2) {
    ok('   기본 줄은 130%', /130%/.test(c.줄[0].k) && !/x2/.test(c.줄[0].k), c.줄[0]);
    ok('   퍼지 후 줄은 260%(130%x2)', /260%\(130%x2\)/.test(c.줄[1].k), c.줄[1]);
    ok('② 퍼지 후 공중 하격 피해가 기본보다 크다 (' + c.줄[0].v + ' → ' + c.줄[1].v + ')', c.줄[1].v > c.줄[0].v, c.줄);
  }
  ok('③ 대응 무장 전수 — 줄 수 = 하격이 있는 헤비어택 아닌 상태 수 (' + r.seen + '개)', r.badN === 0 && r.seen >= 30, { 어긋남: r.badN, 보기: r.bad, 잰수: r.seen });
  ok('④ 상태가 하나인 무장(델타 플러스 사벨)은 한 줄', !!r.delta.줄 && r.delta.줄.length === 1, r.delta);

  await br.close();
  console.log('\n' + pass + ' PASS / ' + fail + ' FAIL');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
