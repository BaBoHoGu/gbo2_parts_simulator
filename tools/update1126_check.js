// 2026-11-26 조정(위키 반영 2026-12-09)이 들여온 스킬 문구 꼴 — 앱과 대결이 원문대로 읽는가.
//   node tools/update1126_check.js        (먼저 node tools/build.js)
//
// ■ 왜 — 조정 반영 뒤 대결로 재 보니 다섯 군데가 틀렸다(2026-12-09):
//   ① 「汎用カテゴリからの被ダメージは－20%」 — 「は」 가 끼면 병과 경감으로 못 읽고 상대 가리지 않는 −20% 로 걸었다
//      (풀아머 ZZ 바이오센서 J).
//   ② 「有利カテゴリの敵機から受けるダメージ」 — 내가 유리한 병과(지원 → 범용)의 공격이 「**주는**」 피해 문장인데
//      경감으로 읽어 상대 가리지 않는 −30% 를 하나 더 걸었다(G 도어즈 사이코플레이트 공진).
//   ③ 「機体HPが50%以下になった際 … 格闘攻撃中は…」 — HP 로 켜지는 스킬 전체를 「격투중」 으로 잡아 대결에서 HP 로 안 켜졌다
//      (바이오센서 · 바이오센서 J/P · 공진(E) 8기). 격투 중 몫만 떼어 「(추가)」 항목으로 둔다.
//   ④ 「サイコミュ兵装以外の…与ダメージ」 — 풀 어택 +20% 가 사이코 플레이트(사이코뮤)에도 붙었다.
//   ⑤ 부여받은 対空射撃補助プログラム(상대가 공중일 때만)이 부모의 HP 50% 문턱만으로 켜져 지상의 범용에게도 +50% 가 붙었다.
//
// ■ 2026-12-10 베르가 기로스 무장 강화형 — 병과가 **머리줄**에 있고 수치는 그 아래 줄에 있다:
//     汎用カテゴリからの攻撃被弾時 / ・被ダメージ －30% / ・受けた攻撃のよろけ値を 70%…
//   ⑥ 피해 −30% 와 경직치 ×0.7 이 둘 다 상대를 가리지 않고 걸렸다.
//   ⑦ 「射撃兵装に攻撃対象の特殊緩衝材系スキル無視効果付与」 — 완충재 무시를 무장이 아니라 **스킬**이 준다. 아예 안 읽혔다.
// ⑧ 팬텀 건담 「・各耐性 20％減 でダメージ計算する」 — 세 속성을 한 번에 적은 꼴을 몰라 켤 칩도 없었다.
'use strict';
const path = require('path');
const ROOT = path.join(__dirname, '..');
const GBO2Browser = require('./lib/browser.js');
const { findChrome } = require('./lib/wiki_fetch.js');
const DG = require('./lib/duelgate.js');

let pass = 0, fail = 0;
const ok = (label, cond, extra) => {
  if (cond) { pass++; console.log('  PASS ' + label); }
  else { fail++; console.log('  FAIL ' + label + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); }
};
const FZ = 'フルアーマーΖΖガンダム', GD = 'G・ドアーズ', GEN = 'ガンダム', RAID = 'ギャン';
const near = (a, b, t = 0.005) => a != null && b != null && Math.abs(a - b) <= t;

(async () => {
  const CHROME = findChrome();
  if (!CHROME) { console.log('SKIP  Chrome 없음'); process.exit(0); }
  const br = await GBO2Browser.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
  try {
    const pg = await br.newPage();
    const errs = [];
    pg.on('pageerror', e => errs.push(String(e.message).slice(0, 160)));
    await pg.goto('file:///' + path.join(ROOT, 'dist', 'gbo2-simulator.html').replace(/\\/g, '/').replace(/ /g, '%20'),
      { waitUntil: 'load', timeout: 180000 });
    await new Promise(r => setTimeout(r, 4000));

    // ── 해석(앱이 읽은 방어 스킬) ──
    const got = await pg.evaluate(() => {
      const T = window.GBO2UiTest, out = { hpAct: [], fz: null, fzx: null, gd: null };
      for (const ms of T.msData()) {
        const list = T.staggerSkillsOf(ms, T.msLevel(ms), 'normal') || [];
        for (const s of list) {
          // ③ 「機体HP…以下になった際」 로 켜지는 바이오센서 · 공진(E) 꼴 — 기체 전부
          //   (프로토타입 ZZ 「バイオセンサー（PΖΖ）」 는 다른 문구(이동중), 「(추가)」 는 떼어 낸 격투 중 몫이라 뺀다)
          if (/^能力UP「バイオセンサー[JP]?」$|^サイコミュシステム共振（E）$/.test(s.name))
            out.hpAct.push({ ms: ms.MS名, n: s.name, cond: s.cond, gate: s.hpGate && s.hpGate.pct });
        }
        const pick = n => { const s = list.find(x => x.name === n); return s ? { cond: s.cond, cuts: s.cuts, gate: s.hpGate && s.hpGate.pct } : null; };
        if (ms.MS名 === 'フルアーマーΖΖガンダム_LV1') { out.fz = pick('能力UP「バイオセンサーJ」'); out.fzx = pick('能力UP「バイオセンサーJ」(추가)'); }
        if (ms.MS名 === 'G・ドアーズ_LV1') out.gd = pick('サイコプレート共振（GD）');
      }
      return out;
    });
    const { fz, fzx, gd } = got;
    console.log('FAZZ', JSON.stringify(fz), '| (추가)', JSON.stringify(fzx), '\nG도어즈', JSON.stringify(gd));
    ok('① FAZZ 바이오센서 J: 「汎用カテゴリからの被ダメージは」 를 범용 한정 −20% 로', fz && fz.cuts.some(c => c.pct === 20 && (c.foeCat || []).includes('汎用')), fz);
    ok('① FAZZ 바이오센서 J: 상대 가리지 않는 −20% 가 없다', fz && !fz.cuts.some(c => c.pct === 20 && !c.foeCat), fz);
    ok('② G도어즈 공진: 범용 한정 −30%', gd && gd.cuts.some(c => c.pct === 30 && (c.foeCat || []).includes('汎用')), gd);
    ok('② G도어즈 공진: 「有利カテゴリ」 문장이 경감으로 새지 않는다(모든 경감에 병과)', gd && gd.cuts.length && gd.cuts.every(c => c.foeCat), gd);
    ok('③ 바이오센서 · 공진(E) 꼴이 6개 이상 잡힌다', got.hpAct.length >= 6, got.hpAct.length);
    const notHp = got.hpAct.filter(x => x.cond !== 'HP조건' || !(x.gate > 0));
    ok('③ 전부 HP 조건(문턱 있음)으로 켜진다', got.hpAct.length && !notHp.length, notHp.slice(0, 5));
    ok('③ FAZZ 격투 중 몫은 「(추가)」 항목(격투중)', fzx && fzx.cond === '격투중' && fzx.cuts.some(c => c.pct === 50), fzx);

    // ── 대결 ──
    const fac = async (foe, atk, hp) => (await DG.measure(pg, { me: atk, foe, hp, melee: false })).경감배수;
    // 맞는 쪽 HP 40% = 발동. FAZZ 내빔 코팅은 HP 50% 미만이면 무효라 이 배수에 안 들어간다
    for (const [foe, gen, raid] of [[GD, 0.7, 1], [FZ, 0.48, 0.6]]) {
      const g = await fac(foe, GEN, 40), r = await fac(foe, RAID, 40);
      ok(`대결 ${foe} HP40% — 범용에게 맞으면 ×${gen}`, near(g, gen), g);
      ok(`대결 ${foe} HP40% — 강습에게 맞으면 ×${raid}`, near(r, raid), r);
    }
    const gdHp = await fac(GD, GEN, 100);
    ok('대결 G도어즈 HP100% — 공진 안 켜짐(×1)', near(gdHp, 1), gdHp);

    const br0 = await DG.measure(pg, { me: GD, foe: GEN, weapon: 'ビーム・ライフル$' });
    const brFA = await DG.measure(pg, { me: GD, foe: GEN, weapon: 'ビーム・ライフル$', buffs: ['フルアタック'] });
    const pp0 = await DG.measure(pg, { me: GD, foe: GEN, weaponExact: 'サイコプレート［射出］' });
    const ppFA = await DG.measure(pg, { me: GD, foe: GEN, weaponExact: 'サイコプレート［射出］', buffs: ['フルアタック'] });
    ok('④ 풀 어택: 빔 라이플 +20%', near(brFA.한발 / br0.한발, 1.2, 0.01), { on: brFA.한발, off: br0.한발 });
    ok('④ 풀 어택: 사이코 플레이트(사이코뮤)에는 안 붙는다', pp0.한발 > 0 && near(ppFA.한발 / pp0.한발, 1, 0.001), { on: ppFA.한발, off: pp0.한발 });

    const aa = await DG.measure(pg, { me: GD, foe: GEN, weapon: 'ビーム・ライフル$', meHp: 40 });
    const aaOn = await DG.measure(pg, { me: GD, foe: GEN, weapon: 'ビーム・ライフル$', meHp: 40, buffs: ['対空射撃補助プログラム'] });
    ok('⑤ 대공 사격 보조: G도어즈 HP 40% 만으로는 안 켜진다', !(aa.스킬피해 || []).includes(50), aa.스킬피해);
    ok('⑤ 대공 사격 보조: 손으로 켜면 범용 상대 +50%', aa.한발 > 0 && near(aaOn.한발 / aa.한발, 1.5, 0.02), { on: aaOn.한발, off: aa.한발 });

    // ── ⑥⑦ 베르가 기로스 무장 강화형 ──
    const BG = 'ベルガ・ギロス武装強化型', HT = '高出力T・ユニット制御機構';
    const bg = await pg.evaluate((b, n) => {
      const T = window.GBO2UiTest, ms = T.msData().find(m => m.MS名 === b + '_LV1');
      const x = ms && (T.staggerSkillsOf(ms, T.msLevel(ms), 'normal') || []).find(k => k.name === n);
      return x ? { cuts: x.cuts, mult: x.mult, catMult: x.catMult } : null;
    }, BG, HT);
    ok('⑥ 베르가 강화형: 피해 −30% 는 범용 한정', bg && bg.cuts.length && bg.cuts.every(c => c.foeCat && c.foeCat.includes('汎用')), bg);
    ok('⑥ 베르가 강화형: 경직치 ×0.7 도 범용 한정', bg && bg.mult === 1 && bg.catMult && bg.catMult.mult === 0.7 && bg.catMult.foeCat.includes('汎用'), bg);
    // LV2 는 위키 수치가 아직 「？%」 라 잴 것이 없다 — LV1 로 잰다
    const hitBy = async (atk, defs) => DG.measure(pg, { me: atk, foe: BG + '_LV1', melee: false, defs });
    const g0 = await hitBy(GEN, []), g1 = await hitBy(GEN, [HT]), r0 = await hitBy(RAID, []), r1 = await hitBy(RAID, [HT]);
    ok('⑥ 대결: 범용에게 맞으면 ×0.7', near(g1.경감배수 / g0.경감배수, 0.7), [g0.경감배수, g1.경감배수]);
    ok('⑥ 대결: 강습에게 맞으면 그대로', near(r1.경감배수 / r0.경감배수, 1), [r0.경감배수, r1.경감배수]);
    ok('⑥ 대결: 경직치 ×0.7 이 범용에게만 걸린다', g1.경직 && g0.경직 && /×0.7/.test(g1.경직.설명) && !/×0.7/.test(g0.경직.설명) && r1.경직.설명 === r0.경직.설명,
      [g0.경직, g1.경직, r0.경직, r1.경직]);
    // ⑦ 상대가 특수 완충재를 켰을 때 — 스킬을 켜면 사격은 그 경감을 안 받고, 격투는 그대로 받는다
    const BUF = '背部オプション特殊緩衝材', FB = 'フルアーマー百式改';
    const shot = (buffs, melee) => DG.measure(pg, { me: BG + '_LV1', foe: FB, melee, defs: [BUF], buffs });
    const s0 = await shot([], false), s1 = await shot([HT], false), m0 = await shot([], true), m1 = await shot([HT], true);
    ok('⑦ 사격: 스킬을 켜면 상대 특수 완충재 무시', s0.경감배수 < 1 && s1.경감배수 > s0.경감배수, [s0.경감배수, s1.경감배수]);
    ok('⑦ 격투: 스킬을 켜도 완충재가 그대로 걸린다', m0.경감배수 < 1 && near(m0.경감배수, m1.경감배수), [m0.경감배수, m1.경감배수]);

    // ⑧ 팬텀 건담 강제 2단계 방열 모드 「各耐性 20％減」 — 사격·격투 어느 무장이든 상대 내성 −20%
    for (const melee of [false, true]) {
      const p0 = await DG.measure(pg, { me: 'ファントムガンダム', foe: GEN, melee });
      const p1 = await DG.measure(pg, { me: 'ファントムガンダム', foe: GEN, melee, buffs: ['強制二段階放熱モード'] });
      ok('⑧ 팬텀 건담 강제 2단계 방열: ' + (melee ? '격투' : '사격') + ' 상대 내성 −20%', p0.적내성깎기 === 0 && p1.적내성깎기 === 20 && p1.내구 < p0.내구,   // 상대 내성은 「한발」 이 아니라 「내구」(실효 HP) 쪽에 들어간다
        [p0.적내성깎기, p1.적내성깎기, p0.내구, p1.내구]);
    }

    ok('페이지 오류 없음', errs.length === 0, errs);
  } finally { await br.close(); }
  console.log(`\n${pass} PASS / ${fail} FAIL`);
  process.exit(fail ? 1 : 0);
})();
