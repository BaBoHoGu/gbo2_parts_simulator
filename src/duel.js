/* ═══ 대결 시뮬레이터 (피탄 시뮬을 합친 것) ═══════════════════════════
 * 앱이 밖으로 내놓은 것만 쓴다 — GBO2Core · GBO2Damage · GBO2i18n · GBO2_* 데이터.
 *
 * 앱 안쪽 함수(fireMult · staggerSkillsOf · conditionalPartCuts · fixedDamageWithParts · state)는
 * 바깥에서 부를 수 없어 간이판을 두었다. 간이판은 전부 아래 HOOK 한 곳에 모았다(★).
 * 본 적용 때는 앱 클로저 안에서 GBO2Duel.use({ ... }) 로 갈아 끼운다 — 이 파일은 고치지 않는다.
 *
 *   HOOK.hitsPerTrigger(wp, charged)  → 앱 fireMult(w).nc / .ch 의 n
 *   HOOK.defSkills(side)              → 앱 staggerSkillsOf + activeStaggerMods 의 cuts
 *   HOOK.extraCuts(A, B, wp)          → 앱 conditionalPartCuts(B 파츠, 무장)  (관통·폭풍 경감)
 *   HOOK.fixedDamage(A, wp)           → 앱 fixedDamageWithParts(w, A 파츠).total  (소이 등)
 *   HOOK.seed(left, setMs, force)     → 앱 state.ms · state.equipped · state.stage 를 왼쪽에
 *   HOOK.airMelee(side, wp)           → 앱 airMeleeOf + airMeleeWeapon  (공중 격투 위력 상승)
 *   HOOK.durability(side, st)         → 앱 enduranceOf + damageCutsOf  (속성별 내구 지표)
 *   HOOK.shield(side)                 → 앱 shieldOf        (그 쪽이 든 실드와 HP)
 *   HOOK.onShield(on)                 → 앱이 무장 표의 실드 보정 칩을 켜고 끈다
 *   HOOK.shieldHit(wp, dmg, charged, atkParts) → 앱 shieldHit + weaponIgnoresShield
 *   HOOK.bandWhy(info)                → 앱 hpBandWhy      (구간 무장의 발마다 피해)
 *   HOOK.bandUnknown(why)             → 앱 hpUnknownNote  (셈에 못 넣은 구간을 밝힌다)
 *   HOOK.foeArmorCut(side, wp)        → 앱 weaponFoeArmorCut + foeArmorCutOf  (적 내성 깎기)
 *   HOOK.react(wp)                    → 앱 reactOf         (강경직 / 조건부 강경직 / 경직)
 *   HOOK.stagger(side, wp)            → 앱 parseStagger + activeStaggerMods  (경직까지 히트)
 *   HOOK.goalRow(info)                → 앱 goalRowFor      (N발 버티기 → 자동 구성 목표)
 * ------------------------------------------------------------------ */
(function () {
  'use strict';
  const C = window.GBO2Core, D = window.GBO2Damage, T = window.GBO2i18n;
  const G = window.GBO2_DATA, WP = window.GBO2_WEAPONS || {}, SK = window.GBO2_SKILLS || {};
  const IM = window.GBO2_IMAGES || {};
  /** 검색어 — 히라가나를 가타카나로(「ざく」 → 「ザク」). 앱 쪽 matches 와 같은 규칙. */
  const searchQ = v => String(v).trim().toLowerCase().replace(/[ぁ-ゖ]/g, c => String.fromCharCode(c.charCodeAt(0) + 0x60));
  const SKT = (window.GBO2_I18N && window.GBO2_I18N.skillText) || {};
  if (!C || !D || !T || !G) return;

  /* ---------- 데이터 도우미 ---------- */
  const baseName = n => String(n).replace(/_LV\d+$/, '');
  const msLv = ms => C.msLevel(ms.MS名);
  /* 그림 주소는 **앱의 imgUrl 하나**로 정한다 — 오프라인판은 인라인(GBO2_IMAGES), 사이트판은 images/ 주소.
     예전엔 인라인만 찾아 사이트에서 기체 그림이 다 비었다. 부를 때마다 찾으므로 실리는 순서와 무관하다. */
  const imgOf = key => (typeof window.GBO2ImgUrl === 'function' ? window.GBO2ImgUrl(key) : (IM[key] || ''));
  const msImg = ms => imgOf('ms/' + baseName(ms.MS名).normalize('NFC') + '.webp');
  /** 사이트판에서 그림 파일이 없는 기체 — 기본 그림으로 **한 번만** 바꾼다(그것도 없으면 그대로 둔다) */
  const fallbackOnce = (im, dir) => { im.onerror = () => { im.onerror = null; im.src = imgOf(dir + '/_default.webp'); }; };
  const partImg = p => imgOf('parts/' + String(p.name).normalize('NFC') + '.webp');
  const koMs = ms => T.msName(ms.MS名).replace(/\s*LV\d+$/, '');
  const pageId = ms => (String(ms && ms.wiki_url || '').match(/pages\/(\d+)\.html/) || [])[1];
  const allParts = Object.values(G.parts).flat();
  const byBase = new Map();
  for (const m of G.msData) {
    const b = baseName(m.MS名);
    if (!byBase.has(b)) byBase.set(b, []);
    byBase.get(b).push(m);
  }
  for (const arr of byBase.values()) arr.sort((a, b) => msLv(a) - msLv(b));

  const ATTR_KO = { solid: '실탄', beam: '빔', melee: '격투' };
  const ICON = window.GBO2Icons;   // 아이콘 한 벌(src/icons.js)
  /* 계산식의 「무장 원문의 조건」 줄 — 조건 이름 앞에 붙인다. 글자는 그대로(조건이 글자로 읽힌다).
     무시 계열은 「무시」 를 본다 — 「실드」 만 보고 방패를 붙이면 뜻이 거꾸로 읽힌다. */
  const FX_COND_IC = [
    [/완충재[^/]*무시/, 'bufferX'], [/실드 무시/, 'shieldX'], [/^관통/, 'pierce'], [/^폭풍/, 'blast'],
    [/^상대 내(실탄|빔|격투)/, 'foeArmor'], [/HP/, 'hpBand'], [/^고정 피해/, 'fixed'],
  ];
  const ARMOR = { solid: 'armorRange', beam: 'armorBeam', melee: 'armorMelee' };
  const MS_ATTR_KO = { '強襲': '강습', '汎用': '범용', '支援': '지원' };
  const BEATS = { '汎用': '強襲', '強襲': '支援', '支援': '汎用' };
  const matchup = (a, d) => BEATS[a] === d ? 'advantage' : BEATS[d] === a ? 'disadvantage' : 'same';
  const MATCH_TXT = { advantage: '유리 ×1.3', same: '동일 ×1.0', disadvantage: '불리 ×0.8' };
  const fmt = n => Math.round(n).toLocaleString();

  const el = (tag, cls, txt) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt != null) e.textContent = txt;
    return e;
  };
  const btn = (cls, txt, on) => { const b = el('button', cls, txt); b.type = 'button'; if (on) b.onclick = on; return b; };

  /* ---------- 상태 ---------- */
  const mkSide = who => ({
    who, ms: null, stage: 6, parts: [],
    exp: C.EXPANSION_NONE, expLv: C.MAX_EXPANSION_LEVEL,   // 확장 스킬 — 쪽마다 따로 고른다
    buffs: new Set(),      // 공격·스탯 버프 스킬 (GBO2_SKILLS)
    defs: new Set(),       // 피해 경감 스킬 (msSkills 설명문)
    wKey: null, mode: 'nc', posture: 'stand', scope: false, variant: 0, dir: 0,
    air: false,            // 공중 격투 제어로 하는 공중 격투인가 (위력 상승)
    volley: true,          // 동시 사격 묶음 무장 — 묶음 전체로 센다(게임에선 따로 안 나간다). false = 고른 무장만
    shieldOn: false,       // 이 쪽이 실드로 막는가 (맞는 쪽에 걸린다)
    barrierOn: false,      // 이 쪽이 방어 판넬 배리어를 켰는가 (맞는 쪽에 걸린다)
    hp: 100,               // 현재 HP(%) — HP 조건 스킬이 이걸 보고 켜진다. 맞는 쪽은 여기서부터 격파까지 센다
    barrierKey: null,      // 둘 이상이면 고른 배리어의 원문 이름 (V2 어설트 버스터 ［防御］/［広域防御］)
    /* 공격보정 직접 입력 — null 이면 구성에서 나온 값을 쓴다(자동).
       상대 파츠를 모를 때 보정만 어림해 넣으려고 둔다. 기체를 바꾸면 풀린다(setMs). */
    corr: { shoot: null, melee: null },
    pickParts: false, pq: '', pcat: 'all', pickMs: false, mq: '',
    mf: { attr: new Set(), cost: new Set(), lv: 0 },   // 기체 고르기 필터 — 속성 · 코스트(여럿) · LV(하나, 0=전체)
    form: 'normal',        // 'normal' | 'transform' — 변형 · 변신(NT-D) · 시스템 발동(트랜잠). 앱의 state.form 과 같은 뜻
    step: 1                // 이 쪽 무장으로 상대를 몇 발 맞혔는지 (게이지 미리보기)
  });
  const S = { L: mkSide('L'), R: mkSide('R'), tab: 'L', late: false };
  /* 「4분 경과」 — 한 판의 시간이라 양쪽 공통. 대결 안에 체크를 따로 둔다(앱 화면의 체크는 내 구성에
     해당 파츠가 있을 때만 보여, 상대 쪽 교육형은 켤 길이 없었다 — 2026-10-20 사용자 지적).
     어느 쪽에도 그런 파츠가 없으면 체크가 안 보이고 **꺼진 것으로** 친다(안 보이는 체크가 수를 바꾸지 않게). */
  const hasModePart = () => [S.L, S.R].some(s => (s.parts || []).some(p => C.MODE_PARTS && C.MODE_PARTS[p.name]));
  const lateOn = () => !!S.late && hasModePart();
  const other = side => (side.who === 'L' ? S.R : S.L);

  /* ---------- 스킬 ---------- */
  /** 공격·스탯 버프 스킬 — 그 LV 에서 쓰는 효과만. */
  function buffSkills(side) {
    if (!side.ms) return [];
    const lv = msLv(side.ms), out = [];
    for (const sk of SK[baseName(side.ms.MS名)] || []) {
      const fit = (sk.levels || []).filter(l => lv >= l.from && (l.to == null || lv <= l.to));
      const e = fit[fit.length - 1];
      if (!e) continue;
      const tags = [];
      if (e.shoot) tags.push('사격+' + e.shoot);
      if (e.melee) tags.push('격투+' + e.melee);
      if (e.shootPct) tags.push('사격+' + e.shootPct + '%');
      if (e.meleePct) tags.push('격투+' + e.meleePct + '%');
      if (e.dmgAny) tags.push('피해+' + e.dmgAny + '%');
      if (e.dmgShoot) tags.push('사격피해+' + e.dmgShoot + '%');
      if (e.dmgMelee) tags.push('격투피해+' + e.dmgMelee + '%');
      // 유리한 병과를 칠 때만 걸리는 몫(グリモア（青） · 対空射撃補助 · ウェポンパージ · 覚醒) — 셈은 skillDmgPcts · advCatBonus 가 상성을 보고 한다
      // 사이코 재머는 **깎는** 쪽(−10%)이다 — 부호를 그대로 적는다(「+-10%」 이 되지 않게)
      if (e.dmgAdvAny) tags.push('유리 상대 피해' + (e.dmgAdvAny > 0 ? '+' : '−') + Math.abs(e.dmgAdvAny) + '%');
      if (e.dmgAdvShoot) tags.push('유리 상대 사격피해+' + e.dmgAdvShoot + '%');
      if (e.dmgAdvMelee) tags.push('유리 상대 격투피해+' + e.dmgAdvMelee + '%');
      if (e.catAdv) tags.push('유리 상성+' + e.catAdv + '%');
      if (e.armorRange || e.armorBeam || e.armorMelee) tags.push('내성+');
      if (e.hpUp) tags.push('HP+' + e.hpUp);
      /* 자기 불이익 — 켜면 이 쪽이 **맞을 때** 받는 피해가 는다(사이코뮤 시스템 폭주 +35%).
         고속 이동 중에만 붙는 것(토성 엔진 최대 출력)은 대결이 이동 상태를 몰라 셈에 안 넣고 결과 카드에 밝힌다. */
      if (e.dmgTaken) tags.push('받는 피해+' + e.dmgTaken + '%');
      if (e.dmgTakenBoost) tags.push('고속 이동 중 받는 피해+' + e.dmgTakenBoost + '%');
      if (!tags.length) continue;
      out.push({ name: sk.name, ko: sk.nameKo || sk.name, e, tags: tags.join(' · '),
        // 「機体HPが N%以下」 로 발동 — 추출기가 문턱을 hp 로 싣는다(以下 꼴만). 직접 발동(タッチパッド)이면 manual
        // 「HP 50%以下でカウンターが成立した場合」 처럼 HP 말고 다른 동작이 같이 필요하면(hpAnd) HP 로 켜지 않고 손으로 켠다
        hpGate: (sk.hp || e.hp) && !sk.hpAnd ? (srcHpGate(side, sk.name) || { op: 'le', pct: e.hp || sk.hp }) : null,
        manual: !!sk.manual, notPsy: !!sk.notPsy });
    }
    /* 상대 내성만 깎는 스킬(명경지수 · TYPE C.A-Ⅲ · 롱 레인지 어댑터) — 스탯 축이 없어 위에서 빠진다.
       빠지면 켤 단추가 없어 셈이 준비돼 있어도 **영영 안 걸렸다**(사용자 지적 2026-10-16 갓 건담).
       이미 칩이 있는 스킬(추격 격투 보조 프로그램)은 꼬리표만 붙인다. */
    for (const f of HOOK.foeArmorSkills(side) || []) {
      const had = out.find(s => s.name === f.name);
      if (had) { had.tags += ' · ' + f.tag; continue; }
      out.push({ name: f.name, ko: f.ko || f.name, e: {}, tags: f.tag });
    }
    return out;
  }
  /** 켠 버프 → calcStats 의 skill 인자 (앱의 skillStatBonus 와 같은 모양). */
  /* 켠 버프 스킬 → 스탯 가산분. 셈은 core.skillStatBonusOf 한 곳(앱 파츠 화면과 같은 자).
     예전엔 여기 따로 있어 상한 상승을 큰 것 하나만 썼다 — 앱은 더한다(2026-11-17 정리). */
  function skillStatBonus(side, bare) {
    return C.skillStatBonusOf(buffSkills(side).filter(s => side.buffs.has(s.name)).map(s => s.e), bare);
  }
  /** att 는 상성('advantage' 등) — 「有利カテゴリー…与ダメージ」 몫은 유리할 때만 더한다. */
  function skillDmgPcts(side, kind, att, w) {
    const out = [];
    for (const s of buffSkills(side)) {
      if (!side.buffs.has(s.name)) continue;
      if (s.notPsy && w && w.psycommu) continue;   // 「サイコミュ兵装以外」 (フルアタック) — 사이코뮤 무장에는 안 붙는다
      let p = (s.e.dmgAny || 0) + (kind === 'melee' ? (s.e.dmgMelee || 0) : (s.e.dmgShoot || 0));
      if (att === 'advantage') p += (s.e.dmgAdvAny || 0) + (kind === 'melee' ? (s.e.dmgAdvMelee || 0) : (s.e.dmgAdvShoot || 0));
      if (p) out.push(p);
    }
    return out;
  }
  /** 「有利カテゴリ補正 ＋N%」 — 유리할 때 상성 배율(130%)에 더한다(위키 7000: 「130%に＋10%され、140%」). 여럿이면 더한다. */
  function advCatBonus(side, att) {
    if (att !== 'advantage') return 0;
    let n = 0;
    for (const s of buffSkills(side)) if (side.buffs.has(s.name)) n += s.e.catAdv || 0;
    return n / 100;
  }

  /** ★ 피해 경감 스킬 — 설명문에서 「…受けるダメージを N% 軽減」을 읽는 간이판.
   *  본 적용 때는 앱의 staggerSkillsOf(조건 축·상시 판정 포함)로 바꾼다. */
  const lvFits = (txt, lv) => {
    const m = String(txt || '').match(/LV(\d+)\s*(～|~)?\s*(?:LV(\d+))?/);
    if (!m) return true;
    const from = +m[1], to = m[3] ? +m[3] : (m[2] ? 99 : from);
    return lv >= from && lv <= to;
  };
  /** 버프 스킬의 HP 문턱 — **그 기체 LV 의 원문 줄**에서 읽는다(core.hpGateOf).
   *  원문이 LV 마다 문턱을 바꾼다: 데스티니 최대 가동(S) LV1 50% · LV2～ 80%, 큐베레이 공진(H) LV1～2 30% · LV3～ 50%,
   *  유니콘 PF NT-D:공명 LV1 50% · LV2～ 80%(LV2 줄은 효과 값이 「?」 라 버프 표엔 줄째 없다). 버프 표의 한 값만 쓰면
   *  틀린 HP 에서 켰다(2026-11-24 버그 탐색). 못 읽으면 null — 부르는 쪽이 표 값으로 물러선다.
   *  LV 구간은 「LV1～2」 의 끝(2)까지 읽는다(위 lvFits 는 「LV1～2」 를 LV1 이상으로 읽는다). */
  function srcHpGate(side, name) {
    if (!side.ms) return null;
    // 판정은 core 한 곳(skillRowsHpGate) — 파츠 화면의 「현재 HP」 도 같은 것을 쓴다(2026-12-01)
    const rows = (G.msSkills[baseName(side.ms.MS名)] || []).flatMap(g => g.skills || []).filter(s => s.name === name);
    return C.skillRowsHpGate(rows, msLv(side.ms));
  }
  const CUT_RE = /(実弾|ビーム|格闘|射撃)?(?:属性)?(?:の)?(?:攻撃)?(?:から|による|で)?(?:受ける|被)ダメージ(?:を|が)?\s*(\d+)\s*[%％]\s*(?:軽減|減少|カット)/;
  function defSkillsDefault(side) {
    if (!side.ms) return [];
    const lv = msLv(side.ms);
    const groups = G.msSkills[baseName(side.ms.MS名)] || [];
    const best = new Map();
    for (const g of groups.slice(0, 1)) {
      for (const s of g.skills || []) {
        if (!lvFits(s.msLv, lv)) continue;
        const m = CUT_RE.exec(String(s.eff || ''));
        if (!m) continue;
        const scope = { '実弾': 'solid', 'ビーム': 'beam', '格闘': 'melee', '射撃': 'shoot' }[m[1]] || 'all';
        const always = /常時|常に/.test(s.eff);
        const prev = best.get(s.name);
        if (!prev || +m[2] > prev.pct) best.set(s.name, { name: s.name, pct: +m[2], scope, lv: s.lv, always });
      }
    }
    return [...best.values()].map(x => ({
      ...x, ko: SKT[x.name] || x.name,
      tag: '피해 −' + x.pct + '%' + (x.scope === 'all' ? '' : ' (' + ({ solid: '실탄', beam: '빔', melee: '격투', shoot: '사격' }[x.scope]) + ')')
    }));
  }

  /* ---------- 스탯 ---------- */
  function statsOf(side) {
    if (!side.ms) return null;
    /* 확장 스킬은 사격·격투 보정과 내성·상한을 올린다 — 「없음」으로 못 박아 두면
       실제로 끼고 싸우는 구성과 다른 수가 나온다. 쪽마다 고른 것을 그대로 넘긴다. */
    /* 모드도 넘긴다 — 유니콘 NT-D 는 사격 46 → 13 · 격투 22 → 65, 더블오 라이저 트랜잠은 사격 46 → 61 ·
       격투 30 → 60 이다. 예전엔 form 자리에 null 을 넘겨 늘 통상 수치로 셌다(사용자 지적 2026-10-15). */
    const run = skill => C.calcStats(side.ms, side.parts, side.stage, side.exp, G.parts, G.fullst,
      side.expLv, side.form === 'transform' ? 'transform' : 'normal', skill, null, lateOn()).total;
    const bare = run(null);
    const sk = skillStatBonus(side, bare);
    return sk ? run(sk) : bare;
  }
  const slotsOf = side => C.calcSlots(side.ms, side.parts, side.stage, G.fullst);

  /* ---------- 무장 ---------- */
  const noteOf = w => String((w.info && w.info['備考']) || '');
  const isTwoStage = w => /集束時間[：:][^/]*[（(]\s*[\d.]+\s*秒\s*[x×ｘ]\s*2/.test(noteOf(w));
  function weaponAttr(w) {
    if (w.type === 'melee' || w.attr === 'melee') return 'melee';
    if (w.attr === 'beam' || w.attr === 'solid') return w.attr;
    return D.isBeamWeapon(w) ? 'beam' : 'solid';
  }
  function weaponsOf(side) {
    if (!side.ms) return [];
    const page = WP[pageId(side.ms)];
    if (!page) return [];
    const lv = msLv(side.ms), out = [], missing = [];
    out.missing = missing;   // 이 LV 위력이 위키에 없어 뺀 무장 — weaponBlock 이 밝힌다
    (page.weapons || []).forEach((w, i) => {
      if (w.type === 'shield') return;
      /* ＜変身時＞使用可 · ＜通常時＞使用可 — 고른 모드에서 못 쓰는 무장은 뺀다(표기 없는 무장은 어느 모드나) */
      const wm = HOOK.weaponMode(w);
      if (wm && !(side.form === 'transform' ? wm.alt : wm.normal)) return;
      const lvs = Object.keys(w.levels || {}).map(Number).sort((a, b) => a - b);
      const fit = lvs.filter(l => l <= lv);
      const k = String(fit.length ? fit[fit.length - 1] : lvs[0]);
      const d = w.levels[k];
      const power = Number(d && d.power) || 0, charged = Number(d && d.powerCharged) || 0;
      if (!power && !charged) {
        /* 이 LV 의 위력 칸이 위키에 비어 있는데 아래 LV 엔 있다 — 조용히 빼면 「무장이 왜 없지」 가 된다
           (ウイングガンダムゼロ LV2 의 ZERO システム 무장 2개 등 9칸, 2026-10-28 점검). 다른 LV 값을 빌려 쓰지는 않는다
           — 그 LV 의 값이 아니다. 뺀 것을 모아 무장 칸 밑에 밝힌다. */
        const low = lvs.filter(l => l < +k).reverse().map(l => w.levels[l]).find(x => x && (x.power || x.powerCharged));
        if (low) missing.push({ w, lv: +k });
        return;
      }
      const note = noteOf(w), attr = weaponAttr(w), melee = attr === 'melee';
      const two = !melee && isTwoStage(w);
      out.push({
        key: i + ':' + w.name, w, lv: k, attr, melee, power, charged, note, two,
        modes: melee ? [] : [
          { k: 'nc', t: '일반 사격', ok: power > 0, why: '집속 필수 무장 — 일반 사격 위력이 없습니다' },
          { k: 'ch', t: '집속 사격', ok: !two && charged > 0 && charged !== power,
            why: two ? '2단 집속 무장 — 1단계 위력은 위키에 없습니다' : '집속할 수 없는 무장입니다' },
          { k: 'ch2', t: '2단 집속', ok: two && charged > 0, why: '2단 집속 무장이 아닙니다' }
        ],
        canProne: !melee && !/伏せ(?:撃ち|射撃)不可/.test(note),
        canScope: !melee && !/スコープ使用不可/.test(note),
        variants: melee && w.melee && w.melee.variants && w.melee.variants.length ? w.melee.variants : null
      });
    });
    return out;
  }
  const pickedWeapon = side => weaponsOf(side).find(x => x.key === side.wKey) || null;

  /** ★ 방아쇠 한 번에 맞는 히트 수 — 동시발사·연속발사·조사 히트의 간이판.
   *  본 적용 때는 앱의 fireMult(무장 표의 「전탄」과 같은 자)로 바꾼다. */
  function hitsPerTriggerDefault(wp, charged) {
    const note = wp.note;
    const segs = note.split(/\s*\/\s*/).filter(s => charged ? !/非集束時/.test(s) : !/(?:^|[^非])集束時/.test(s));
    let shots = 1, volleys = 1, beam = 1;
    for (const s of segs) {
      let m;
      if ((m = s.match(/(\d+)\s*発同時発射/))) shots = Math.max(shots, +m[1]);
      if (/二発同時発射/.test(s)) shots = Math.max(shots, 2);
      if ((m = s.match(/[x×]\s*(\d+)\s*回攻撃/))) volleys = Math.max(volleys, +m[1]);
      if ((m = s.match(/(\d+)\s*発連続発射/))) volleys = Math.max(volleys, +m[1]);
      if (/二発連続発射/.test(s)) volleys = Math.max(volleys, 2);
      if ((m = s.match(/最大\s*(\d+)\s*(?:ヒット|HIT)/i))) beam = Math.max(beam, +m[1]);
    }
    return shots * volleys * beam;
  }

  /* ---------- ★ 교체 지점 ---------- */
  const HOOK = {
    hitsPerTrigger: (wp, charged) => hitsPerTriggerDefault(wp, charged),
    /* ★ 동시 사격 묶음 안의 히트 수 · 사거리 — 무장 표 「동시 사격 도합」 과 같은 자(앱 volleyHitsOf).
       간이판은 **모른다고 답한다** — 그러면 묶음을 세지 않고 예전처럼 고른 무장 하나만 센다. */
    volleyHits: () => null,
    weaponRange: () => '',
    defSkills: side => defSkillsDefault(side),
    extraCuts: () => [],
    fixedDamage: () => 0,
    seed: (left, setMs, force) => seedDefault(left, setMs, force),
    /* ★ 아래 넷은 **앱 안쪽 판정**이라 간이판을 두지 않는다. 지어내면 두 번째 자가 된다 —
       안 걸렸으면 그 칸이 안 나올 뿐이고, 나온 수는 늘 앱의 수다. */
    durability: () => null,
    shield: () => null,
    barrier: () => null,
    barriers: () => [],
    onShield: () => {},
    shieldHit: () => null,
    bandWhy: () => '',
    bandUnknown: () => null,
    foeArmorCut: () => null,
    react: () => null,
    stagger: () => null,
    goalRow: () => null,
    /* ★ 공중 격투 제어 — 판정이 원문(ms_skills)에 있어 바깥에서 읽을 수 없다.
       간이판은 **없다고 답한다**. 지어내 답하면 앱과 다른 수가 나온다. */
    airMelee: () => null,
    /* ★ 모드 — 간이판은 **모른다고 답한다**(단추가 안 나온다). 앱이 altModeOf · weaponModeOf 를 넘긴다 */
    altMode: () => null,
    weaponMode: () => null,
    /* ★ 무장 원문의 「スキル発動中」 · 상대 내성만 깎는 스킬 — 판정이 원문(ms_skills)에 있다.
       간이판은 **꺼져 있다 · 없다**고 답한다(지어내 켜면 앱과 다른 수가 나온다). */
    weaponSkillOn: () => false,
    skillBufferIgnore: () => null,
    wikiPending: () => null,
    foeArmorSkills: () => [],
    /* 「4분 경과」 — 한 판의 시간이라 **양쪽 공통**이다. 앱의 체크를 따른다(교육형 컴퓨터의 4분 뒤 값 ·
       의문의 전자 회로의 전환). 간이판은 초반으로 답한다. */
    lateMode: () => false
  };

  /* ---------- 한 방향의 계산 (공격 측 A → 대상 B) ---------- */
  /* ---------- HP 조건 스킬 — 「HP 가 근원, 스킬은 HP 를 따른다」 (2026-11-18) ----------
     쪽마다 현재 HP(%) 를 하나 둔다(기본 100). HP 조건 스킬은 손으로 켜고 끄지 않고 그 HP 를 보고 저절로 켜진다
     — 「HP 100% 인데 50% 이하 스킬이 켜진」 있을 수 없는 상태가 안 생긴다. 칩을 누르면 HP 를 그 문턱으로 옮긴다.
       · 때리는 쪽: 자기 HP 에서 켜진 공격 버프로 한 번 센다(반격으로 같이 깎이는 시간 흐름은 안 센다).
       · 맞는 쪽: 자기 HP 에서 0 까지 내려가며 그때 켜진 스킬로 방아쇠마다 깎는다(core.hpPhaseSteps).
     셈 자체는 손대지 않는다 — 「그 HP 에서 켜진 스킬만 든 쪽」(sideAt)을 만들어 예전 attackCore 에 넘긴다.
     그래서 계산식 · 배리어 · 경직 표시가 모두 같은 셈을 그대로 쓴다. */
  const hpOf = side => (side.hp == null ? 100 : side.hp);
  /** 그 HP(%) 에서 켜진 버프 스킬 이름들. 자동 HP 스킬은 HP 로만, 직접 발동 + HP 조건은 「켰고 조건 안」 일 때. */
  function buffsAt(side, pct) {
    const on = new Set();
    for (const s of buffSkills(side)) {
      if (s.hpGate && !s.manual) { if (C.hpGateOn(s.hpGate, pct)) on.add(s.name); }
      else if (side.buffs.has(s.name) && (!s.hpGate || C.hpGateOn(s.hpGate, pct))) on.add(s.name);
    }
    return on;
  }
  /** 그 HP(%) 에서 켜진 방어 스킬 이름들. % 문턱이 있는 HP 조건 스킬은 HP 로만, 나머지는 손으로 켠 것. */
  // 한 방 크기 조건이 같이 붙은 것(hitCond — 나노라미네이트 등)은 HP 만으로 켜지 않는다 → 손으로 켠다
  const pctGate = s => C.hpAutoGate(s.hpGate);   // 파츠 화면과 같은 판정(core 한 곳)
  function defsAt(side, pct) {
    const on = new Set();
    for (const s of HOOK.defSkills(side)) {
      const g = pctGate(s);
      if (g) { if (C.hpGateOn(g, pct)) on.add(s.name); }
      else if (side.defs.has(s.name)) on.add(s.name);
    }
    return on;
  }
  const sideAt = (side, pct) => ({ ...side, buffs: buffsAt(side, pct), defs: defsAt(side, pct), hpNow: pct });
  /** 이 쪽의 HP 문턱을 가진 스킬들 — [{ko, gate, kind:'buff'|'def'}]. 구간 이름 · 게이지 눈금 · HP 단추에 쓴다. */
  function gatedSkills(side) {
    const out = [];
    for (const s of buffSkills(side)) if (s.hpGate && (!s.manual || side.buffs.has(s.name)))
      out.push({ name: s.name, ko: s.ko, gate: s.hpGate, kind: 'buff' });
    const seen = new Set();
    for (const s of HOOK.defSkills(side)) {
      const g = pctGate(s);
      if (!g || seen.has(s.ko)) continue;
      seen.add(s.ko);
      out.push({ name: s.name, ko: s.ko, gate: g, kind: 'def' });
    }
    return out;
  }

  function attack(A, B) {
    const b0 = hpOf(B);
    const Av = sideAt(A, hpOf(A));
    const r = attackCore(Av, sideAt(B, b0));
    if (!r) return r;
    r.hpA = hpOf(A); r.hpStart = b0;
    /* 동시 사격 묶음 — 고른 무장 하나의 셈(r.*)은 그대로 두고 묶음 전체를 r.volley 에 따로 싣는다 */
    const vg = volleyGroupOf(A, r.wp);
    if (vg) r.volley = volleyOn(A) ? volleyRun(Av, B, b0, vg) : { off: true, group: vg };
    const gated = gatedSkills(B);
    if (b0 >= 100 && !gated.length) return r;          // HP 조건도 없고 만피 — 예전 셈 그대로
    /* 맞는 쪽 HP 를 따라간다 — 구간(켜진 HP 스킬 조합)마다 attackCore 를 한 번만 돌려 둔다 */
    const keyAt = f => gated.filter(g => C.hpGateOn(g.gate, f * 100)).map(g => g.ko).join(' · ');
    const cache = new Map();
    const at = f => {
      const k = keyAt(f);
      if (!cache.has(k)) cache.set(k, attackCore(Av, sideAt(B, f * 100)));
      return cache.get(k);
    };
    // 남은 비율 f 에서 방아쇠 한 번이 깎는 비율 — 무장의 대상 HP 구간 피해(레일건 등)도 그 구간의 dmgAt 이 센다
    const dmgFracAt = f => {
      const x = at(f);
      if (!x || !(x.eff > 0)) return 0;
      const d = x.step && x.step.dmgAt ? x.step.dmgAt(f * x.eff) : x.per;
      return d / x.eff;
    };
    const st = C.hpPhaseSteps({ startFrac: b0 / 100, dmgFracAt, keyAt });
    r.shots = st.n;
    r.trail = st.trail;
    r.gateMarks = [...new Set(gated.map(g => g.gate.pct))].filter(p => p > 0 && p < 100);
    r.phases = st.segs.map(s => ({ fromPct: Math.round(s.fromFrac * 1000) / 10, n: s.n, on: s.key }));
    /* 배리어 — 배리어를 깬 뒤 본체 발수도 시작 HP 에서(넘친 히트가 있으면 그만큼 깎인 데서) 센다 */
    const bar = r.barrier;
    if (bar && bar.blocked && bar.triggers != null && !bar.banded) {
      const left = (bar.leftover || 0) * (r.hit / r.eff);
      const s2 = C.hpPhaseSteps({ startFrac: b0 / 100 - left, dmgFracAt, keyAt });
      bar.body = s2.n; bar.total = s2.n == null ? null : bar.triggers + s2.n;
    } else if (bar && !bar.blocked) { bar.body = st.n; bar.total = st.n; }
    return r;
  }

  function attackCore(A, B) {
    const wp = pickedWeapon(A);
    if (!wp || !B.ms) return null;
    const sA = statsOf(A), sB = statsOf(B);
    const kind = wp.melee ? 'melee' : 'shoot';
    const mode = wp.melee ? 'nc' : (wp.modes.find(m => m.k === A.mode && m.ok) || wp.modes.find(m => m.ok) || { k: 'nc' }).k;
    const charged = mode !== 'nc';
    let power = charged ? wp.charged : wp.power;
    /* 공중 격투 제어 — 그 스킬로 하는 공중 격투만 위력이 오른다. 방향도 그 공격으로 고정한다
       (땅에서의 N격·횡격에 얹으면 거짓이 된다). 수치를 낼 수 있는 때만 앱이 답을 준다. */
    const air = (A.air && wp.melee) ? HOOK.airMelee(A, wp) : null;
    if (air) power = air.power(power);
    /* 직접 입력한 보정이 있으면 그것을 쓴다 — 없으면 구성에서 나온 값. */
    const autoCorr = kind === 'melee' ? (sA.meleeCorrection || 0) : (sA.shoot || 0);
    const manual = A.corr ? A.corr[kind === 'melee' ? 'melee' : 'shoot'] : null;
    const corr = manual == null ? autoCorr : manual;
    const att = matchup(A.ms.属性, B.ms.属性);

    // 자세·스코프 — 사격 판정에만, (1 + ETCa) 로 곱해진다 (앱의 postureEtcA 와 같은 규칙)
    let etcA = 0; const etcTxt = [];
    if (kind === 'shoot') {
      const posture = (A.posture === 'prone' && !wp.canProne) ? 'stand' : A.posture;
      if (posture === 'crouch') { etcA += D.ETC_ATTACK.crouch; etcTxt.push('앉아서 +' + D.ETC_ATTACK.crouch * 100 + '%'); }
      if (posture === 'prone') { etcA += D.ETC_ATTACK.prone; etcTxt.push('엎드려 +' + D.ETC_ATTACK.prone * 100 + '%'); }
      if (A.scope && wp.canScope) { etcA += D.ETC_ATTACK.scope; etcTxt.push('스코프 +' + D.ETC_ATTACK.scope * 100 + '%'); }
    }
    // 격투 변형·방향 배율
    let ccd = [1], dirTxt = '', dirRaw = '';
    if (wp.variants) {
      const v = wp.variants[Math.min(A.variant, wp.variants.length - 1)];
      // 공중 격투는 원문이 가리키는 방향 하나로 고정된다 — 고른 방향을 쓰지 않는다
      const d = air ? (v.direction || []).find(z => z.label === air.dir)
        : v.direction[Math.min(A.dir, v.direction.length - 1)];
      if (d) {
        ccd = d.hits;
        dirRaw = d.label;
        dirTxt = (wp.variants.length > 1 ? v.label + ' ' : '')
          + (air ? '공중 ' : '') + dirLabel(d.label) + ' ' + d.raw;
      }
    }
    // 상성 배율 — 기본(유리 +0.3) 에 「有利カテゴリ補正」 스킬 몫과 카테고리 특공 프로그램(파츠) 몫을 더한다.
    // 계산식 표시(pr)도 같은 값을 쓴다. 파츠 몫은 2026-11-17 까지 빠져 있었다(죽은 attrBonusOf 에만 있었다).
    // 0.3 + 0.15 = 0.44999… 라 그대로 곱하면 내림에서 1 이 빠진다 — 소수 셋째 자리로 맞춘다
    const catPart = att === 'advantage' && D.partCatAdvOf ? D.partCatAdvOf(C.partsAt(A.parts, lateOn())) : 0;
    const attrBonus = Math.round(((D.ATTR_BONUS[att] ?? 0) + advCatBonus(A, att) + catPart) * 1000) / 1000;
    const raw = kind === 'melee'
      ? D.meleeDamage(power, corr, { attr: att, attrBonus, ccd })
      : D.shootingDamage(power, corr, { attr: att, attrBonus, etcA });
    const late = lateOn();
    const wm = D.weaponModsOf(C.partsAt(A.parts, late), msLv(A.ms), A.ms.属性);
    const partPct = D.damagePctFor(wm, wp.w, kind) || 0;
    const skPcts = skillDmgPcts(A, kind, att, wp.w);
    const boosted = D.applyDamagePct(raw, [partPct, ...skPcts]);
    /* 「攻撃対象の(特殊)緩衝材系スキル無視」 — 맞는 쪽의 완충재 스킬 경감을 **안 받는다**.
       예전엔 이 줄이 없어 무장 34종에서 피해를 작게(발수를 많게) 셌다. 조건은 원문 그대로:
       집속했을 때만 · 하격일 때만 · 「스킬 발동 중」(어느 스킬인지 원문에 없어 **셈에 안 넣고 밝힌다**). */
    const bi = (D.bufferIgnoreOf ? D.bufferIgnoreOf(wp.note) : null) || HOOK.skillBufferIgnore(A, kind);
    const skillOn = !!HOOK.weaponSkillOn(A);    // 무장 원문의 「スキル発動中」 — 무장 성능 변화 스킬이 켜졌는가
    const biOn = !!bi && (bi.when === 'always' || (bi.when === 'charged' && charged)
      || (bi.when === 'down' && dirRaw === '下格') || (bi.when === 'skill' && skillOn));
    const isBuffer = nm => bi && (bi.special ? /特殊緩衝材/ : /緩衝材/).test(String(nm || ''));
    // 대상의 피해 경감 — 파츠 + 켠 방어 스킬 (이름을 지닌 채 — 계산식에 하나씩 적는다)
    const allCuts = [
      ...C.partDamageCuts(C.partsAt(B.parts, late), msLv(B.ms)).map(c => ({ ...c, label: '파츠 경감' })),
      ...HOOK.defSkills(B).filter(s => s.always || B.defs.has(s.name))
        .map(s => ({ scope: s.scope, pct: s.pct, foeCat: s.foeCat, label: s.ko || s.name, ignored: biOn && isBuffer(s.name) })),
      ...(HOOK.extraCuts(A, B, wp) || []).map(c => ({ ...c, label: c.label || '조건부 경감' })),
      /* 맞는 쪽이 켠 버프 스킬의 불이익 — 「被ダメージ＋35%」 는 경감의 반대라 음수 경감으로 넣는다(×1.35).
         예전엔 좋은 쪽(보정 +35)만 걸려 그 스킬을 켜면 실제보다 단단하게 나왔다(2026-11-17). */
      ...buffSkills(B).filter(s => B.buffs.has(s.name) && s.e.dmgTaken)
        .map(s => ({ scope: 'all', pct: -s.e.dmgTaken, label: (s.ko || s.name) + ' 받는 피해 +' + s.e.dmgTaken + '%' }))];
    const cuts = allCuts.filter(c => !c.ignored);
    // 때린 쪽 병과 — 「強襲カテゴリからの被ダメージ」 처럼 병과가 붙은 경감은 그 병과일 때만 걸린다
    const foeCat = A.ms && A.ms['属性'];
    const factor = C.staggerDmgFactor(cuts, wp.attr, foeCat);
    /* 계산식 표시용 중간값 — 셈을 다시 하지 않고 **위에서 쓴 값**을 그대로 넘긴다 */
    const atk = D.attackPower(corr);
    const tAtt = D.floorTo(atk * (1 + etcA), 2);
    const pr = attrBonus;
    const cutHits = c => C.cutApplies(c, wp.attr, foeCat);   // 계산식에 적는 목록도 셈과 같은 자로 거른다
    const hitPre = Math.floor(boosted * factor);          // 한 방 경감(충격 분산 장갑) 전 — 실드는 이 값으로 맞는다
    const n = HOOK.hitsPerTrigger(wp, charged, skillOn) || 1;
    const fixed = HOOK.fixedDamage(A, wp) || 0;           // 보정을 안 받는 고정 피해 — 경감도 안 건다
    /* 상대 내성을 깎는 몫 — **무장과 스킬 둘 다**. 「対象の耐ビーム補正を30%減でダメージ計算」
       은 보정값의 70% 상태라는 뜻이라, 빼지 않고 곱한다. 여럿이면 남는 비율을 곱한다.
       판정은 앱이 한다(간이판은 무장 것만 읽어 스킬 몫이 빠진다). */
    const fa = HOOK.foeArmorCut(A, wp, charged);
    const fc = fa ? null : FOE_ARMOR_RE.exec(wp.note);
    const foeCut = fa ? fa.cut : (fc ? Number(fc[2]) : 0);
    const keep = fa ? fa.keep : (1 - foeCut / 100);
    const tB = foeCut ? { ...sB, [ARMOR[wp.attr]]: (sB[ARMOR[wp.attr]] || 0) * keep } : sB;
    const eff = C.durabilityOf(tB, ARMOR[wp.attr]);           // 실효 HP = HP ÷ (1 − 내성)
    /* 한 방 크기로 갈리는 경감(衝撃分散装甲) — 히트마다 「HP 로 들어가는 한 방 ÷ 최대 HP」 로 판정한다.
       실효 HP 와 같은 자라 hit ÷ eff 로 잰다. 동시 발사는 발마다(원문 「各ダメージに対して判定」). 판정은 core 한 곳. */
    const hcs = C.partHitCuts(C.partsAt(B.parts, late)).filter(c => c.scope === wp.attr);
    const perHit = hcs.length ? (x => C.applyHitCuts(x, eff, hcs, wp.attr).hit) : null;
    const hc = hcs.length ? C.applyHitCuts(hitPre, eff, hcs, wp.attr) : null;
    const hit = hc ? hc.hit : hitPre;
    const per = hit * n + fixed;
    const hp = Math.round(sB.hp || 0);
    const toHp = v => Math.round(v * (eff > 0 ? hp / eff : 1));
    const perHp = toHp(per);
    /* 대상 HP 에 따라 커지는 추가 피해(레일건［최대출력］ 등) — 구간을 따라가며 센다.
       셈은 damage.js 에 한 벌만 둔다(피탄 시뮬과 같은 함수). */
    const hpB = D.hpBonusOf(wp.note || '');
    const bands = (hpB && !hpB.unknown) ? hpB.bands : null;
    const bandWhy = (hpB && hpB.unknown) ? hpB.why : null;
    const step = D.hpBandSteps({ eff, oneHit: hitPre, mult: n, fixed, bands, perHit });
    const shots = bands ? step.n : (per > 0 ? Math.ceil(eff / per) : null);

    /* 실드로 막음 — 같은 무장이라도 실드 보정이 5배까지 갈린다. 판정은 앱이 한다. */
    let shield = null;
    if (B.shieldOn) {
      const sh = HOOK.shield(B);
      if (sh) {
        const r = HOOK.shieldHit(wp, hitPre, charged, A.parts, A);   // 실드가 받는 것은 기체 HP 피해가 아니다 — 한 방 경감 전 값
        shield = r && r.hit != null
          ? { ...sh, hits: Math.ceil(sh.hp / (r.hit * n)), per: r.hit * n, note: '' }
          : { ...sh, hits: null, per: 0, note: (r && r.why) || '표기 없음' };
      }
    }

    /* 🌀 방어 판넬 배리어 — 배리어를 먼저 깨야 본체에 든다. 넘친 몫은 버려지니 「배리어 발수 + 본체 발수」.
       배리어는 본체와 같은 내성·상성으로 맞고(위키 「本体の装甲補正の影響」), 맞는 쪽 경감 스킬·파츠는
       원문에 없어 걸지 않는다 — boosted(경감 전)에 배리어 −N% 만 곱한다. 셈은 core.barrierShots 한 곳. */
    let barrier = null;
    if (B.barrierOn) {
      const b = HOOK.barrier(B);
      if (b && !b.unknown) {
        const blocked = C.barrierBlocks(b, { melee: !!wp.melee, attr: wp.attr });
        const bh = Math.floor(boosted * (1 - (b.cut || 0) / 100));
        /* 한 공격으로 묶이는 히트 수 — 동시 발사만 묶는다. 「6発同時発射 x 3回攻撃」 은 6발 묶음 셋이라
           배리어가 두 번째 묶음에서 깨지면 세 번째 묶음은 본체로 간다(예전엔 18히트를 통째로 막았다). */
        const note = wp.note || '';
        const volley = /同時発射/.test(note);
        let unit = 1;
        if (volley) {
          const rep = note.match(/[x×ｘ]\s*(\d+)\s*回攻撃|(\d+)\s*発連続発射/);
          const k = rep ? Number(rep[1] || rep[2]) : 1;
          unit = (k > 1 && n % k === 0) ? n / k : n;
        }
        const res = C.barrierShots(b, { blocked, bh, scale: hp > 0 ? eff / hp : 1, n, hit, per, eff, unit });
        barrier = { ...b, ...res, bh, volley, unit, n, banded: !!bands };
        if (bands && res.blocked) barrier.total = null;   // HP 구간 무장 — 본체 쪽 발수를 다시 셀 자가 없다
      }
    }

    /* 경직까지 몇 발 — 누적치 임계 ÷ 히트당 누적치. 감소 스킬 적용은 앱이 한다. */
    const stg = HOOK.stagger(B, wp, A);

    return { wp, mode, charged, power, corr, att, etcA, etcTxt, dirTxt, partPct, skPcts, factor, cuts,
      hit, hitPre, hc, perHit, n, fixed, per, perHp, eff, hp, shots, air, shield, barrier, stg, bands, bandWhy, step, toHp, fa,
      manual, autoCorr,
      foeCut, armor: tB[ARMOR[wp.attr]] || 0, catPart,
      takenBoost: buffSkills(B).filter(s => B.buffs.has(s.name) && s.e.dmgTakenBoost)
        .map(s => ({ ko: s.ko || s.name, pct: s.e.dmgTakenBoost })),
      // 계산식(formulaBox)이 쓰는 중간값 — 같은 셈에서 나온 것
      raw, boosted, atk, tAtt, pr, ccd, kind, armor0: sB[ARMOR[wp.attr]] || 0,
      cutList: allCuts.filter(cutHits), bi, biOn, skillOn };
  }

  /* ---------- 동시 사격 묶음 (2026-12-08) ----------
     방아쇠 하나에 함께 나가는 무장(core.linkedFireGroups — 무장 표 「동시 사격 도합」 과 같은 묶음)을 **히트 단위**로 센다.
     묶음의 탄은 동시든 연속이든 하나하나가 자기 히트다 — 무장마다 attackCore 를 그대로 돌려
     자기 속성 내성 · 경감 · 상대 내성 감소 · 완충재 무시 · 한 방 크기 경감을 받은 **한 히트 값**을 얻고,
     그 무장이 묶음 안에서 내는 히트 수(앱 volleyHitsOf)만큼 더한다. 속성마다 실효 HP 가 달라 **HP 로 바꿔** 합친다.
     위력을 먼저 더해 한 번에 셈하지 않는다(사용자 지시 2026-12-08). */
  const volleyOn = side => side.volley !== false;
  /** 고른 무장이 든 묶음 — { lead, members:[weaponsOf 항목], missing:[원문 무장] } · 없으면 null */
  function volleyGroupOf(side, wp) {
    if (!wp || wp.melee || !side.ms || !C.linkedFireGroups) return null;
    const page = WP[pageId(side.ms)];
    if (!page) return null;
    const g = C.linkedFireGroups(page.weapons || []).find(x => x.lead === wp.w || x.members.includes(wp.w));
    if (!g) return null;
    if (HOOK.volleyHits(g.lead, false, false) == null) return null;   // 앱이 모른다 — 묶음을 세지 않는다
    const ws = weaponsOf(side);
    const all = [g.lead, ...g.members];
    const got = all.map(w => ws.find(x => x.w === w) || null);
    const members = got.filter(Boolean);
    if (members.length < 2) return null;
    return { lead: g.lead, members, missing: all.filter((w, i) => !got[i]) };
  }
  /** 한 HP 상태에서의 묶음 셈 — 무장마다 attackCore 한 번씩 */
  function volleyCore(A, B, grp) {
    const rows = [];
    for (const m of grp.members) {
      // 고른 무장은 고른 사격 방식으로, 나머지는 무장 표와 같이 — 일반 사격이 되면 일반, 집속 필수면 집속
      const mode = m.key === A.wKey ? A.mode
        : (m.modes.find(x => x.k === 'nc' && x.ok) || m.modes.find(x => x.ok) || { k: 'nc' }).k;
      const r = attackCore({ ...A, wKey: m.key, mode }, B);
      if (!r) continue;
      const nv = HOOK.volleyHits(m.w, r.charged, r.skillOn);
      const n = nv > 0 ? nv : r.n;
      const per = r.hit * n + r.fixed;                 // 이 무장의 실효 HP 자 — 한 히트 × 히트 수 + 고정 피해
      rows.push({ wp: m, r, n, per, perHp: r.toHp(per), hitHp: r.toHp(r.hit), fixedHp: r.fixed ? r.toHp(r.fixed) : 0,
        frac: r.eff > 0 ? per / r.eff : 0 });
    }
    if (!rows.length) return null;
    const hp = rows[0].r.hp;
    const eff0 = rows[0].r.eff;
    const sameEff = rows.every(x => Math.abs(x.r.eff - eff0) < 0.5);
    const v = { rows, hp, sameEff, eff: sameEff ? eff0 : null,
      perHp: rows.reduce((s, x) => s + x.perHp, 0),
      hitsPerTrig: rows.reduce((s, x) => s + x.n, 0),
      // 남은 비율 f 에서 한 번 쏠 때 깎는 비율 — 구간 피해 무장은 그 구간 값
      fracAt: f => rows.reduce((s, x) => s + (x.r.bands && x.r.step.dmgAt
        ? x.r.step.dmgAt(f * x.r.eff) / x.r.eff : x.frac), 0) };

    /* 경직 — 묶음의 히트가 각자 자기 누적치를 쌓는다. 몇 번 쏘면 경직인지는 히트 순서와 상관없다. */
    if (rows.every(x => x.r.stg && x.r.stg.threshold != null)) {
      const thr = rows[0].r.stg.threshold;
      const S = Math.round(rows.reduce((s, x) => s + (x.r.stg.perHit || 0) * x.n, 0) * 100) / 100;
      const k = S > 0 ? Math.ceil(thr / S) : null;
      v.stg = { trig: k, sum: S, threshold: thr,
        value: k != null ? '묶음 ' + k + '번' : '경직 안 됨',
        note: '임계 ' + thr + '% ÷ 묶음 한 번 ' + S + '% (' + rows.map(x => wName(x) + ' ' + (x.r.stg.perHit || 0) + '%' + (x.n > 1 ? '×' + x.n : '')).join(' + ') + ')'
          + (k === 1 ? ' — 첫 묶음 안에서 경직' : '') };
    }

    /* 실드 — 히트마다 그 무장의 실드 배율로 깎는다. 「실드 무시」 무장은 실드를 지나간다. */
    const shRow = rows.find(x => x.r.shield);
    if (shRow) {
      const sh = shRow.r.shield;
      const pass = rows.filter(x => x.r.shield && x.r.shield.hits == null && x.r.shield.note === '실드 무시');
      const bad = rows.filter(x => x.r.shield && x.r.shield.hits == null && x.r.shield.note !== '실드 무시');
      const per = rows.filter(x => x.r.shield && x.r.shield.hits != null)
        .reduce((s, x) => s + x.r.shield.per / x.r.n * x.n, 0);
      v.shield = { name: sh.name, hp: sh.hp, bonus: sh.bonus, per: Math.round(per),
        hits: bad.length || !(per > 0) ? null : Math.ceil(sh.hp / per),
        pass: pass.map(wName), bad: bad.map(x => wName(x) + ' ' + x.r.shield.note) };
    }

    /* 배리어 — 깨질 때까지 몇 번 쏘는지는 순서와 상관없다(HP 형은 히트 피해 합, 문턱형은 문턱을 넘는 히트 수).
       깨지는 방아쇠에서 남은 히트가 본체로 가는 몫만 탄 순서(원문에 없음)에 달려 — 합계를 범위로 적는다. */
    const bRow = rows.find(x => x.r.barrier);
    if (bRow) {
      const b = bRow.r.barrier;
      const base = { name: b.name, front: b.front, dur: b.dur, shrink: b.shrink, cut: b.cut, cutFrom: b.cutFrom,
        kind: b.kind, hp: b.hp, thr: b.thr, ammo: b.ammo, blocks: b.blocks };
      const blk = rows.filter(x => x.r.barrier && x.r.barrier.blocked);
      if (!blk.length) v.barrier = { ...base, blocked: false };
      else if (blk.length < rows.length) v.barrier = { ...base, blocked: true, mixed: true,
        through: rows.filter(x => !blk.includes(x)).map(wName) };
      else if (b.hpUnknown) v.barrier = { ...base, blocked: true, hpUnknown: true };
      else {
        const hitHp = x => x.r.barrier.bh * (x.r.eff > 0 ? x.r.hp / x.r.eff : 1);   // core.barrierShots 의 bhHp 와 같은 자
        if (b.kind === 'thr') {
          const M = blk.reduce((s, x) => s + (Math.round(hitHp(x)) >= b.thr ? x.n : 0), 0);
          v.barrier = { ...base, blocked: true, inf: !M, triggers: M ? Math.ceil((b.ammo || 1) / M) : null, perTrig: M };
        } else {
          const S = blk.reduce((s, x) => s + hitHp(x) * x.n, 0);
          v.barrier = { ...base, blocked: true, triggers: S > 0 ? Math.ceil(b.hp / S) : null, perTrig: Math.round(S) };
        }
      }
    }
    return v;
  }
  const wName = x => T.weaponName(x.wp.w.name);
  /** 묶음 전체 — 맞는 쪽 HP 를 따라가며(HP 조건 스킬) 격파까지 센다. attack() 의 한 무장 셈과 같은 길. */
  function volleyRun(Av, B, b0, grp) {
    const gated = gatedSkills(B);
    const keyAt = f => gated.filter(g => C.hpGateOn(g.gate, f * 100)).map(g => g.ko).join(' · ');
    const cache = new Map();
    const at = f => {
      const k = keyAt(f);
      if (!cache.has(k)) cache.set(k, volleyCore(Av, sideAt(B, f * 100), grp));
      return cache.get(k);
    };
    const v = at(b0 / 100);
    if (!v) return null;
    const st = C.hpPhaseSteps({ startFrac: b0 / 100, dmgFracAt: f => { const x = at(f); return x ? x.fracAt(f) : 0; }, keyAt });
    v.group = grp;
    v.shots = st.n;
    v.trail = st.trail;
    v.gateMarks = [...new Set(gated.map(g => g.gate.pct))].filter(p => p > 0 && p < 100);
    v.phases = st.segs.map(s => ({ fromPct: Math.round(s.fromFrac * 1000) / 10, n: s.n, on: s.key }));
    const bar = v.barrier;
    if (bar && bar.blocked && bar.triggers != null && !bar.inf && !bar.mixed) {
      bar.body = st.n;
      bar.total = st.n == null ? null : bar.triggers + st.n;
      // 깨지는 방아쇠의 남은 히트가 본체로 가면 본체 쪽이 많아야 한 번 준다(남은 몫 < 한 번 쏜 몫)
      bar.totalLo = bar.total != null && v.hitsPerTrig > 1 ? Math.max(bar.triggers, bar.total - 1) : bar.total;
    }
    /* 무장 표와 같은 알림 — 값이 없어 뺀 무장 · 사거리 */
    v.notes = [];
    if (grp.missing.length) v.notes.push('값 없는 무장은 합에서 뺐습니다: ' + grp.missing.map(w => T.weaponName(w.name)).join(' · '));
    const rng = v.rows.map(x => { const s = String(HOOK.weaponRange(x.wp.w, x.wp.lv) || ''); return { x, s, m: Number((s.match(/(\d+)/) || [])[1]) || null }; });
    const maxR = Math.max(0, ...rng.map(o => o.m || 0));
    const short = rng.filter(o => o.m && o.m < maxR);
    if (short.length) v.notes.push('사거리 ' + short.map(o => wName(o.x) + ' ' + o.s).join(' · ') + ' — 그보다 멀면 빠집니다');
    return v;
  }
  const FOE_ARMOR_RE = /(?:対象|敵機?)の?耐(実弾|ビーム|格闘)補正を?\s*(\d+)\s*[%％]\s*減/;
  const DIR_KO = { 'N格': 'N격', '横格': '횡격', '下格': '하격', '前格': '전격', '後格': '후격', '空中格': '공중격' };
  const dirLabel = l => DIR_KO[l] || T.weaponName(l) || l;

  /* ---------- 화면 ---------- */
  let root, back, body;

  function build() {
    /* id 를 붙인다 — 점검 도구가 이 창을 집을 손잡이가 필요하고(안전영역 CSS·열고 닫기),
       이름은 지워진 피탄 시뮬의 #pietanModal / #pietanBack / #pietanClose 와 짝을 맞춘 것이다. */
    /* <dialog> 로 띄운다(CSS 8단계). showModal() 이면
         · 최상위 층(top layer)에 떠 z-index 싸움이 없다 — 예전엔 70/71 을 손으로 골랐다
         · 뒤 화면이 inert 가 되어 Tab 이 창 밖(상단바·파츠 목록)으로 새지 않는다
         · 닫으면 포커스가 연 단추(⚔ 대결)로 돌아간다
       showModal 이 없는 곳(jsdom 스모크)에서는 예전처럼 뒤판 div 를 쓴다.
       hidden 속성은 그대로 같이 움직인다 — 앱·검사가 「열렸나」를 그것으로 본다. */
    back = el('div', 'duel-back'); back.id = 'duelBack'; back.hidden = true; back.onclick = () => open(false);
    root = el('dialog', 'duel'); root.id = 'duelModal'; root.hidden = true;
    root.setAttribute('aria-label', '대결 시뮬레이터');
    root.tabIndex = -1;
    root.addEventListener('cancel', e => { e.preventDefault(); open(false); });   // Esc
    /* 뒤판(::backdrop)을 누르면 닫는다 — 뒤판 클릭은 dialog 자신에게 오므로 창 밖 좌표인지 본다 */
    root.addEventListener('click', e => {
      if (e.target !== root) return;
      const b = root.getBoundingClientRect();
      if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) open(false);
    });
    root.dataset.tab = 'L';
    const head = el('div', 'duel-head');
    head.append(el('b', null, '⚔ 대결 시뮬레이터'), el('span', 'grow'));
    head.append(btn('btn-ghost', '좌우 바꾸기', () => { const t = S.L; S.L = S.R; S.R = t; S.L.who = 'L'; S.R.who = 'R'; renderAll(); }));
    const closeBtn = btn('btn-ghost', '닫기', () => open(false));
    closeBtn.id = 'duelClose';
    head.append(closeBtn);
    const tabs = el('div', 'duel-tabs');
    for (const [k, t] of [['L', '나의 기체'], ['R', '상대 기체']]) {
      const b = btn('d-btn' + (k === 'L' ? ' on' : ''), t, () => {
        S.tab = k; root.dataset.tab = k;
        tabs.querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.t === k));
      });
      b.dataset.t = k; tabs.append(b);
    }
    body = el('div', 'duel-body');
    root.append(head, body);
    body.append(el('article', 'duel-side'), el('div', 'duel-center'), tabs, el('article', 'duel-side'));
    body.children[0].dataset.side = 'L';
    body.children[3].dataset.side = 'R';
    document.body.append(back, root);
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !root.hidden) open(false); });
  }

  /** 스크롤 위치를 지키며 한쪽 패널을 다시 그린다. */
  function renderSide(side) {
    const box = body.querySelector('.duel-side[data-side="' + side.who + '"]');
    const keep = [...box.querySelectorAll('[data-keep]')].map(e => [e.dataset.keep, e.scrollTop]);
    const top = box.scrollTop;
    box.innerHTML = '';
    box.append(unitBlock(side));
    if (side.ms && !side.pickMs) {
      box.append(partsBlock(side), skillsBlock(side), weaponBlock(side));
    }
    box.scrollTop = top;
    for (const [k, t] of keep) { const e = box.querySelector('[data-keep="' + k + '"]'); if (e) e.scrollTop = t; }
  }

  function unitBlock(side) {
    const b = el('div', 'ds-block');
    const who = side.who === 'L' ? '나의 기체' : '상대 기체';
    if (!side.ms || side.pickMs) {
      b.append(el('div', 'ds-title', who + ' 고르기'));
      const pick = el('div', 'ds-mspick');
      const q = el('input', 'ds-search'); q.type = 'search'; q.placeholder = '기체 검색 (자쿠 / ザク / 건담…)'; q.value = side.mq;
      const list = el('div', 'ds-mslist'); list.dataset.keep = 'ms';
      const cnt = el('div', 'ds-mscount');
      /* 필터 — 속성 · 코스트 · LV. 코스트는 LV 마다 다르다(같은 기체 LV1 300 / LV2 350 …).
         그래서 LV 를 고르면 **그 LV 의 코스트**로 거르고, 고르지 않으면 기체의 LV 가운데
         하나라도 맞으면 남긴다. 누르면 맞은 LV 로 들어간다(LV 를 안 골랐으면 맞은 것 중 가장 높은 LV). */
      const mf = side.mf;
      const pickOf = arr => {
        const ok = m => (!mf.lv || msLv(m) === mf.lv) && (!mf.cost.size || mf.cost.has(Number(m.コスト)));
        const hit = arr.filter(ok);
        return hit.length ? hit[hit.length - 1] : null;
      };
      const filters = el('div', 'ds-msfilter');
      const chipRow = (label, items, isOn, onTap, icOf) => {
        const r = el('div', 'ds-mf-row');
        r.append(el('span', 'ds-mf-lb', label));
        // 칩은 한 덩어리로 — 코스트처럼 두 줄로 넘어가도 둘째 줄이 첫 칩 아래에서 시작한다
        const box = el('div', 'ds-mf-chips');
        box.append(btn('chip' + (items.every(([v]) => !isOn(v)) ? ' on' : ''), '전체', () => { onTap(null); }));
        for (const [v, t] of items) {
          const c = btn('chip' + (isOn(v) ? ' on' : ''), t, () => onTap(v));
          if (icOf) ICON.prepend(c, icOf(v), 'a-' + v);
          box.append(c);
        }
        r.append(box);
        return r;
      };
      const toggle = (set, v) => { if (v == null) set.clear(); else if (set.has(v)) set.delete(v); else set.add(v); };
      const drawFilters = () => {
        filters.innerHTML = '';
        filters.append(chipRow('속성', [['強襲', '강습'], ['汎用', '범용'], ['支援', '지원']],
          v => mf.attr.has(v), v => { toggle(mf.attr, v); drawFilters(); fill(); }, v => ICON.MS_ATTR[v]));
        /* 코스트 칩은 데이터에서 센다 — 손으로 적은 목록은 새 코스트가 생기면 어긋난다 */
        const costs = [...new Set(G.msData.map(m => Number(m.コスト)).filter(c => c > 0))].sort((a, b) => a - b);
        filters.append(chipRow('코스트', costs.map(c => [c, String(c)]),
          v => mf.cost.has(v), v => { toggle(mf.cost, v); drawFilters(); fill(); }));
        const lvs = [...new Set(G.msData.map(msLv).filter(Boolean))].sort((a, b) => a - b);
        filters.append(chipRow('레벨', lvs.map(l => [l, 'LV' + l]),
          v => mf.lv === v, v => { mf.lv = (v == null || mf.lv === v) ? 0 : v; drawFilters(); fill(); }));
      };
      const fill = () => {
        list.innerHTML = '';
        const s = searchQ(q.value);
        let rows = [...byBase.entries()].map(([bn, arr]) => ({ bn, rep: pickOf(arr) })).filter(r => r.rep);
        if (mf.attr.size) rows = rows.filter(r => mf.attr.has(r.rep.属性));
        if (s) rows = rows.filter(r => (T.msName(r.rep.MS名) + ' ' + r.rep.MS名).toLowerCase().includes(s));
        cnt.textContent = rows.length + '기' + (rows.length > 120 ? ' — 앞 120기만 보입니다. 검색이나 필터로 좁혀 주세요' : '');
        if (!rows.length) list.append(el('div', 'ds-msempty', '조건에 맞는 기체가 없습니다'));
        for (const r of rows.slice(0, 120)) {
          const row = btn('ds-msrow', null, () => setMs(side, r.rep));
          const im = el('img'); im.src = msImg(r.rep); im.alt = ''; im.loading = 'lazy'; fallbackOnce(im, 'ms');
          const sm = el('small', null, (MS_ATTR_KO[r.rep.属性] || '') + ' · LV' + msLv(r.rep) + ' · ' + r.rep.コスト);
          ICON.prepend(sm, ICON.MS_ATTR[r.rep.属性], 'a-' + r.rep.属性);
          row.append(im, el('span', null, koMs(r.rep)), sm);
          list.append(row);
        }
      };
      q.oninput = () => { side.mq = q.value; fill(); };
      drawFilters();
      fill();
      // 저장 구성 불러오기
      const builds = loadBuilds();
      if (builds.length) pick.append(buildSelect(side, builds));
      pick.append(q, filters, cnt, list);
      if (side.ms) pick.append(btn('d-btn', '취소', () => { side.pickMs = false; renderSide(side); }));
      b.append(pick);
      setTimeout(() => q.focus({ preventScroll: true }), 0);
      return b;
    }
    const ms = side.ms;
    const top = el('div', 'ds-unit');
    const im = el('img'); im.src = msImg(ms); im.alt = ''; fallbackOnce(im, 'ms');
    const info = el('div');
    info.append(el('div', 'ds-who', who));
    info.append(el('div', 'ds-name', koMs(ms)));
    const meta = el('div', 'ds-meta');
    meta.append(el('span', null, MS_ATTR_KO[ms.属性] || ms.属性));
    const cost = el('span'); cost.append('코스트 ', el('b', null, String(ms.コスト))); meta.append(cost);
    const sv = sideAt(side, hpOf(side));   // 지금 HP 에서 켜진 HP 조건 스킬까지 — 스탯·내구 칸도 같은 상태로
    const st = statsOf(sv);
    meta.append(el('span', null, 'HP ' + fmt(st.hp)));
    meta.append(el('span', null, '사격 ' + Math.round(st.shoot) + ' · 격투 ' + Math.round(st.meleeCorrection)));
    info.append(meta);
    top.append(im, info);
    b.append(top);

    /* 내구 지표 — 속성마다 한 대가 얼마나 아픈지의 기준이고, 아래 격파 발수가 이 값을 쓴다.
       **셈은 앱이 한다**(교체 지점). HP ÷ (1 − 내성) 만 쓰면 파츠 피해 경감이 빠져
       성능표와 같은 이름의 지표가 두 화면에서 갈린다 — 실제로 그렇게 냈고
       consistency_check 가 잡았다(성능 24,572 · 여기 22,115). */
    /* 화면에는 **게임 공식 수치**(내실탄 · 내빔 · 내격투 보정, 두 자리)를 적는다 — 사용자 요청 2026-10-15.
       실효 HP(내구 지표)는 게임에 없는 눈금이라 글로 적으면 낯설다. 다만 자동 구성 목표와 격파 발수가
       그 눈금을 쓰므로 **툴팁에 남긴다**(data-eff 도 — consistency_check 가 성능표와 맞대는 자리). */
    const ARMOR_OF = { solid: 'armorRange', beam: 'armorBeam', melee: 'armorMelee' };
    const rows = HOOK.durability(sv, st);
    if (rows && rows.length) {
      const dura = el('div', 'ds-dura');
      dura.append(el('span', 'lb', '내성'));
      for (const d of rows) {
        const cell = el('span', 'ds-dcell');
        const arm = Math.round(st[ARMOR_OF[d.attr]] || 0);
        cell.append(el('i', null, '내' + d.ko), el('b', null, String(arm)));
        if (d.cut) cell.append(el('em', null, '피해 −' + d.cut + '%'));
        cell.dataset.eff = String(d.value);
        cell.title = '내' + d.ko + ' 보정 ' + arm + (d.cut ? ' · 파츠·스킬 피해 −' + d.cut + '%' : '')
          + '\n실효 HP ' + fmt(d.value) + ' — HP ' + fmt(st.hp) + ' ÷ (1 − 내성) ÷ 피해 경감.'
          + ' 격파 발수와 자동 구성 목표가 쓰는 눈금입니다.';
        dura.append(cell);
      }
      b.append(dura);
    }

    const row = el('div', 'ds-row');
    row.append(el('span', 'lb', 'LV'));
    const lvSeg = el('div', 'seg');
    for (const m of byBase.get(baseName(ms.MS名)) || []) {
      lvSeg.append(btn('seg-btn' + (m === ms ? ' on' : ''), 'LV' + msLv(m), () => setMs(side, m, true)));
    }
    row.append(lvSeg);
    const stSeg = el('div', 'seg');
    for (const [v, t] of [[0, '미강화'], [4, '4단계'], [6, '풀강']]) {
      stSeg.append(btn('seg-btn' + (side.stage === v ? ' on' : ''), t, () => {
        side.stage = v; side.parts = keepEquippable(side.ms, side.parts, v); changed(side);
      }));
    }
    row.append(stSeg);
    row.append(btn('d-btn', '⇄ 기체 변경', () => { side.pickMs = true; renderSide(side); }));
    b.append(row);

    /* 모드 — 변형 · 변신(NT-D) · 시스템 발동(트랜잠). 그 기체에 모드가 있을 때만 단추를 낸다.
       바꾸면 능력치(보정) · 무장 목록 · 방어 스킬 · 경직 · 공중 격투가 그 모드 것으로 바뀐다.
       고른 무장이 그 모드에서 못 쓰는 것이면 쓸 수 있는 첫 무장으로 옮긴다. */
    const alt = HOOK.altMode(ms);
    if (alt) {
      const mr = el('div', 'ds-row ds-form');
      mr.append(el('span', 'lb', '모드'));
      const fs = el('div', 'seg');
      for (const [v, t] of [['normal', '통상'], ['transform', alt.label]]) {
        fs.append(btn('seg-btn' + (side.form === v ? ' on' : ''), t, () => {
          if (side.form === v) return;
          side.form = v; side.step = 1; side.air = false;
          const ws = weaponsOf(side);
          if (!ws.some(x => x.key === side.wKey)) {
            const first = ws[0];
            side.wKey = first ? first.key : null;
            const m = first && first.modes.find(x => x.ok); side.mode = m ? m.k : 'nc';
          }
          changed(side);
        }));
      }
      mr.append(fs);
      if (side.form === 'transform') mr.append(el('small', 'ds-form-note', alt.label + ' 수치 · 무장 · 스킬로 셉니다'));
      b.append(mr);
    }

    /* 확장 스킬 — 앱의 파츠 화면과 같은 목록·같은 LV 범위. */
    const exRow = el('div', 'ds-row');
    exRow.append(el('span', 'lb', '확장'));
    const exSel = el('select', 'ds-exp');
    for (const k of C.EXPANSION_SKILLS) {
      const o = new Option(C.EXPANSION_LABEL[k] || k, k);
      if (k === side.exp) o.selected = true;
      exSel.append(o);
    }
    exSel.onchange = () => { side.exp = exSel.value; changed(side); };
    exRow.append(exSel);
    if (side.exp !== C.EXPANSION_NONE) {
      const exLv = el('div', 'seg');
      for (let v = 1; v <= C.MAX_EXPANSION_LEVEL; v++) {
        exLv.append(btn('seg-btn' + (side.expLv === v ? ' on' : ''), 'LV' + v,
          () => { side.expLv = v; changed(side); }));
      }
      exRow.append(exLv);
    }
    b.append(exRow);

    /* 공격보정 직접 입력 — 상대 파츠를 모를 때 보정만 어림해 넣는 자리.
       비우면 구성값으로 돌아간다(자동). 기체를 바꾸면 저절로 풀린다.
       피탄 시뮬에서 옮겨 왔다 — 거기서는 '만졌다' 깃발을 따로 들고 있었는데,
       값 하나(null = 자동)로 합쳤다. 둘을 따로 두면 깃발과 값이 갈린다. */
    const coRow = el('div', 'ds-row');
    coRow.append(el('span', 'lb', '보정'));
    for (const [k, ko] of [['shoot', '사격'], ['melee', '격투']]) {
      const cell = el('label', 'ds-corr');
      cell.append(el('i', null, ko));
      const inp = el('input');
      inp.type = 'number'; inp.min = '0'; inp.max = '999';
      inp.placeholder = String(Math.round(k === 'melee' ? st.meleeCorrection : st.shoot) || 0);
      if (side.corr[k] != null) { inp.value = String(side.corr[k]); cell.classList.add('on'); }
      inp.title = ko + ' 보정 — 비우면 구성값('
        + (Math.round(k === 'melee' ? st.meleeCorrection : st.shoot) || 0) + ')을 씁니다';
      inp.oninput = () => {
        const t = inp.value.trim();
        side.corr[k] = t === '' ? null : Math.max(0, Math.min(999, Number(t) || 0));
        changed(side);
      };
      cell.append(inp);
      coRow.append(cell);
    }
    if (side.corr.shoot != null || side.corr.melee != null) {
      coRow.append(btn('d-btn', '↺ 자동으로',
        () => { side.corr = { shoot: null, melee: null }; changed(side); }));
    }
    b.append(coRow);

    /* 🛡 실드로 막음 — 이 쪽이 맞을 때, 실드 HP 로 먼저 받는 계산을 함께 본다.
       실드가 없는 기체에서는 단추 자체가 안 나온다(눌러도 아무 일 없는 단추를 두지 않는다). */
    const sh = HOOK.shield(side);
    if (sh) {
      const shRow = el('div', 'ds-row');
      shRow.append(el('span', 'lb', '실드'));
      const sw = el('div');
      sw.append(btn('d-btn' + (side.shieldOn ? ' on' : ''),
        (side.shieldOn ? '🛡 실드로 막음 켬' : '🛡 실드로 막음')
        + ' — ' + sh.name + ' HP ' + fmt(sh.hp),
        () => {
          side.shieldOn = !side.shieldOn;
          /* 무장 표의 🛡 보정 칩도 같이 켜고 끈다 — 피탄 시뮬에서 그랬던 대로.
             양쪽 중 한 쪽이라도 켜져 있으면 켠 것으로 본다. */
          HOOK.onShield(S.L.shieldOn || S.R.shieldOn);
          changed(side);
        }));
      shRow.append(sw);
      b.append(shRow);
    } else if (side.shieldOn) { side.shieldOn = false; }

    /* 🌀 배리어로 막음 — 방어 판넬(핀 판넬［防御］ 등)을 켠 상태로 맞는 계산. 잠깐 켜는 장비라
       내구 지표·자동 구성에는 안 넣고, 여기서 켰을 때만 「배리어 N발 + 본체 M발」 로 센다.
       배리어가 없는(또는 막는 범위를 모르는) 기체에서는 단추가 안 나온다. */
    /* 배리어가 둘이면(V2 어설트 버스터 ［防御］·［広域防御］) 단추도 둘 — 하나만 켜진다. */
    const bars = (HOOK.barriers(side) || []).filter(x => !x.unknown);
    const cur = HOOK.barrier(side);
    if (bars.length) {
      const bRow = el('div', 'ds-row');
      bRow.append(el('span', 'lb', '배리어'));
      const bw = el('div');
      for (const bar of bars) {
        const on = side.barrierOn && !!cur && cur.ja === bar.ja;
        bw.append(btn('d-btn' + (on ? ' on' : ''),
          (on ? '🌀 배리어로 막음 켬' : '🌀 배리어로 막음') + ' — ' + bar.name + ' '
          + (bar.hpUnknown ? 'HP 미상' : bar.kind === 'hp' ? 'HP ' + fmt(bar.hp) : fmt(bar.thr) + ' 이상만 탄 소모')
          + (bar.blocks === 'shoot' ? ' · 사격만' : ' · 사격·격투') + (bar.front ? ' · 정면' : ''),
          () => {
            if (on) side.barrierOn = false;
            else { side.barrierOn = true; side.barrierKey = bar.ja; }
            changed(side);
          }));
      }
      bRow.append(bw);
      b.append(bRow);
    } else if (side.barrierOn) { side.barrierOn = false; }

    /* 저장 구성 — 기체를 고른 뒤에도 불러올 수 있어야 한다. 예전에는 이 줄이
       「기체 고르기」 화면에만 있어서, 이미 기체가 앉은 쪽(특히 왼쪽)에서는
       ⇄ 기체 변경을 거치지 않으면 저장한 파츠를 가져올 길이 없었다. */
    const builds = loadBuilds();
    if (builds.length) {
      const ld = el('div', 'ds-row');
      ld.append(el('span', 'lb', '저장'));
      ld.append(buildSelect(side, builds));
      b.append(ld);
    }
    if (side.who === 'L') {
      const sync = el('div', 'ds-row');
      sync.append(el('span', 'lb', ''));
      sync.append(btn('d-btn', '⟳ 지금 편집 중인 구성 가져오기',
        () => { HOOK.seed(side, setMs, true); renderAll(); }));
      b.append(sync);
    }
    return b;
  }

  /** 저장 구성 드롭다운 — 기체 고르기 화면과 기체가 앉은 화면이 같이 쓴다. */
  function buildSelect(side, builds) {
    const sel = el('select', 'ds-search');
    sel.append(new Option('저장 구성에서 불러오기…', ''));
    builds.forEach((bd, i) => sel.append(new Option(bd.name, String(i))));
    sel.onchange = () => { if (sel.value !== '') applyBuild(side, builds[+sel.value]); };
    return sel;
  }

  function partsBlock(side) {
    const b = el('div', 'ds-block');
    const t = el('div', 'ds-title');
    t.append('커스텀 파츠 ', el('span', 'n', side.parts.length + ' / ' + C.MAX_PARTS), el('span', 'grow'));
    if (side.parts.length) t.append(btn('d-btn', '전체 해제', () => { side.parts = []; changed(side); }));
    b.append(t);
    const sl = slotsOf(side);
    const meter = el('div', 'ds-meter');
    for (const [k, mk, lb, c] of [['close', 'maxClose', '근', '#ff9f5a'], ['mid', 'maxMid', '중', '#58a9ff'], ['long', 'maxLong', '원', '#b38bff']]) {
      const cell = el('div', sl[k] > sl[mk] ? 'over' : '');
      cell.append(lb + ' ', el('b', null, sl[k] + '/' + sl[mk]));
      const bar = el('i'); const s = el('s'); s.style.width = Math.min(100, sl[mk] ? sl[k] / sl[mk] * 100 : 0) + '%';
      bar.style.setProperty('--c', c); bar.append(s); cell.append(bar);
      meter.append(cell);
    }
    b.append(meter);
    const slots = el('div', 'ds-slots');
    for (let i = 0; i < C.MAX_PARTS; i++) {
      const p = side.parts[i];
      if (p) {
        const s = btn('ds-slot full', null, () => { side.parts.splice(i, 1); changed(side); });
        s.title = T.partName(p.name) + ' — 눌러서 빼기\n' + (T.partDesc ? T.partDesc(p.name, p.description) || '' : '');
        const im = el('img'); im.src = partImg(p); im.alt = T.partName(p.name); fallbackOnce(im, 'parts');
        const lv = (String(p.name).match(/_LV(\d+)$/) || [])[1];
        s.append(im); if (lv) s.append(el('span', 'lv', lv));
        slots.append(s);
      } else {
        const s = btn('ds-slot', '+', () => { side.pickParts = !side.pickParts; renderSide(side); });
        s.title = '파츠 추가';
        slots.append(s);
      }
    }
    b.append(slots);
    if (side.pickParts) b.append(partPicker(side));
    return b;
  }

  const CODE_TXT = {
    equipped: () => '장착 중', full: () => '8개 가득', banned: () => '기본 제외',
    category: a => (T.attrName ? T.attrName(a) : a) + ' 전용', kind: k => (T.kindName ? T.kindName(k) : k) + ' 계열 중복',
    effect: n => T.partName(n) + ' 효과 중복', movement: () => '스피드/선회 중복',
    slotClose: () => '근접 슬롯 부족', slotMid: () => '중거리 슬롯 부족', slotLong: () => '원거리 슬롯 부족'
  };
  const slotTxt = p => p.close == null ? '슬롯 없음' : '근' + p.close + ' 중' + p.mid + ' 원' + p.long;
  function partPicker(side) {
    const w = el('div', 'ds-picker');
    const q = el('input'); q.type = 'search'; q.placeholder = '파츠 검색 (이름·효과)'; q.value = side.pq;
    const cats = el('div', 'ds-cats');
    for (const [k, t] of [['all', '전체'], ...Object.entries(C.CATEGORY_LABEL)]) {
      cats.append(btn('d-btn' + (side.pcat === k ? ' on' : ''), t, () => { side.pcat = k; renderSide(side); }));
    }
    cats.append(btn('d-btn', '닫기', () => { side.pickParts = false; renderSide(side); }));
    const list = el('div', 'ds-plist'); list.dataset.keep = 'parts';
    const fill = () => {
      list.innerHTML = '';
      const s = searchQ(q.value);
      const sl = slotsOf(side);
      for (const p of allParts) {
        if (side.pcat !== 'all' && p.category !== side.pcat) continue;
        const nm = T.partName(p.name);
        if (s && !(nm + ' ' + p.name + ' ' + (p.description || '')).toLowerCase().includes(s)) continue;
        const ck = C.checkEquip(p, side.ms, side.parts, sl);
        const it = btn('ds-pitem', null, () => { side.parts.push(p); changed(side); });
        it.disabled = !ck.ok;
        it.title = (T.partDesc ? T.partDesc(p.name, p.description) : p.description) || '';
        const im = el('img'); im.src = partImg(p); im.alt = ''; im.loading = 'lazy'; fallbackOnce(im, 'parts');
        const tx = el('span', null, nm);
        tx.append(el('small', null, ck.ok ? slotTxt(p) : ((CODE_TXT[ck.code] && CODE_TXT[ck.code](ck.param)) || '장착 불가')));
        it.append(im, tx);
        list.append(it);
      }
    };
    q.oninput = () => { side.pq = q.value; fill(); };
    fill();
    w.append(q, cats, list);
    return w;
  }

  function skillsBlock(side) {
    const b = el('div', 'ds-block');
    b.append(el('div', 'ds-title', '스킬'));
    const buffs = buffSkills(side), defs = HOOK.defSkills(side);
    const hp = hpOf(side);
    const setHp = v => { side.hp = Math.max(1, Math.min(100, Math.round(Number(v) || 100))); changed(side); };
    /* 현재 HP — HP 조건 스킬은 이 값을 보고 저절로 켜진다. 맞는 쪽이면 여기서부터 격파까지 센다.
       단추는 100 과 **이 기체 스킬의 문턱만** 낸다(아무 수나 늘어놓지 않는다). */
    const gated = gatedSkills(side);
    const hpRow = el('div', 'ds-row ds-hp');
    hpRow.append(el('span', 'lb', '현재 HP'));
    const hw = el('div');
    const inp = el('input', 'ds-hp-in');
    inp.type = 'number'; inp.min = '1'; inp.max = '100'; inp.step = '1'; inp.value = String(hp);
    inp.setAttribute('aria-label', '현재 HP 퍼센트');
    inp.onchange = () => setHp(inp.value);
    hw.append(inp, el('span', 'ds-hp-unit', '%'));
    const marks = [100, ...new Set(gated.map(g => C.hpGateTarget(g.gate)).filter(v => v != null && v < 100))].sort((a, b) => b - a);
    for (const v of marks) {
      const who = gated.filter(g => C.hpGateTarget(g.gate) === v).map(g => g.ko);
      const bt = btn('d-btn ds-hp-b' + (hp === v ? ' on' : ''), v + '%', () => setHp(v));
      if (who.length) bt.title = who.join(' · ') + ' 의 조건';
      hw.append(bt);
    }
    hpRow.append(hw);
    b.append(hpRow);
    const wrap = el('div', 'ds-skills');
    /* HP 조건 칩 — 켜고 끄지 않는다(게임에서도 조건이 맞으면 저절로 켜진다). 누르면 HP 를 그 문턱으로 옮긴다. */
    const gateTag = g => 'HP ' + g.pct + '% ' + ({ le: '이하', lt: '미만', ge: '이상', gt: '초과' }[g.op]) + '에서 자동';
    for (const s of buffs) {
      let on, click, tag = s.tags, title;
      if (s.hpGate && !s.manual) {
        on = C.hpGateOn(s.hpGate, hp);
        tag += ' · ' + gateTag(s.hpGate);
        click = () => { if (!on) setHp(C.hpGateTarget(s.hpGate)); };
        title = on ? '지금 HP(' + hp + '%)에서 켜져 있습니다 — HP 를 올리면 꺼집니다' : '누르면 HP 를 ' + C.hpGateTarget(s.hpGate) + '% 로 옮깁니다';
      } else if (s.hpGate) {
        // 직접 발동인데 HP 조건이 붙은 것 — 조건 안일 때만 켤 수 있다
        const can = C.hpGateOn(s.hpGate, hp);
        on = can && side.buffs.has(s.name);
        tag += ' · HP ' + s.hpGate.pct + '% 이하에서 직접 발동';
        click = () => {
          if (!can) { side.buffs.add(s.name); setHp(C.hpGateTarget(s.hpGate)); return; }
          side.buffs.has(s.name) ? side.buffs.delete(s.name) : side.buffs.add(s.name); changed(side);
        };
        title = can ? '발동 중으로 계산 — ' + s.tags : '누르면 HP 를 ' + C.hpGateTarget(s.hpGate) + '% 로 옮기고 켭니다';
      } else {
        on = side.buffs.has(s.name);
        click = () => { side.buffs.has(s.name) ? side.buffs.delete(s.name) : side.buffs.add(s.name); changed(side); };
        title = '발동 중으로 계산 — ' + s.tags;
      }
      const c = btn('ds-chip' + (on ? ' on' : '') + (s.hpGate && !s.manual ? ' auto' : ''), null, click);
      c.append(s.ko, el('span', 't', tag));
      c.title = title;
      wrap.append(c);
    }
    for (const s of defs) {
      const g = pctGate(s);
      let on, click, tag = s.tag + (s.always ? ' · 상시' : '');
      if (g) {
        on = C.hpGateOn(g, hp);
        tag += ' · ' + gateTag(g);
        click = () => { if (!on) setHp(C.hpGateTarget(g)); };
      } else {
        on = s.always || side.defs.has(s.name);
        // 절대값 문턱(보조 동력 「HP 1000 以上」)은 % 로 못 옮겨 예전처럼 손으로 켠다
        if (s.hpGate && s.hpGate.abs != null) tag += ' · HP ' + fmt(s.hpGate.abs) + ' 조건 — 직접 켬';
        else if (s.hpGate && s.hpGate.hitCond) tag += ' · HP ' + s.hpGate.pct + '% ' + ({ le: '이하', lt: '미만', ge: '이상', gt: '초과' }[s.hpGate.op])
          + ' + 한 방 ' + s.hpGate.hitCond + ' 조건 — 직접 켬';
        else if (s.hpGate && s.hpGate.andCond) tag += ' · HP + 다른 동작 조건 — 직접 켬';
        click = () => {
          if (s.always) return;
          side.defs.has(s.name) ? side.defs.delete(s.name) : side.defs.add(s.name); changed(side);
        };
      }
      const c = btn('ds-chip def' + (on ? ' on' : '') + (g ? ' auto' : ''), null, click);
      c.append(s.ko, el('span', 't', tag));
      if (g) c.title = on ? '지금 HP(' + hp + '%)에서 켜져 있습니다' : '누르면 HP 를 ' + C.hpGateTarget(g) + '% 로 옮깁니다';
      wrap.append(c);
    }
    if (!buffs.length && !defs.length) wrap.append(el('span', 'ds-empty', '계산에 반영되는 스킬이 없습니다'));
    b.append(wrap);
    return b;
  }

  function weaponBlock(side) {
    const b = el('div', 'ds-block');
    const t = el('div', 'ds-title'); t.append('무장 · 사격 조건');
    b.append(t);
    const list = el('div', 'ds-wlist'); list.dataset.keep = 'w';
    const ws = weaponsOf(side);
    if (!ws.length) list.append(el('span', 'ds-empty', HOOK.wikiPending(side.ms) || '무장 데이터가 없습니다'));
    for (const x of ws) {
      const r = btn('ds-w' + (x.key === side.wKey ? ' on' : ''), null, () => {
        side.wKey = x.key; side.variant = 0; side.dir = 0; side.step = 1;
        const first = x.modes.find(m => m.ok); side.mode = first ? first.k : 'nc';
        changed(side);
      });
      const ty = el('span', 'w-type type-' + x.attr, ATTR_KO[x.attr]);
      ICON.prepend(ty, ICON.ATTR[x.attr]);
      const pw = el('span', 'pw', fmt(x.power || x.charged));
      if (x.charged && x.power && x.charged !== x.power) { pw.append(' / '); pw.append(el('em', null, fmt(x.charged))); }
      r.append(ty, el('span', 'nm', T.weaponName(x.w.name)), pw);
      list.append(r);
    }
    b.append(list);
    if (ws.missing && ws.missing.length) {
      b.append(el('div', 'ds-empty', '위키에 LV' + ws.missing[0].lv + ' 위력이 없어 뺀 무장: '
        + ws.missing.map(m => T.weaponName(m.w.name)).join(' · ')));
    }

    const x = pickedWeapon(side);
    if (x) {
      const cond = el('div', 'ds-cond');
      if (!x.melee) {
        cond.append(el('span', 'lb', '사격'));
        const m = el('div', 'seg');
        for (const md of x.modes) {
          const bb = btn('seg-btn' + (side.mode === md.k && md.ok ? ' on' : ''), md.t, () => { side.mode = md.k; side.step = 1; changed(side); });
          bb.disabled = !md.ok; if (!md.ok) bb.title = md.why;
          m.append(bb);
        }
        cond.append(m);
        cond.append(el('span', 'lb', '자세'));
        const p = el('div', 'seg');
        for (const [k, tx, ok] of [['stand', '서서', true], ['crouch', '앉아서', true], ['prone', '엎드려서', x.canProne]]) {
          const bb = btn('seg-btn' + (side.posture === k ? ' on' : ''), tx, () => { side.posture = k; changed(side); });
          bb.disabled = !ok; if (!ok) bb.title = '이 무장은 엎드려 쏠 수 없습니다';
          p.append(bb);
        }
        cond.append(p);
        cond.append(el('span', 'lb', '조준'));
        const sc = btn('d-btn' + (side.scope && x.canScope ? ' on' : ''), side.scope && x.canScope ? '🔭 스코프 켬' : '🔭 스코프', () => { side.scope = !side.scope; changed(side); });
        sc.disabled = !x.canScope; if (!x.canScope) sc.title = '스코프를 쓸 수 없는 무장입니다';
        const scw = el('div'); scw.append(sc); cond.append(scw);
        /* 동시 사격 묶음 — 게임에선 따로 안 나가므로 기본은 묶음 전체. 「이 무장만」 은 한 무장의 셈(계산식·목표)을 볼 때 */
        const vg = volleyGroupOf(side, x);
        if (vg) {
          cond.append(el('span', 'lb', '동시'));
          const vs = el('div', 'seg ds-volley');
          for (const [on, tx] of [[true, '묶음 전체'], [false, '이 무장만']]) {
            const bb = btn('seg-btn' + (volleyOn(side) === on ? ' on' : ''), tx, () => { side.volley = on; side.step = 1; changed(side); });
            bb.title = on ? '함께 나가는 무장 ' + vg.members.length + '개를 히트마다 따로 셈해 더합니다' : '고른 무장 하나만 셉니다';
            vs.append(bb);
          }
          cond.append(vs);
        }
      } else if (x.variants) {
        if (x.variants.length > 1) {
          cond.append(el('span', 'lb', '종류'));
          const v = el('div', 'seg');
          x.variants.forEach((vv, i) => v.append(btn('seg-btn' + (i === side.variant ? ' on' : ''), vv.label, () => { side.variant = i; side.dir = 0; changed(side); })));
          cond.append(v);
        }
        const dirs = x.variants[Math.min(side.variant, x.variants.length - 1)].direction || [];
        /* 공중 격투 제어 — 켜면 방향이 원문이 가리키는 하나로 고정되므로 방향 세그먼트를 잠근다.
           대응 무장이 아니거나 수치를 낼 수 없는 기체(방향 배율이 위키에 없는 쪽)에서는
           단추 자체가 안 나온다 — 눌러도 아무 일 없는 단추를 두지 않는다. */
        const air = HOOK.airMelee(side, x);
        if (dirs.length > 1) {
          cond.append(el('span', 'lb', '방향'));
          const d = el('div', 'seg');
          dirs.forEach((dd, i) => {
            const bb = btn('seg-btn' + (!side.air && i === side.dir ? ' on' : ''),
              dirLabel(dd.label) + ' ' + dd.raw, () => { side.dir = i; side.air = false; changed(side); });
            if (side.air && air) { bb.disabled = true; bb.title = '공중 격투는 ' + dirLabel(air.dir) + ' 로 고정됩니다'; }
            d.append(bb);
          });
          cond.append(d);
        }
        if (air) {
          cond.append(el('span', 'lb', '공중'));
          const aw = el('div');
          aw.append(btn('d-btn' + (side.air ? ' on' : ''),
            side.air ? '🛩 공중 격투 켬 (위력 +' + air.pct + '%)' : '🛩 공중 격투 (위력 +' + air.pct + '%)',
            () => { side.air = !side.air; changed(side); }));
          cond.append(aw);
        } else if (side.air) { side.air = false; }
      }
      b.append(cond);
      if (!x.melee) b.append(el('div', 'ds-why', '자세·스코프는 사격 피해에 (1 + 보정) 으로 곱해집니다 — 앉아서 +5%, 엎드려서 +10%, 스코프 +5%.'));
    }
    return b;
  }

  /* ---------- 중앙 ---------- */
  function renderCenter() {
    const box = body.querySelector('.duel-center');
    box.innerHTML = '';
    const vs = el('div', 'dc-vs');
    const att = S.L.ms && S.R.ms ? matchup(S.L.ms.属性, S.R.ms.属性) : null;
    vs.append(el('div', 'who L', S.L.ms ? koMs(S.L.ms) : '나의 기체'));
    const x = el('div', 'x'); x.append(el('b', null, 'VS'));
    x.append(att ? '내 상성 ' + MATCH_TXT[att] : '양쪽 기체를 고르세요');
    vs.append(x, el('div', 'who R', S.R.ms ? koMs(S.R.ms) : '상대 기체'));
    // 판정 — 서로 필요한 발수만 견준다 (연사 속도·리로드는 보지 않는다)
    const a = attack(S.L, S.R), d = attack(S.R, S.L);
    /* 🌀 배리어를 켠 쪽은 「배리어 + 본체」 합계로 견준다 — 카드 아래 합계와 결론이 갈리지 않게.
       배리어 때문에 셀 수 없으면(문턱 미만 무효 · HP 미상 · HP 구간 무장) 승패를 내지 않고 그렇게 적는다.
       실드는 넘친 피해가 본체로 가는지 원문 근거가 없어 여기에 넣지 않는다(카드에 따로 적는다). */
    // 동시 사격 묶음 전체면 카드와 같이 묶음 값으로 견준다
    const vw = r => (r && r.volley && r.volley.rows) ? r.volley : r;
    const killOf = r0 => { const r = vw(r0); return (r && r.barrier && r.barrier.blocked) ? (r.barrier.total ?? null) : (r ? r.shots : null); };
    const barred = r0 => { const r = vw(r0); return !!(r && r.barrier && r.barrier.blocked); };
    if (a && d && vw(a).shots && vw(d).shots) {
      const v = el('div', 'dc-verdict');
      const ka = killOf(a), kd = killOf(d);
      const lb = (k, r) => k != null ? k + '발' + (barred(r) ? '(배리어 포함)' : '') : '— (배리어)';
      if (ka == null || kd == null) {
        v.append('나 ', el('b', null, lb(ka, a)), ' · 상대 ', el('b', null, lb(kd, d)), ' → ',
          el('b', 'even', '배리어 때문에 발수로 견줄 수 없음'));
      } else {
        const cls = ka < kd ? 'win' : ka > kd ? 'lose' : 'even';
        const txt = cls === 'win' ? '내가 먼저 격파' : cls === 'lose' ? '상대가 먼저 격파' : '같은 발수';
        v.append('나 ', el('b', null, lb(ka, a)), ' · 상대 ', el('b', null, lb(kd, d)), ' → ', el('b', cls, txt));
      }
      // HP 를 옮겨 둔 쪽이 있으면 어느 HP 에서 견준 것인지 적는다 — 만피끼리의 결론으로 읽히지 않게
      if (hpOf(S.L) < 100 || hpOf(S.R) < 100) v.append(el('small', 'dc-verdict-hp', ' (나 HP ' + hpOf(S.L) + '% · 상대 HP ' + hpOf(S.R) + '%)'));
      v.title = '고른 무장끼리 서로 필요한 발수만 견줍니다 — 발사 간격·리로드·명중률은 보지 않습니다';
      vs.append(v);
    }
    box.append(vs);
    /* 「4분 경과」 — 어느 쪽이든 때가 되면 바뀌는 파츠(교육형 컴퓨터 · 의문의 전자 회로)를 달았을 때만 */
    if (hasModePart()) {
      const names = [S.L, S.R].flatMap(s => (s.parts || []).filter(p => C.MODE_PARTS[p.name]).map(p => T.partName(p.name)));
      const lb = el('label', 'dc-late');
      const ck = el('input'); ck.type = 'checkbox'; ck.checked = !!S.late;
      ck.onchange = () => { S.late = ck.checked; renderAll(); };
      lb.append(ck, el('span', null, '4분 경과'), el('span', 'dc-late-s', '양쪽 공통 · ' + [...new Set(names)].join(' · ')));
      lb.title = '작전 개시 4분 뒤의 효과로 계산합니다 — 한 판의 시간이라 양쪽에 같이 걸립니다';
      box.append(lb);
    }
    box.append(dirCard(S.L, S.R, 'LR'), dirCard(S.R, S.L, 'RL'));
    box.append(el('div', 'dc-foot',
      '※ 실피해식 [Wp·Att·(1+자세·스코프)·상성] × 파츠·스킬 피해% × 상대 피해 경감, 내성은 실효 HP 로 반영. '
      + '게이지는 실제로 깎이는 HP 입니다. 전탄 명중 · 국부보정 미반영.'));
  }

  function dirCard(A, B, dir) {
    const c = el('div', 'dc-card'); c.dataset.dir = dir;
    const cap = el('div', 'dc-cap');
    cap.append(el('b', null, A.who === 'L' ? '나' : '상대'), el('span', 'arrow', '→'),
      el('b', null, B.who === 'L' ? '나' : '상대'), el('span', 'grow'));
    const r = attack(A, B);
    if (r) {
      cap.append(el('span', null, r.volley && r.volley.rows
        ? '동시 사격 · ' + T.weaponName(r.volley.group.lead.name) : T.weaponName(r.wp.w.name)));
      /* 이 무장이 **무슨 반응**을 일으키는가 — 강경직이면 한 발로 못 움직이게 된다.
         조건부(공중의 적에게만 등)를 그냥 「강경직」으로 적으면 없는 성능을 말하는 셈이다. */
      const rc = HOOK.react(r.wp);
      if (rc) {
        const rb = el('span', 'dc-react' + (/강경직/.test(rc) ? ' strong' : ''), rc);
        ICON.prepend(rb, /강경직/.test(rc) ? 'stagger2' : 'stagger');   // 「조건부」 는 글자로 남는다
        cap.append(rb);
      }
    }
    c.append(cap);
    if (!A.ms || !B.ms) { c.append(el('div', 'dc-wait', '양쪽 기체를 고르면 계산합니다')); return c; }
    if (!r) {
      c.append(el('div', 'dc-wait', (A.who === 'L' ? '왼쪽' : '오른쪽') + ' 패널에서 무장을 고르면 '
        + (B.who === 'L' ? '내' : '상대') + ' 체력이 얼마나 깎이는지 보여 줍니다'));
      c.append(gauge(statsOf(B).hp, 0, 0, 0));
      return c;
    }
    /* 동시 사격 묶음 전체 — 머리 숫자 · 1발 · 게이지 · HP 구간 · 실드 · 배리어 · 경직이 묶음 값이 된다.
       칩 · 계산식은 고른 무장 하나의 값 그대로(무장마다 식이 달라 하나로 못 적는다) — 그렇다고 밝힌다. */
    const V = r.volley && !r.volley.off && r.volley.rows ? r.volley : null;
    const shots = V ? V.shots : r.shots, perHp = V ? V.perHp : r.perHp;
    const main = el('div', 'dc-main');
    const kill = el('div', 'dc-kill', shots != null ? String(shots) : '—');
    kill.append(el('small', null, '발 격파'));
    const sub = el('div', 'dc-sub');
    const pct = r.hp ? perHp / r.hp * 100 : 0;
    sub.append('1발 ', el('b', null, fmt(perHp)), ' HP (', el('b', null, pct.toFixed(1) + '%'), ')');
    if (V) {
      const arm = new Map();
      for (const x of V.rows) if (!arm.has(x.r.wp.attr)) arm.set(x.r.wp.attr, '내' + ATTR_KO[x.r.wp.attr] + ' ' + Math.round(x.r.armor) + (x.r.foeCut ? ' (−' + x.r.foeCut + '%)' : ''));
      sub.append(el('br'), '대상 HP ', el('b', null, fmt(r.hp)), ' · ' + [...arm.values()].join(' · '));
    } else {
      if (r.n > 1) sub.append(el('br'), '= ' + fmt(Math.round(r.perHp / r.n)) + ' × ' + r.n + '히트');
      sub.append(el('br'), '대상 HP ', el('b', null, fmt(r.hp)), ' · 내' + ATTR_KO[r.wp.attr] + ' ' + Math.round(r.armor) + (r.foeCut ? ' (−' + r.foeCut + '%)' : ''));
    }
    /* 내구 지표(실효 HP)는 **글로 적지 않는다.** 자동 구성이 쓰는 눈금이라 어딘가에는
       있어야 하지만, 글로 적으면 HP 와 숫자가 둘이 되어 사용자가 제 HP 와 견주다
       헷갈린다 — 「1발 20,134 인데 내 HP 는 24,000?」. 앱이 그래서 툴팁으로 옮겼고,
       옮겨 오면서 내가 그 결정을 되돌렸다(hpcond_check 가 잡았다). 속성별 값은
       쪽 패널의 내구 칸에 그대로 있다. */
    kill.title = V ? '동시 사격 묶음 — 무장마다 한 히트를 자기 속성 내성·경감으로 따로 셈해 HP 로 더했습니다'
      : '실효 HP ' + fmt(r.eff) + ' — HP ÷ (1 − 내성) ÷ 피해경감. 자동 구성의 「실효 HP」 목표가 쓰는 눈금입니다.';
    if (V) { /* 구간 무장 내역은 한 무장 셈의 것 — 묶음에선 적지 않는다 */ }
    else if (r.bands) {
      /* 구간 무장은 「÷ 1발」이 거짓말이 된다 — 발마다 값이 다르다. 그래서 **발마다 적는다**.
         이 줄이 없으면 발수의 근거가 화면에 없다(문구는 앱의 hpBandWhy 한 곳에서 만든다). */
      const why = HOOK.bandWhy({ eff: r.eff, bands: r.bands, dmgAt: r.step.dmgAt,
        toHp: r.toHp, hits: r.shots });
      sub.append(el('br'), '※ 대상 HP 구간마다 피해가 다릅니다' + why);
    }
    else if (r.bandWhy) {
      /* 셈에 못 넣은 구간 — 숫자를 지어내지 않고, **어느 쪽으로 틀리는지**를 적는다.
         문장은 앱의 hpUnknownNote 한 곳에서 만든다(두 화면이 같은 말을 하게). */
      const u = HOOK.bandUnknown(r.bandWhy);
      const box = el('div', 'dc-unmod');
      box.append(el('span', 'lb', (u && u.label) || '※'),
        el('b', null, (u && u.value) || ''),
        el('small', null, (u && u.note) || r.bandWhy));
      c.append(box);
    }
    main.append(kill, sub);
    c.append(main);
    if (V) {
      // 내역은 머리 숫자 옆이 아니라 아래 줄에 — 길어서 옆에 두면 「발 격파」 가 눌린다
      c.append(el('div', 'dc-phase-a dc-vnote', '1발 = ' + V.rows.map(x => wName(x) + ' ' + fmt(x.hitHp) + (x.n > 1 ? '×' + x.n : '')
        + (x.fixedHp ? ' + 고정 ' + fmt(x.fixedHp) : '')).join(' + ')));
      for (const t of V.notes) c.append(el('div', 'dc-phase-a dc-vnote', t));
    }

    /* HP 조건 — 시작 HP 와 구간. 「격파까지 N발 = 50%까지 a발 + 그 뒤 b발(폭주)」 처럼 셈을 그대로 보인다. */
    const phases = V ? V.phases : r.phases;
    if (r.hpStart != null && (r.hpStart < 100 || (phases && phases.some(p => p.on)))) {
      const ph = el('div', 'dc-phase');
      ph.append(el('span', 'lb', '상대 HP ' + r.hpStart + '% 부터'));
      const segs = (phases || []).map((p, i, a) => {
        const to = i + 1 < a.length ? a[i + 1].fromPct : 0;
        return Math.round(p.fromPct) + '→' + Math.round(to) + '% ' + p.n + '발' + (p.on ? ' (' + p.on + ')' : '');
      });
      ph.append(el('small', null, segs.join(' · ')));
      c.append(ph);
    }
    if (r.hpA != null && r.hpA < 100) {
      c.append(el('div', 'dc-phase-a', '내 HP ' + r.hpA + '% — 그 HP 에서 켜지는 스킬로 셈'));
    }
    /* 보조 동력 — 「HP 1000 以上の時に撃破されるダメージを受けると」 한 번 버틴다. 이번엔 셈 밖(2026-11-18 결정). */
    const bSk = (G.msSkills[baseName(B.ms.MS名)] || []).flatMap(g => g.skills || []);
    if (bSk.some(s => /補助動力/.test(s.name))) {
      c.append(el('div', 'dc-phase-a', '상대 「보조 동력」 — HP 1,000 이상에서 격파될 피해를 받으면 한 번 버팁니다(셈에 안 넣음)'));
    }

    /* 🛡 실드로 막으면 — 실드부터 깨야 하는 경우. 「실드 무시」 무장은 그렇게 적는다. */
    if (V && V.shield) {
      const s = V.shield;
      const sr = el('div', 'dc-shield');
      sr.append(el('span', 'lb', '🛡 ' + s.name));
      sr.append(el('b', null, s.hits != null ? s.hits + '발' : '—'));
      const ln = [];
      if (s.hits != null) ln.push('실드 HP ' + fmt(s.hp) + (s.bonus ? ' (+' + fmt(s.bonus) + ')' : '') + ' ÷ 묶음 한 번 ' + fmt(s.per));
      if (s.bad.length) ln.push('실드 배율을 모르는 무장: ' + s.bad.join(' · '));
      if (s.pass.length) ln.push('실드 무시: ' + s.pass.join(' · ') + ' — 실드를 지나 본체로(이 칸 셈 밖)');
      sr.append(el('small', null, ln.join(' · ')));
      c.append(sr);
    }
    else if (V) { /* 실드를 안 켰다 */ }
    else if (r.shield) {
      const sr = el('div', 'dc-shield');
      sr.append(el('span', 'lb', '🛡 ' + r.shield.name));
      if (r.shield.hits != null) {
        sr.append(el('b', null, r.shield.hits + '발'));
        sr.append(el('small', null, '실드 HP ' + fmt(r.shield.hp)
          + (r.shield.bonus ? ' (+' + fmt(r.shield.bonus) + ')' : '')
          + ' ÷ 한 방아쇠 ' + fmt(r.shield.per)));
      } else {
        sr.append(el('b', null, '—'));
        sr.append(el('small', null, r.shield.note));
      }
      c.append(sr);
    }

    /* 🌀 배리어로 막으면 — 「배리어 N발 → 합계 M발」. 막지 못하는 공격·문턱 미만은 그렇게 적는다.
       셈 밖(지속 시간과 그 단축 · 맞는 쪽 경감 스킬)은 숫자를 지어내지 않고 글로 밝힌다. */
    if (V && V.barrier) {
      const x = V.barrier;
      const br = el('div', 'dc-shield dc-barrier');
      br.append(el('span', 'lb', '🌀 ' + x.name));
      const lines = [];
      if (!x.blocked) { br.append(el('b', null, '0발')); lines.push('이 묶음은 배리어가 막지 못합니다'); }
      else if (x.mixed) { br.append(el('b', null, '—')); lines.push('일부 무장(' + x.through.join(' · ') + ')만 배리어를 지나갑니다 — 묶음 전체로는 셀 수 없습니다(「이 무장만」 으로 보세요)'); }
      else if (x.hpUnknown) { br.append(el('b', null, '—')); lines.push('배리어 HP 가 원문에 「?000」 — 몇 발에 깨지는지 셀 수 없습니다'); }
      else if (x.inf) { br.append(el('b', null, '무효')); lines.push('묶음의 어느 히트도 문턱 ' + fmt(x.thr) + ' 에 못 미칩니다 — 탄이 안 줄어 지속 시간 동안 몇 번이고 막습니다'); }
      else if (x.triggers == null) { br.append(el('b', null, '—')); lines.push('한 히트 피해가 0 이라 셀 수 없습니다'); }
      else {
        const tot = x.total == null ? '' : ' → 합계 ' + (x.totalLo != null && x.totalLo !== x.total ? x.totalLo + '~' : '') + x.total + '발';
        br.append(el('b', null, x.triggers + '발' + tot));
        lines.push(x.kind === 'hp' ? '배리어 HP ' + fmt(x.hp) + ' ÷ 묶음 한 번 ' + fmt(x.perTrig) + ' HP'
          : '문턱 ' + fmt(x.thr) + ' 이상인 히트 ' + x.perTrig + '개가 탄을 1발씩 — 탄 ' + x.ammo + '발');
        if (x.cut) lines.push('배리어 피해 −' + x.cut + '%' + (x.cutFrom === 'wiki' ? ' (공식 「방어 보정 상승」, 수치는 위키)' : ''));
        if (x.totalLo != null && x.totalLo !== x.total) lines.push('깨지는 묶음에서 남은 히트가 본체로 가면 한 발 줄어듭니다 — 묶음 안 탄 순서는 원문에 없습니다');
      }
      const foot = ['넘친 피해는 본체로 가지 않습니다', '막는 동안 피격 반응 없음'];
      if (x.front) foot.unshift('정면에서 맞을 때만 막습니다');
      if (x.dur) foot.push('최대 ' + x.dur + '초' + (x.shrink ? ' · 맞으면 줄어듦(얼마나인지 원문에 없어 셈 밖)' : ''));
      foot.push('맞는 쪽 경감 스킬·파츠는 배리어에 안 겁니다(원문에 없음)');
      br.append(el('small', null, lines.join(' · ')));
      br.append(el('small', 'dc-barrier-foot', foot.join(' · ')));
      c.append(br);
    }
    else if (V) { /* 배리어를 안 켰다 */ }
    else if (r.barrier) {
      const x = r.barrier;
      const br = el('div', 'dc-shield dc-barrier');
      br.append(el('span', 'lb', '🌀 ' + x.name));
      const lines = [];
      if (!x.blocked) {
        br.append(el('b', null, '0발'));
        // 격투 속성 **사격**(바타플라이 엣지 등)은 HWS 위키가 「バリアをすり抜ける」 — 깬다고 적으면 틀린다.
        // 대결은 이것을 격투(wp.melee)로 다루므로 원문 무장 종류(type 'shooting')로 가린다.
        lines.push(x.blocks !== 'shoot' ? '이 공격은 배리어가 막지 못합니다'
          : (r.wp.melee && r.wp.w.type !== 'shooting') ? '격투에는 효과 없음 — 첫 격투가 배리어를 깨고 피해는 본체로 들어갑니다'
          : '격투 속성 공격은 막지 못합니다 — 피해는 본체로 들어갑니다');
      } else if (x.hpUnknown) {
        br.append(el('b', null, '—'));
        lines.push('배리어 HP 가 원문에 「?000」 — 몇 발에 깨지는지 셀 수 없습니다');
      } else if (x.inf) {
        br.append(el('b', null, '무효'));
        lines.push('한 히트 ' + fmt(x.bhHp) + ' HP < 문턱 ' + fmt(x.thr)
          + ' — 탄이 안 줄어 지속 시간 동안 몇 번이고 막습니다');
      } else if (x.triggers == null) {
        br.append(el('b', null, '—'));
        lines.push('한 히트 피해가 0 이라 셀 수 없습니다');
      } else {
        br.append(el('b', null, x.triggers + '발' + (x.total != null ? ' → 합계 ' + x.total + '발' : '')));
        lines.push(x.kind === 'hp'
          ? '배리어 HP ' + fmt(x.hp) + ' ÷ 한 히트 ' + fmt(x.bhHp) + ' HP' + (x.volley && x.unit > 1 ? ' (동시 발사 ' + x.unit + '히트를 한 공격으로 막음)' : '')
          : '한 히트 ' + fmt(x.bhHp) + ' HP ≥ 문턱 ' + fmt(x.thr) + ' — 히트마다 탄 1발, 탄 ' + x.ammo + '발');
        if (x.cut) lines.push('배리어 피해 −' + x.cut + '%' + (x.cutFrom === 'wiki' ? ' (공식 「방어 보정 상승」, 수치는 위키)' : ''));
        if (x.leftover) lines.push('깨진 뒤 남은 ' + x.leftover + '히트는 본체로 들어갑니다');
        if (x.total == null && x.banded) lines.push('대상 HP 구간 무장이라 합계는 셈 밖입니다');
      }
      /* 문턱형에 동시 발사 — 위키는 「동시에 맞은 공격은 합산해 탄을 깎는다」 고 여러 기체 경우로 적었다.
         한 무장의 산탄도 그런지는 원문에 없어 히트마다 재고, 합산일 수 있다고 밝힌다. */
      if (x.blocked && x.kind === 'thr' && x.volley && x.unit > 1)
        lines.push('동시에 맞은 히트는 합산해 문턱을 잴 수도 있습니다(위키는 여러 기체가 동시에 맞힐 때만 적음) — 여기서는 히트마다 잽니다');
      const foot = ['넘친 피해는 본체로 가지 않습니다', '막는 동안 피격 반응 없음'];
      if (x.front) foot.unshift('정면에서 맞을 때만 막습니다');
      if (x.dur) foot.push('최대 ' + x.dur + '초' + (x.shrink ? ' · 맞으면 줄어듦(얼마나인지 원문에 없어 셈 밖)' : ''));
      foot.push('맞는 쪽 경감 스킬·파츠는 배리어에 안 겁니다(원문에 없음)');
      br.append(el('small', null, lines.join(' · ')));
      br.append(el('small', 'dc-barrier-foot', foot.join(' · ')));
      c.append(br);
    }

    /* 경직까지 몇 발 — 누적치 임계 ÷ 히트당 누적치. */
    // 묶음은 「묶음 N번」 — 묶음의 히트가 각자 누적치를 쌓는다(경직 수는 히트 순서와 상관없다)
    const stg = V ? V.stg : r.stg;
    if (stg) {
      const st = el('div', 'dc-stag');
      st.append(el('span', 'lb', '경직까지'));
      // **히트 수**다 — 「발」로 적으면 위 격파 발수와 뜻이 섞인다(앱의 staggerBox 가 문구를 정한다)
      st.append(el('b', null, stg.value));
      st.append(el('small', null, stg.note));
      c.append(st);
    }

    const k = Math.max(0, Math.min(A.step, shots || 0));
    const trSrc = V || r;
    const tr = trSrc.trail ? { start: (r.hpStart || 100) / 100, trail: trSrc.trail, marks: trSrc.gateMarks } : null;
    c.append(gauge(r.hp, perHp, k, shots || 0, tr));
    const lg = el('div', 'dc-legend');
    lg.append(el('i', 'sw fill'), '남은 HP', el('i', 'sw next'), '다음 한 발', el('i', 'sw tk'), '발마다 눈금');
    c.append(lg);
    if (shots) {
      const st = el('div', 'dc-step');
      const rg = el('input'); rg.type = 'range'; rg.min = '0'; rg.max = String(shots); rg.value = String(k);
      rg.setAttribute('aria-label', '맞힌 발수');
      const out = el('output');
      const left = () => {
        const i = Number(rg.value);
        if (tr) return Math.max(0, Math.round((i === 0 ? tr.start : tr.trail[Math.min(i, tr.trail.length) - 1]) * r.hp));
        return Math.max(0, r.hp - perHp * i);
      };
      out.textContent = rg.value + '발 → ' + fmt(left());
      rg.oninput = () => {
        A.step = Number(rg.value);
        const g = c.querySelector('.dc-hp'); g.replaceWith(gauge(r.hp, perHp, A.step, shots, tr));
        out.textContent = rg.value + '발 → ' + fmt(left());
      };
      st.append(el('span', null, '맞힌 발수'), rg, out);
      c.append(st);
    }
    const chips = el('div', 'dc-chips');
    const chip = (t, cls) => {
      const c = el('span', cls || '', t);
      if (/\(2단 집속\)|\(집속\)/.test(t)) ICON.prepend(c, 'charge');
      chips.append(c);
    };
    chip('위력 ' + fmt(r.power) + (r.charged ? (r.mode === 'ch2' ? ' (2단 집속)' : ' (집속)') : ''));
    chip((r.wp.melee ? '격투' : '사격') + '보정 ' + Math.round(r.corr)
      + (r.manual == null ? '' : ' (직접 입력 · 구성값 ' + Math.round(r.autoCorr) + ')'),
      r.manual == null ? '' : 'down');
    for (const e of r.etcTxt) chip(e, 'up');
    if (r.dirTxt) chip(r.dirTxt);
    if (r.air) chip('공중 격투 제어 위력 +' + r.air.pct + '%', 'up');
    if (r.fixed) chip('고정 피해 +' + fmt(r.fixed), 'up');
    /* 유리 배율은 스킬(有利カテゴリ補正)·파츠(카테고리 특공 프로그램)로 오른다 — 고정 문구(×1.3) 대신 실제로 쓴 배율을 적는다 */
    const prBase = D.ATTR_BONUS[r.att] ?? 0;
    chip(Math.abs(r.pr - prBase) < 1e-9 ? '상성 ' + MATCH_TXT[r.att]
      : '상성 유리 ×' + (+(1 + r.pr).toFixed(3)) + (r.catPart ? ' (카테고리 특공 +' + Math.round(r.catPart * 100) + '%)' : ''),
      r.att === 'advantage' ? 'up' : r.att === 'disadvantage' ? 'down' : '');
    if (r.partPct) chip('파츠 피해 +' + r.partPct + '%', 'up');
    for (const p of r.skPcts) chip('스킬 피해 +' + p + '%', 'up');
    if (r.foeCut) chip('상대 내' + ATTR_KO[r.wp.attr] + ' −' + r.foeCut + '%'
      + (r.fa && r.fa.sCut ? (r.fa.wCut ? ' (무장+스킬)' : ' (스킬 효과)') : ' (무장 효과)'), 'up');
    if (r.factor < 1) chip('상대 경감 ×' + (+r.factor.toFixed(3)), 'down');
    else if (r.factor > 1) chip('상대 받는 피해 ×' + (+r.factor.toFixed(3)), 'up');   // 자기 불이익 스킬(사이코뮤 시스템 폭주 등)
    if (r.hc && r.hc.used.length) chip('충격 분산 −' + r.hc.used.map(u => u.pct).join('·') + '%', 'down');
    if (V) c.append(el('div', 'dc-phase-a dc-vnote', '아래 칩·계산식은 고른 무장 「' + T.weaponName(r.wp.w.name) + '」 하나의 값입니다'));
    c.append(chips);
    c.append(formulaBox(r, dir));

    /* 「이 무장 N발 버티기 → 자동 구성 목표로」.
       맞는 쪽이 **내 구성(왼쪽)** 일 때만 뜻이 있다 — 목표는 내 파츠를 고르는 자다.
       줄 자체는 앱이 만든다(목표 칸·자동 구성·토스트가 전부 앱 안쪽이다).
       묶음 전체는 무장마다 조건부 파츠 경감(관통·폭풍)이 달라 목표 하나로 못 넘긴다 — 「이 무장만」 에서 만든다. */
    if (V && B.who === 'L') c.append(el('div', 'dc-phase-a dc-vnote', '묶음 전체로는 「N발 버티기」 목표를 만들지 않습니다 — 「이 무장만」 에서 만드세요'));
    else if (B.who === 'L' && r.shots != null) {
      /* N 발 버티는 데 드는 실효 HP. 구간 무장은 **쌓아서** 센다 —
         dmg × N 으로 어림하면 레일건 같은 무장에서 목표가 작게 잡힌다. */
      const needOf = n => r.bands
        ? D.hpBandSteps({ eff: r.eff, oneHit: r.hitPre, mult: r.n, fixed: r.fixed,
            bands: r.bands, targetHits: n, perHit: r.perHit }).total
        : r.per * n;
      /* note·psycommu·type·mods 까지 넘긴다 — 자동 구성이 조건부 파츠 경감(관통·폭풍)을
         다시 잴 때 그것들을 본다. 이름만 넘기면 목표가 사용자가 본 값과 갈린다. */
      const g = HOOK.goalRow({ side: B, attacker: A, wp: r.wp, attr: r.wp.attr,
        name: r.wp.w.name, note: r.wp.note, psycommu: !!r.wp.w.psycommu,
        type: r.wp.w.type, mods: r.wp.w.mods,
        per: r.per, hits: r.shots, eff: r.eff, toHp: r.toHp,
        bands: r.bands, needOf, close: () => open(false) });
      if (g) c.append(g);
    }
    return c;
  }

  /* ---------- 피해량 계산식 ----------
     카드의 숫자가 **어떻게 나왔는지** 단계마다 적는다. 셈은 다시 하지 않는다 — attack() 이
     실제로 쓴 중간값(r.raw · r.boosted · r.cutList …)을 그대로 옮겨 적을 뿐이다. 그래야 식과
     위 숫자가 갈라지지 않는다. 무장 원문의 조건(완충재 무시 · 관통 · 구간 피해 …)은
     「셈에 넣었는가」 를 같이 적는다 — 넣지 못한 것을 넣은 것처럼 보이면 안 된다. */
  const fxOpen = { LR: false, RL: false };     // 다시 그려도 펼친 채로 둔다(발수 막대를 움직일 때마다 다시 그린다)
  function formulaBox(r, dir) {
    const box = el('details', 'dc-formula');
    box.open = !!fxOpen[dir];
    box.ontoggle = () => { fxOpen[dir] = box.open; };
    box.append(el('summary', null, '피해량 계산식'));
    const ol = el('ol', 'fx-steps');
    const row = (lb, expr, val, note) => {
      const li = el('li');
      li.append(el('span', 'fx-lb', lb), el('span', 'fx-ex', expr));
      if (val != null) li.append(el('b', 'fx-val', '= ' + val));
      if (note) li.append(el('small', 'fx-note', note));
      ol.append(li);
    };
    const f2 = v => (+v.toFixed(2)).toString();
    const kindKo = r.kind === 'melee' ? '격투' : '사격';

    // ① 공격력
    row('공격력', '1 + ' + kindKo + '보정 ' + Math.round(r.corr) + ' ÷ 100'
      + (r.etcA ? ' → × (1 + ' + f2(r.etcA) + ' ' + r.etcTxt.join('·') + ')' : ''),
      f2(r.tAtt), r.etcA ? '소수 둘째 자리 아래는 버림' : null);
    /* ⌊ ⌋ · ⌈ ⌉ 기호는 앱 글꼴에서 [ ] 처럼 보여 버림과 올림이 안 갈렸다 — 중간값을 적고 말로 쓴다 */
    // ② 기본 피해 (상성까지)
    const mult = f2(1 + r.pr);
    const base = Math.floor(r.power * r.tAtt);
    if (r.kind === 'melee') {
      const dirs = r.ccd.length > 1 || r.ccd[0] !== 1;
      row('기본 피해', '위력 ' + fmt(r.power) + ' × ' + f2(r.tAtt) + ' = ' + fmt(base)
        + (dirs ? ' → 타마다 × 방향 [' + r.ccd.join(', ') + ']' : '') + ' → × 상성 ' + mult, fmt(r.raw),
        (r.dirTxt ? r.dirTxt + ' · ' : '') + '곱할 때마다 소수점 버림' + (r.ccd.length > 1 ? ' · 타마다 따로 셈해 더함' : ''));
    } else {
      row('기본 피해', '위력 ' + fmt(r.power) + ' × ' + f2(r.tAtt) + ' = ' + fmt(base) + ' → × 상성 ' + mult, fmt(r.raw),
        '곱할 때마다 소수점 버림' + (r.charged ? ' · ' + (r.mode === 'ch2' ? '2단 집속 위력' : '집속 위력') : ''));
    }
    // ③ 파츠·스킬 피해 %
    const ups = [r.partPct, ...r.skPcts].filter(Boolean);
    row('피해 증가', ups.length
      ? fmt(r.raw) + ' × ' + ups.map(p => '(1 ' + (p > 0 ? '+ ' : '− ') + Math.abs(p) + '%)').join(' × ')
      : '없음', ups.length ? fmt(r.boosted) : null, ups.length ? '파츠·스킬 피해% — 하나씩 곱하고 버림' : null);
    // ④ 상대 경감
    const live = r.cutList.filter(c => !c.ignored);
    const cutTxt = r.cutList.length
      ? r.cutList.map(c => c.label + ' −' + c.pct + '%' + (c.ignored ? ' (무시)' : '')).join(' · ')
      : '없음';
    row('상대 경감', live.length
      ? fmt(r.boosted) + ' × ' + live.map(c => '(1 − ' + c.pct + '%)').join(' × ') + ' → 버림'
      : fmt(r.boosted) + ' (경감 없음)', fmt(r.hitPre), r.cutList.length ? cutTxt : null);
    // ④-2 한 방 크기로 갈리는 경감(충격 분산 장갑) — 위에서 쓴 판정(r.hc)을 그대로 적는다
    if (r.hc && r.hc.used.length) {
      const share = r.eff > 0 ? r.hitPre / r.eff * 100 : 0;
      const u = r.hc.used[0];
      row('한 방 경감', fmt(r.hitPre) + ' → HP ' + fmt(r.toHp(r.hitPre)) + ' (최대 HP 의 ' + f2(share) + '%) '
        + (u.big ? '≥ ' : '< ') + u.thr + '% → × (1 − ' + u.pct + '%) → 버림', fmt(r.hit),
        '충격 분산 장갑 — 내성·다른 경감 뒤 실제로 받는 한 방으로 히트마다 판정');
    }
    // ⑤ 한 발
    if (r.n > 1 || r.fixed) {
      row('한 발', fmt(r.hit) + (r.n > 1 ? ' × ' + r.n + '히트' : '')
        + (r.fixed ? ' + 고정 피해 ' + fmt(r.fixed) : ''), fmt(r.per),
        r.fixed ? '고정 피해는 보정·상성·경감을 안 받는다' : null);
    }
    // ⑥ 내성 → 실효 HP
    const arm = '내' + ATTR_KO[r.wp.attr] + ' ' + Math.round(r.armor0)
      + (r.foeCut ? ' × (1 − ' + r.foeCut + '%) = ' + f2(r.armor) : '');
    row('실효 HP', 'HP ' + fmt(r.hp) + ' ÷ (1 − ' + f2(Math.min(r.armor, 99)) + '%)', fmt(r.eff), arm);
    // ⑦ 깎이는 HP · 격파
    row('깎이는 HP', fmt(r.per) + ' × HP ' + fmt(r.hp) + ' ÷ 실효 ' + fmt(r.eff), fmt(r.perHp) + ' / 발');
    if (r.bands) row('격파', '대상 HP 구간마다 한 발 피해가 달라 발마다 쌓아 센다', r.shots != null ? r.shots + '발' : '—');
    else row('격파', '실효 HP ' + fmt(r.eff) + ' ÷ 한 발 ' + fmt(r.per)
      + (r.per > 0 ? ' = ' + f2(r.eff / r.per) + ' → 올림' : ''), r.shots != null ? r.shots + '발' : '—');
    box.append(ol);

    // 무장 원문의 조건 — 셈에 넣었는가
    const conds = [];
    const note = String(r.wp.note || '');
    if (r.bi) {
      const why = { always: '늘', charged: '집속했을 때만', down: '하격일 때만', skill: '스킬 발동 중일 때만' }[r.bi.when];
      const on = r.biOn ? '반영 — 상대 완충재 스킬 경감을 뺐다'
        : r.bi.when === 'skill' ? '무장 성능 변화 스킬(칩 · 모드)을 켜면 반영'
        : '지금 조건이 아니라 반영 안 함';
      conds.push(['상대 ' + (r.bi.special ? '특수' : '') + '완충재 스킬 무시 (' + why + ')', on, r.bi.text, r.biOn ? 'on' : 'off']);
    }
    if (r.foeCut) conds.push(['상대 내' + ATTR_KO[r.wp.attr] + ' −' + r.foeCut + '%', '반영 — ⑥ 실효 HP 에', '', 'on']);
    /* 맞는 쪽이 켠 스킬의 「高速移動中被ダメージ＋N%」(토성 엔진 최대 출력) — 고속 이동 중인지 대결이 몰라 셈에 안 넣는다.
       말없이 빠지면 그 스킬을 켠 쪽이 실제보다 단단해 보이니 빠졌다고 적는다. */
    for (const s of r.takenBoost || []) conds.push(['상대 「' + s.ko + '」 고속 이동 중 받는 피해 +' + s.pct + '%',
      '고속 이동 중인지 몰라 셈에 안 넣음', '', 'off']);
    /* 무장의 내성 감소가 조건(집속 시 · 스킬 발동 중) 때문에 빠졌으면 빠졌다고 적는다 — 말없이 빠지면
       「무장 설명엔 있는데 왜 안 들어가지」 가 된다. */
    const wf = r.fa && r.fa.wf;
    if (wf && !wf.on) conds.push(['상대 내' + ATTR_KO[r.wp.attr] + ' −' + wf.pct + '% (' + (wf.cond === 'skill' ? '스킬 발동 중일 때만' : '집속했을 때만') + ')',
      wf.cond === 'skill' ? '무장 성능 변화 스킬(칩 · 모드)을 켜면 반영' : '지금 조건이 아니라 반영 안 함', '', 'off']);
    if (/ユニット貫通/.test(note)) conds.push(['관통', r.cutList.some(c => c.label === '관통 경감')
      ? '반영 — 상대의 관통 경감 파츠가 ④ 에' : '상대에게 관통 경감 파츠가 없어 바뀌는 것 없음', 'ユニット貫通', 'on']);
    if (/爆風/.test(note) && !/爆風なし/.test(note)) conds.push(['폭풍', r.cutList.some(c => c.label === '폭풍 경감')
      ? '반영 — 상대의 폭풍 경감 파츠가 ④ 에' : '상대에게 폭풍 경감 파츠가 없어 바뀌는 것 없음', '爆風', 'on']);
    if (/シールド(?:HP)?を?(?:無視|貫通)/.test(note)) conds.push(['실드 무시', '「실드로 막음」 을 켰을 때 실드 줄에 반영', '', 'on']);
    if (r.bands) conds.push(['대상 HP 구간 추가 피해', '반영 — 발마다 쌓아 셈', '', 'on']);
    else if (r.bandWhy) conds.push(['대상 HP 에 따른 추가 피해', '셈에 못 넣음 — 위 ※ 줄 참고', '', 'off']);
    if (r.fixed) conds.push(['고정 피해 ' + fmt(r.fixed), '반영 — ⑤ 에', '', 'on']);
    if (conds.length) {
      const cl = el('div', 'fx-conds');
      cl.append(el('div', 'fx-cap', '무장 원문의 조건'));
      for (const [name, how, ja, st] of conds) {
        const d = el('div', 'fx-cond ' + st);
        const nb = el('b', null, name);
        const hit = FX_COND_IC.find(([re]) => re.test(name));
        if (hit) ICON.prepend(nb, hit[1]);
        d.append(nb, el('span', null, how));
        if (ja) d.title = '원문: ' + ja;
        cl.append(d);
      }
      box.append(cl);
    }
    box.append(el('div', 'fx-foot', '전탄 명중으로 셈한다 · 국부 보정 · 명중률은 넣지 않는다.'));
    return box;
  }

  /** 체력 게이지 — k 발 맞은 뒤 남은 HP, 다음 한 발(빗금), 발마다 눈금. */
  /* tr — HP 조건 구간 셈의 실제 경로 { start(0~1), trail:[방아쇠마다 남은 비율], marks:[문턱 %] }.
     있으면 「한 발 = 같은 폭」 대신 그 경로를 그린다(구간마다 한 발 크기가 다르다). */
  function gauge(hp, per, k, shots, tr) {
    const g = el('div', 'dc-hp');
    const trail = tr && tr.trail && tr.trail.length ? tr.trail : null;
    const leftAt = i => trail ? (i === 0 ? tr.start : trail[Math.min(i, trail.length) - 1]) * hp : Math.max(0, hp - per * i);
    const left = Math.max(0, leftAt(k));
    const fill = el('div', 'fill'); fill.style.width = (hp ? left / hp * 100 : 100) + '%';
    g.append(fill);
    const nextLeft = trail ? (k < trail.length ? trail[k] * hp : 0) : left - per;
    if ((per > 0 || trail) && left > 0) {
      const nx = el('div', 'next');
      const w = Math.min(left - Math.max(0, nextLeft), left) / hp * 100;
      nx.style.left = (left / hp * 100 - w) + '%'; nx.style.width = w + '%';
      g.append(nx);
    }
    if ((per > 0 || trail) && shots && shots <= 60) {
      for (let i = 1; i < shots; i++) {
        const t = el('i', 'tick'); t.style.left = (leftAt(i) / hp * 100) + '%'; g.append(t);
      }
    }
    for (const m of (tr && tr.marks) || []) {   // HP 조건 스킬 문턱 — 여기서 켜지거나 꺼진다
      const mk = el('i', 'mark'); mk.style.left = m + '%'; mk.title = 'HP ' + m + '% — 스킬 문턱'; g.append(mk);
    }
    const tx = el('div', 'txt');
    tx.append(el('span', null, fmt(left) + ' / ' + fmt(hp)), el('span', null, hp ? Math.round(left / hp * 100) + '%' : ''));
    g.append(tx);
    return g;
  }

  /* ---------- 동작 ---------- */
  function keepEquippable(ms, wanted, stage) {
    const out = [];
    for (const p of wanted) if (C.checkEquip(p, ms, out, C.calcSlots(ms, out, stage, G.fullst)).ok) out.push(p);
    return out;
  }
  function setMs(side, ms, keepParts) {
    side.ms = ms; side.pickMs = false; side.mq = '';
    side.parts = keepParts ? keepEquippable(ms, side.parts, side.stage) : [];
    side.buffs.clear(); side.defs.clear();
    side.wKey = null; side.step = 1; side.pickParts = false; side.air = false;
    side.hp = 100;   // 기체가 바뀌면 만피에서 — 앞 기체의 HP 조건 문턱이 새 기체에 남지 않게
    side.corr = { shoot: null, melee: null };   // 기체가 바뀌면 손으로 넣은 보정은 풀린다
    if (!keepParts || !HOOK.altMode(ms)) side.form = 'normal';
    // 주무장을 기본으로 골라 둔다 — 고르기 전 빈 화면을 줄인다
    const first = weaponsOf(side)[0];
    if (first) { side.wKey = first.key; const m = first.modes.find(x => x.ok); side.mode = m ? m.k : 'nc'; }
    changed(side);
  }
  function loadBuilds() {
    try { return JSON.parse(localStorage.getItem('gbo2-offline-builds')) || []; } catch { return []; }
  }
  function applyBuild(side, bd) {
    const name = C.msRenamed(bd.ms);
    const ms = G.msData.find(m => m.MS名 === name);
    if (!ms) return;
    side.stage = bd.stage != null ? bd.stage : 6;
    const wanted = (bd.parts || []).map(n => allParts.find(p => p.name === n)).filter(Boolean);
    setMs(side, ms);
    side.parts = keepEquippable(ms, wanted, side.stage);
    /* 확장 스킬도 저장본에 들어 있다(앱 serialize 가 싣는다) — 파츠만 되살리고
       확장을 「없음」으로 두면 저장한 구성과 다른 수가 나온다.
       setMs **뒤에** 넣는다(setMs 가 쪽을 초기화한다). */
    side.exp = C.EXPANSION_SKILLS.includes(bd.expansion) ? bd.expansion : C.EXPANSION_NONE;
    side.expLv = Number(bd.expLevel) || C.MAX_EXPANSION_LEVEL;
    changed(side);
  }
  function changed(side) { renderSide(side); renderCenter(); }
  function renderAll() { renderSide(S.L); renderSide(S.R); renderCenter(); }

  /** 지금 편집 중인 기체를 왼쪽에 앉힌다 — **앱이 끼워 주는 것이 본판**이다.
   *  시안 때는 앱 상태(state)를 못 읽어 피탄 시뮬 제목줄에서 기체 이름을 훔쳐 왔는데,
   *  그 화면이 없어졌다(2026-10-13). 이름을 다른 데서 긁어 오는 길을 새로 만들지 않는다 —
   *  지어낸 값으로 왼쪽을 앉히면 **앱 구성과 다른 수**가 나오고, 그게 더 나쁘다.
   *  앱이 교체 지점을 안 끼웠으면 왼쪽을 비워 두고 사용자가 고르게 한다. */
  function seedDefault() { /* 앱(ui.js)이 use({ seed }) 로 끼운다 */ }

  /* 폰 「넓게 보기」는 768px 을 기기 폭으로 줄여 보여 준다 — 그대로 두면 이 창의 글자가 절반이 된다.
     viewport 를 바꾸면 앱이 resize 때 되돌리므로, 창에만 zoom 을 걸어 기기 폭만큼으로 키운다.
     안쪽 배치는 컨테이너 쿼리라 줄어든 창 폭(≈기기 폭)을 보고 폰 배치로 바뀐다. */
  function fitZoom() {
    if (!root) return;
    const wide = document.body.classList.contains('vm-wide');
    const dev = Number((window.screen || {}).width) || window.innerWidth;
    root.style.zoom = wide && dev < window.innerWidth ? String(+(window.innerWidth / dev).toFixed(4)) : '';
  }
  window.addEventListener('resize', () => { if (root && !root.hidden) fitZoom(); });

  function open(on) {
    if (!root) build();
    if (on) fitZoom();
    const modal = typeof root.showModal === 'function';
    root.hidden = !on;
    back.hidden = !on || modal;
    if (modal) {
      /* showModal 은 첫 단추(닫기)에 포커스를 준다 — 마우스로 열어도 닫기에 고리가 그려졌다.
         창 자체에 준다(tabIndex -1). Tab 을 누르면 그 다음부터 창 안 단추를 돈다. */
      if (on && !root.open) { root.showModal(); root.focus(); }
      else if (!on && root.open) root.close();
    }
    document.documentElement.style.overflow = on ? 'hidden' : '';
    if (on) { S.late = !!HOOK.lateMode(); HOOK.seed(S.L, setMs); renderAll(); }   // 열 때는 앱 화면의 체크를 이어받는다
  }

  function mountButton() {
    /* 상단바의 ⚖ 비교 옆에 둔다 — 전에는 🛡 피탄 시뮬 옆이었는데 그 단추가 없어졌다.
       못 찾으면 body 에 붙는데, 그러면 상단바 밖에 떠서 눌릴 자리가 이상해진다.
       그래서 topbar_check 의 MUST_REACH 가 #duelBtn 을 지킨다. */
    const ref = document.getElementById('compareBtn');
    const b = btn('btn-ghost', '대결', () => open(true));
    ICON.prepend(b, 'duel');
    b.id = 'duelBtn';
    b.title = '나와 상대를 좌우에 두고, 무장·사격 조건별로 서로의 체력이 얼마나 깎이는지 봅니다';
    if (ref && ref.parentNode) ref.parentNode.insertBefore(b, ref.nextSibling);
    else document.body.append(b);
  }

  /** 본 적용용 — 앱 안에서 간이판을 앱 함수로 바꾼다. 모르는 키는 무시한다. */
  function use(over) {
    for (const [k, f] of Object.entries(over || {})) if (k in HOOK && typeof f === 'function') HOOK[k] = f;
    if (root && !root.hidden) renderAll();
  }
  /** 스킬을 이름으로 「켠다」 — 칩을 누른 것과 같은 규칙(HP 조건 스킬이면 그 쪽 HP 를 문턱으로 옮기고, 직접 발동이면 켠다).
   *  검사 도구(duelgate)가 Set 에 이름을 넣던 것을 이걸로 바꿨다 — HP 조건 스킬은 이름만 넣으면 HP 100% 에서 안 켜진다. */
  function skillOn(side, name) {
    const g = gatedSkills(side).find(x => x.name === name)
      || buffSkills(side).filter(s => s.hpGate).map(s => ({ name: s.name, gate: s.hpGate })).find(x => x.name === name);
    if (g && !C.hpGateOn(g.gate, hpOf(side))) side.hp = C.hpGateTarget(g.gate);
    if (buffSkills(side).some(s => s.name === name)) side.buffs.add(name);
    else side.defs.add(name);
  }
  window.GBO2Duel = { open: () => open(true), close: () => open(false), use, state: S, attack, weaponsOf, skillOn };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountButton);
  else mountButton();
})();
