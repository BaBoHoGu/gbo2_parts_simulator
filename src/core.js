/* ------------------------------------------------------------------
 * GBO2 커스텀 파츠 시뮬레이터 — 계산 엔진
 * gbo2.jp 번들에서 추출한 계산 규칙을 그대로 이식한 것.
 * ------------------------------------------------------------------ */

const STAT_KEYS = [
  'hp', 'armorRange', 'armorBeam', 'armorMelee', 'shoot', 'meleeCorrection',
  'speed', 'highSpeedMovement', 'thruster', 'turnPerformanceGround', 'turnPerformanceSpace'
];

const STAT_LABEL = {
  hp: 'HP',
  armorRange: '내실탄 보정',
  armorBeam: '내빔 보정',
  armorMelee: '내격투 보정',
  shoot: '사격 보정',
  meleeCorrection: '격투 보정',
  speed: '스피드',
  highSpeedMovement: '고속이동',
  thruster: '슬러스터',
  turnPerformanceGround: '선회(지상)',
  turnPerformanceSpace: '선회(우주)'
};

const DEFAULT_LIMITS = {
  hp: Infinity, armorRange: 50, armorBeam: 50, armorMelee: 50,
  shoot: 100, meleeCorrection: 100, speed: 200,
  /* 고속이동 상한 250 (사용자 보고). 전에는 Infinity 라 **아무리 올려도 안 잘렸다** —
     소체 최댓값이 235 라 파츠를 얹으면 쉽게 넘는다. 확장 스킬이 더 올려 주는 몫은
     아래 확장 처리(limits[k] += v)가 그대로 얹으므로 여기서는 통상치만 둔다. */
  highSpeedMovement: 250, thruster: 100,
  turnPerformanceGround: Infinity, turnPerformanceSpace: Infinity
};

// MS 데이터의 상한 오버라이드 필드명
const LIMIT_FIELD = {
  hp: 'HP上限', armorRange: '耐実弾補正上限', armorBeam: '耐ビーム補正上限',
  armorMelee: '耐格闘補正上限', shoot: '射撃補正上限', meleeCorrection: '格闘補正上限',
  speed: 'スピード上限', highSpeedMovement: '高速移動上限', thruster: 'スラスター上限',
  turnPerformanceGround: '旋回_地上_通常時上限', turnPerformanceSpace: '旋回_宇宙_通常時上限'
};

// 파츠의 `<stat>ByLevel` 배열 필드명
const BY_LEVEL_FIELD = {
  hp: 'hpByLevel', shoot: 'shootByLevel', meleeCorrection: 'meleeCorrectionByLevel',
  armorRange: 'armorRangeByLevel', armorBeam: 'armorBeamByLevel', armorMelee: 'armorMeleeByLevel',
  thruster: 'thrusterByLevel', speed: 'speedByLevel', highSpeedMovement: 'highSpeedMovementByLevel',
  turnPerformanceGround: 'turnPerformanceGroundByLevel', turnPerformanceSpace: 'turnPerformanceSpaceByLevel'
};

// 강화리스트 effects 키 -> 스탯 키
const FULLST_EFFECT_MAP = {
  HP: 'hp', armor_range: 'armorRange', armor_beam: 'armorBeam', armor_melee: 'armorMelee',
  shoot: 'shoot', melee: 'meleeCorrection', speed: 'speed',
  highSpeedMovement: 'highSpeedMovement', thruster: 'thruster',
  turnPerformanceGround: 'turnPerformanceGround', turnPerformanceSpace: 'turnPerformanceSpace'
};

const PERCENT_FIELD = {
  hp: 'hp_percent', shoot: 'shoot_percent', meleeCorrection: 'meleeCorrection_percent',
  armorRange: 'armorRange_percent', armorBeam: 'armorBeam_percent', armorMelee: 'armorMelee_percent'
};

const ATTRIBUTES = ['汎用', '強襲', '支援'];
const CATEGORIES = ['防御', '攻撃', '移動', '補助', '特殊'];
const CATEGORY_ALL = '全て';            // 파츠 탭 "전체"
const EXPANSION_NONE = '拡張スキル無し'; // 확장 스킬 미선택
const CATEGORY_LABEL = { 防御: '방어', 攻撃: '공격', 移動: '이동', 補助: '보조', 特殊: '특수' };

const EXPANSION_SKILLS = [
  EXPANSION_NONE, '射撃補正拡張', '格闘補正拡張', '耐実弾補正拡張', '耐ビーム補正拡張',
  '耐格闘補正拡張', 'スラスター拡張', 'パーツ拡張[HP]', 'パーツ拡張[攻撃]',
  'パーツ拡張[装甲]', 'パーツ拡張[スラスター]', 'カスタムパーツ複合拡張α', 'MS戦複合拡張'
];

const EXPANSION_LABEL = {
  [EXPANSION_NONE]: '확장 스킬 없음',
  '射撃補正拡張': '사격보정 확장 (사격·상한 증가)',
  '格闘補正拡張': '격투보정 확장 (격투·상한 증가)',
  '耐実弾補正拡張': '내실탄 확장 (내실탄·상한 증가)',
  '耐ビーム補正拡張': '내빔 확장 (내빔·상한 증가)',
  '耐格闘補正拡張': '내격투 확장 (내격투·상한 증가)',
  'スラスター拡張': '슬러스터 확장 (슬러스터·고속이동·상한 증가)',
  'パーツ拡張[HP]': '파츠확장[HP] (방어/공격/특수 1개당 HP)',
  'パーツ拡張[攻撃]': '파츠확장[공격] (이동 1개당 사격·격투)',
  'パーツ拡張[装甲]': '파츠확장[장갑] (보조 1개당 내성)',
  'パーツ拡張[スラスター]': '파츠확장[슬러스터] (방어/보조/특수 1개당 슬러·고속)',
  'カスタムパーツ複合拡張α': '복합확장α (공격 1개당 HP·슬러·고속)',
  'MS戦複合拡張': 'MS전 복합확장 (전 보정·상한 증가)'
};

const MAX_EXPANSION_LEVEL = 5;

/**
 * 확장 스킬 LV1~LV5 효과 (atwiki「拡張スキル一覧表」기준).
 *   add   : 스탯 가산
 *   limit : 상한 증가
 *   per   : 해당 카테고리 파츠 1개당 가산
 * 시트에 없는 효과(실드HP, 리로드 단축, 리페어툴 회복량)는 수치 계산에 반영하지 않는다.
 */
const EXPANSION_LEVELS = {
  '射撃補正拡張': [4, 5, 7, 9, 12].map(v => ({ add: { shoot: v }, limit: { shoot: v } })),
  '格闘補正拡張': [5, 7, 9, 12, 15].map(v => ({ add: { meleeCorrection: v }, limit: { meleeCorrection: v } })),
  '耐実弾補正拡張': [[2, 2], [3, 3], [4, 4], [8, 6], [12, 10]]
    .map(([a, l]) => ({ add: { armorRange: a }, limit: { armorRange: l } })),
  '耐ビーム補正拡張': [[2, 2], [3, 3], [4, 4], [8, 6], [12, 10]]
    .map(([a, l]) => ({ add: { armorBeam: a }, limit: { armorBeam: l } })),
  '耐格闘補正拡張': [[2, 2], [3, 3], [4, 4], [8, 6], [12, 10]]
    .map(([a, l]) => ({ add: { armorMelee: a }, limit: { armorMelee: l } })),
  'スラスター拡張': [[4, 1], [6, 2], [8, 3], [12, 4], [20, 5]]
    .map(([t, h]) => ({ add: { thruster: t, highSpeedMovement: h }, limit: { thruster: t, highSpeedMovement: h } })),
  // 리페어툴 회복량은 앱이 다루지 않는 값이라 계산에는 안 들어가지만, 설명에서 빠뜨리면
  // 「이게 다인가」 하고 오해한다. 적어만 둔다(위키 6432).
  'MS戦複合拡張': [[1, 10], [2, 12], [3, 15], [4, 19], [5, 25]].map(([v, rp]) => ({
    add: { armorRange: v, armorBeam: v, armorMelee: v, shoot: v, meleeCorrection: v },
    limit: { armorRange: v, armorBeam: v, armorMelee: v, shoot: v, meleeCorrection: v },
    extra: { repairPct: rp }
  })),
  // 실드 HP 는 스탯(STAT_KEYS)이 아니라 무장 표의 값이라 per.add 에 못 넣는다
  // (zeroStats 에 칸이 없어 NaN 이 된다). perExtra 로 따로 실어 설명·계산이 같은 값을 본다.
  'パーツ拡張[HP]': [[50, 50], [100, 100], [200, 150], [300, 200], [400, 300]]
    .map(([hp, sh]) => ({ per: { cats: ['攻撃', '防御', '特殊'], add: { hp } }, perExtra: { shieldHp: sh } })),
  'パーツ拡張[攻撃]': [[1, 1], [2, 1], [2, 2], [3, 3], [4, 4]]
    .map(([m, s]) => ({ per: { cats: ['移動'], add: { meleeCorrection: m, shoot: s } } })),
  'パーツ拡張[装甲]': [[1, 1, 1], [2, 1, 1], [2, 1, 2], [2, 2, 2], [3, 3, 3]]
    .map(([r, b, m]) => ({ per: { cats: ['補助'], add: { armorRange: r, armorBeam: b, armorMelee: m } } })),
  'パーツ拡張[スラスター]': [[1, 1], [2, 1], [3, 1], [4, 1], [5, 2]]
    .map(([t, h]) => ({ per: { cats: ['防御', '補助', '特殊'], add: { thruster: t, highSpeedMovement: h } } })),
  // 리로드·OH 1% 단축은 레벨과 무관하게 같다(위키 6432). 계산은 damage.js 가 이미 하고
  // 있었는데 설명에만 빠져 있었다 — 같은 데이터에서 둘 다 나오게 여기 적는다.
  'カスタムパーツ複合拡張α': [[50, 1, 1], [100, 1, 1], [150, 1, 1], [200, 2, 1], [250, 2, 2]]
    .map(([hp, t, h]) => ({ per: { cats: ['攻撃'], add: { hp, thruster: t, highSpeedMovement: h } },
      perExtra: { reloadOhPct: 1 } }))
};

/**
 * 확장 스킬이 주는 **실드 HP** 보너스. 파츠확장[HP] 만 해당한다.
 *
 * 실드 HP 는 기체 스탯이 아니라 무장(실드) 쪽 값이라 calcStats 의 합산에 섞을 수 없다.
 * 그런데 무장 표·피탄 시뮬은 이 값을 써야 한다 — 그래서 여기 하나만 두고 화면들이 불러 쓴다.
 * (예전에는 아예 빠져 있어, 위키에 적힌 「シールドHPが300増加」 가 어디에도 반영되지 않았다)
 */
/** 확장 스킬 레벨을 표의 칸 번호(1~len)로. 1 이상 숫자면 그대로, 아니면(0·NaN·미지정) 최대 레벨.
 *  **정수로 자른다** — 공유 코드에 2.5 가 들어오면 def[1.5] 가 undefined 라 계산이 통째로
 *  멈췄다(2026-10-19 버그 탐색). 레벨 칸을 읽는 곳은 모두 이 함수를 지난다. */
function expLvOf(expLevel, len) {
  const n = Math.floor(Number(expLevel));
  return Math.min(Math.max(isFinite(n) && n >= 1 ? n : MAX_EXPANSION_LEVEL, 1), len);
}

function expansionShieldHp(expansion, expLevel, equipped) {
  const def = EXPANSION_LEVELS[expansion];
  if (!def) return 0;
  const lv = expLvOf(expLevel, def.length);
  const e = def[lv - 1];
  if (!e || !e.perExtra || !e.perExtra.shieldHp || !e.per) return 0;
  const cnt = (equipped || []).filter(p => p && e.per.cats.includes(p.category)).length;
  return cnt * e.perExtra.shieldHp;
}

/**
 * 내구 지표 — 이 속성 공격을 기준으로 「실제로 버티는 총량」. HP ÷ (1 − 내성/100).
 *
 * 화면(성능표·카드·비교)과 자동 구성이 **같은 자**를 써야 해서 여기 둔다.
 * 자동 구성에는 이 값이 특히 중요하다 — 내성은 선형이 아니라서, 40→41 보다 49→50 이
 * 훨씬 크다. 예전 점수는 Σ w·Δ스탯 이라 어디서 올리든 같게 쳐서 상한 근처에서
 * 잘못된 파츠를 골랐다(표본 12기 전부 손해, 평균 −4,869 실효 HP).
 */
const durabilityOf = (total, armorKey) =>
  Math.round((total.hp || 0) / (1 - Math.min(total[armorKey] || 0, 99) / 100));

/** 속성 → 내성 스탯 키. */
const ARMOR_KEY_OF = { solid: 'armorRange', beam: 'armorBeam', melee: 'armorMelee' };

/**
 * 장착 파츠의 % 피해 경감(被ダメージ軽減). 오버튠처럼 기체 LV 로 커지는 것은 스케일·상한 반영.
 *
 * durabilityOf 와 같은 이유로 여기 둔다 — 화면(내구 지표·피탄)과 자동 구성이 **같은 자**를
 * 써야 한다. 한때 화면에만 있어서, 자동 구성은 피해경감 파츠를 아예 못 보는데
 * 「왜 이 파츠?」 패널은 그 파츠에 기여도를 줬다(고른 이유와 적어 주는 이유가 어긋났다).
 */
function partDamageCuts(equipped, msLv) {
  const cuts = [];
  const ATTR = { '実弾': 'solid', 'ビーム': 'beam', '格闘': 'melee', '射撃': 'shoot' };
  for (const p of equipped) {
    const d = String((p && p.description) || '');
    for (const [ja, scope] of Object.entries(ATTR)) {
      const m = d.match(new RegExp(ja + '属性から受けるダメージ[をが]\\s*(\\d+)\\s*[%％]\\s*軽減'));
      if (!m) continue;
      let pct = Number(m[1]);
      const per = d.match(/機体LVが1上昇するごとに(?:さらに)?\s*(\d+)\s*[%％]/);   // 오버튠 LV 스케일
      const max = d.match(/最大上昇値は\s*(\d+)\s*[%％]/);
      if (per && max) pct = Math.min(pct + (Math.max(1, msLv) - 1) * Number(per[1]), Number(max[1]));
      if (pct > 0) cuts.push({ scope, pct });
    }
    // 조건 없는 전체 경감 (교육형 컴퓨터[특방]·신형완충재·사이코프레임 등)
    // 「機体HP[の/に]受けるダメージを N%軽減」·「敵から受けるダメージを N%軽減」.
    // (부위장갑 「機体HPへのダメージを」는 「受ける」가 없어 안 걸림 — 국부라 제외가 맞음)
    const all = d.match(/敵から受けるダメージを\s*(\d+)\s*[%％]\s*軽減/)
      || d.match(/機体HP[のに]受けるダメージを\s*(\d+)\s*[%％]\s*軽減/);
    if (all) cuts.push({ scope: 'all', pct: Number(all[1]) });
  }
  return cuts;
}

/**
 * 한 방의 크기로 경감률이 갈리는 파츠 — 衝撃分散装甲[耐実弾] (2026-10-30 신규):
 *   「実弾属性の兵装による攻撃を受けた際、一度の攻撃で受けるダメージが最大HPの3％以上の場合、
 *    そのダメージを10％軽減し、3％未満の場合は20％軽減する。なお、同時に複数のダメージを与える兵装の場合は、
 *    各ダメージに対して判定を行う。」
 * 고정 경감이 아니라 partDamageCuts 에 못 넣는다(그쪽 정규식에도 안 걸린다 — 「受けるダメージが最大HP」).
 * **한 방과 상대 최대 HP 를 둘 다 아는 셈(대결)만** 쓴다. 내구 지표·자동 구성은 한 방을 모른다.
 * 판정 대상 「受けるダメージ」 는 내성·다른 경감이 다 걸린 뒤 실제로 HP 에 들어가는 한 방으로 읽는다
 * (위키 파츠 페이지 8055 에 검증값 없음 — 2026-11-13 확인).
 * @returns {Array<{scope:string, thr:number, big:number, small:number}>}  thr 이상이면 big%, 미만이면 small% 경감
 */
function partHitCuts(equipped) {
  const out = [];
  const ATTR = { '実弾': 'solid', 'ビーム': 'beam', '格闘': 'melee' };
  for (const p of equipped || []) {
    const d = String((p && p.description) || '');
    const m = d.match(/(実弾|ビーム|格闘)属性の兵装による攻撃を受けた際[、,]?\s*一度の攻撃で受けるダメージが最大HPの\s*(\d+)\s*[%％]\s*以上の場合[、,]?\s*そのダメージを\s*(\d+)\s*[%％]\s*軽減し[、,]?\s*\d+\s*[%％]\s*未満の場合は\s*(\d+)\s*[%％]\s*軽減/);
    if (m) out.push({ scope: ATTR[m[1]], thr: Number(m[2]), big: Number(m[3]), small: Number(m[4]) });
  }
  return out;
}

/** 한 방(hit, 실효 HP 와 같은 자) 에 partHitCuts 를 건다. eff 는 맞는 쪽 실효 HP —
 *  「HP 로 들어가는 한 방 ÷ 최대 HP」 는 「hit ÷ eff」 와 같다(둘 다 같은 (1 − 내성) 을 곱한 값).
 *  @returns {{hit:number, used:Array<{thr,pct,big:boolean}>}} */
function applyHitCuts(hit, eff, hcs, attr) {
  let h = hit; const used = [];
  for (const c of hcs || []) {
    if (c.scope !== attr || !(eff > 0)) continue;
    const big = h / eff * 100 >= c.thr;
    const pct = big ? c.big : c.small;
    h = Math.floor(h * (1 - pct / 100));
    used.push({ thr: c.thr, pct, big });
  }
  return { hit: h, used };
}

/* ---------- HP 조건 스킬 (대결) ----------
 * 「機体HPが 50%以下 になった際、自動で発動」 처럼 **HP 를 보고 켜지는** 스킬이 원문 113건(以下) · 以上 9 · 未満 8 · 절대값 6.
 * 예전 대결은 HP 100% 에서 시작하며 이런 스킬을 손으로 켜게 해, 「HP 100% 인데 50% 이하 스킬이 켜진」
 * 있을 수 없는 상태를 셌다(2026-11-18 사용자 제안 → 「HP 가 근원, 스킬은 HP 를 따른다」 로 정리).
 *   hpGateOf  원문에서 첫 HP 문턱을 읽는다 — {op:'le'|'lt'|'ge'|'gt', pct} 또는 {op, abs}(절대값 — 판정 불가)
 *   hpGateOn  그 HP(%) 에서 켜졌는가 — 절대값·모름은 null
 *   hpPhaseSteps  맞는 쪽 HP 를 시작점에서 0 까지 따라가며 방아쇠마다 그때의 피해로 깎는다(구간이 갈리는 셈) */
const HP_GATE_RE = /(?:機体)?HPが?\s*([\d,]+)\s*([%％])?\s*(以下|未満|以上|を下回|を超え)/;
function hpGateOf(text) {
  const t = String(text || '');
  const m = HP_GATE_RE.exec(t);
  if (!m) return null;
  const v = Number(m[1].replace(/,/g, ''));
  let op = { '以下': 'le', '未満': 'lt', 'を下回': 'lt', '以上': 'ge', 'を超え': 'gt' }[m[3]];
  /* 「機体HPが80%未満になると…効果が無効となる」(チョバム・アーマー · 耐ビーム・コーティング) — 문턱 아래에서 **꺼지는** 꼴이다.
     첫 문턱만 읽으면 「80% 미만에서 켜짐」 으로 뒤집혀 읽혔다. 뒤에 「無効」 가 오면 켜지는 쪽(以上)으로 뒤집는다. */
  if ((op === 'lt' || op === 'le') && /^[^。/]{0,8}(?:になると|になった(?:際|場合|時))[^。]{0,40}無効/.test(t.slice(m.index + m[0].length))) op = op === 'lt' ? 'ge' : 'gt';
  return m[2] ? { op, pct: v } : { op, abs: v };
}
/* HP 문턱 바로 뒤에 **다른 조건**이 이어지는 꼴 — 「HP50%以下かつ高速移動を約1秒使用後」(램 어택) ·
   「HPが 50%以下 でカウンターが成立した場合」(레이즈 카운터 · 고성능 카운터 프로그램). HP 만으로 켜면 거짓이라 손으로 켠다.
   앱(방어 스킬)과 버프 추출기(find_buff_skills)가 이 한 줄을 같이 쓴다. */
const HP_AND_RE = /HP[^。/]{0,14}(?:以下|以上|未満)[^。/]{0,4}(?:かつ|で[^。/]{0,24}(?:成立|した場合|使用後|した際))/;
function hpGateOn(gate, pct) {
  if (!gate || gate.pct == null) return null;
  const v = gate.pct;
  return gate.op === 'le' ? pct <= v : gate.op === 'lt' ? pct < v : gate.op === 'ge' ? pct >= v : pct > v;
}
/** HP **만으로** 켜지는 문턱인가 — % 문턱이고, 한 방 크기(hitCond)·다른 동작(andCond) 조건이 같이 붙지 않은 것.
 *  그 밖의 것(절대값 「HP 1000 以上」 · 나노라미네이트 · 레이즈 카운터 …)은 HP 만 보고 켜면 거짓이라 손으로 켠다.
 *  대결과 파츠 화면이 이 한 줄을 같이 쓴다(2026-12-01 — 파츠 화면에도 「현재 HP」). */
function hpAutoGate(g) {
  return g && g.pct != null && !g.hitCond && !g.andCond ? g : null;
}
/**
 * 버프 스킬의 HP 문턱 — **그 기체 LV 의 원문 줄**에서 읽는다. rows = 이름이 같은 스킬 원문 줄들 [{msLv, eff, desc}].
 * 원문이 LV 마다 문턱을 바꾼다(데스티니 최대 가동(S) LV1 50% · LV2～ 80% 등). 「LV1～2」 는 끝(2)까지 읽는다.
 * 以下·未満 꼴만 돌려준다(버프는 낮은 HP 에서 켜진다). 못 읽으면 null — 부르는 쪽이 추출기의 hp 값으로 물러선다.
 */
function skillRowsHpGate(rows, lv) {
  const fits = t => {
    const m = String(t || '').match(/LV\s*(\d+)\s*([～~])?\s*(?:LV\s*)?(\d+)?/i);
    if (!m) return true;
    const from = +m[1], to = m[3] ? +m[3] : (m[2] ? 99 : from);
    return lv >= from && lv <= to;
  };
  for (const r of (rows || []).filter(r => fits(r.msLv)).reverse()) {
    const g = hpGateOf((r.eff || '') + ' / ' + (r.desc || ''));
    if (g && g.pct != null && (g.op === 'le' || g.op === 'lt')) return g;
  }
  return null;
}
/**
 * 시작 HP(%) 에서 0 까지를 **문턱마다 끊은 구간** — [{hi, lo, mid}] (% 단위, 높은 쪽부터).
 * 한 구간 안에서는 켜진 HP 조건 스킬이 같다 — 부르는 쪽이 mid 의 HP 로 그 구간의 셈을 한다.
 * 내구 지표처럼 HP 를 연속으로 다 쓰는 셈에 쓴다(방아쇠를 세는 hpPhaseSteps 의 연속판 — 둘 다 같은 문턱을 본다).
 */
function hpBands(startPct, gates) {
  const top = Math.min(100, Math.max(0, Number(startPct) || 0));
  if (!(top > 0)) return [];
  const cut = [...new Set((gates || []).filter(g => g && g.pct != null).map(g => g.pct))]
    .filter(v => v > 0 && v < top).sort((a, b) => b - a);
  const pts = [top, ...cut, 0], out = [];
  for (let i = 0; i < pts.length - 1; i++) out.push({ hi: pts[i], lo: pts[i + 1], mid: (pts[i] + pts[i + 1]) / 2 });
  return out;
}
/** 문턱을 만족시키는 가장 가까운 HP(%) — 「칩을 누르면 HP 를 그리로 옮긴다」 에 쓴다. 정수 %. */
function hpGateTarget(gate) {
  if (!gate || gate.pct == null) return null;
  return gate.op === 'le' ? gate.pct : gate.op === 'lt' ? gate.pct - 1 : 100;
}
/**
 * 맞는 쪽 HP 를 startFrac(0~1) 에서 0 까지 따라가며 방아쇠 수를 센다.
 *   dmgFracAt(f) 남은 HP 비율이 f 일 때 방아쇠 한 번이 깎는 비율(최대 HP 대비). 구간마다 다른 스킬·무장 구간 피해가 여기 담긴다.
 *   keyAt(f)     구간 이름(같으면 한 구간으로 묶어 보인다)
 * @returns {{n:number|null, trail:number[], segs:Array<{key, fromFrac, n}>}}  trail = 방아쇠마다 남은 비율
 */
function hpPhaseSteps({ startFrac, dmgFracAt, keyAt, maxN = 500 }) {
  let f = Math.min(1, Math.max(0, startFrac));
  const trail = [], segs = [];
  let n = 0;
  while (f > 1e-9 && n < maxN) {
    const d = dmgFracAt(f);
    if (!(d > 0)) return { n: null, trail, segs };
    const key = keyAt ? keyAt(f) : '';
    if (!segs.length || segs[segs.length - 1].key !== key) segs.push({ key, fromFrac: f, n: 0 });
    segs[segs.length - 1].n++;
    // 1 − 0.1×5 가 0.5000000000000001 이 되어 「50% 이하」 문턱을 한 발 늦게 넘었다 — 소수 끝을 맞춘다
    f = Math.round((f - d) * 1e9) / 1e9; n++;
    trail.push(Math.max(0, f));
  }
  return { n: f > 1e-9 ? null : n, trail, segs };
}

/* ---------- 방어 판넬 배리어 ----------
 * 핀 판넬［防御］ · 사이코 플레이트［防御］ · A·아머 DE［防御］ · 실드 판넬 x3［防御］ — 전수 12종(2026-11-16).
 * 위키 해설이 12종 모두 같은 말을 한다:
 *   · 「バリアは本体の装甲補正の影響を受けている」 — 배리어도 본체와 같은 내성·상성으로 맞는다.
 *     그래서 배리어 HP 는 본체 HP 와 같은 자(실효 HP)로 바꿔 잰다.
 *   · 「バリアのHPを超過する攻撃を受けてもその分のダメージは無視」 — 넘친 몫은 본체로 안 간다.
 *     단 연속 히트(照射)는 깨진 뒤 히트가 본체에 든다 → 히트 단위로 센다. 동시 발사는 한 공격째로 막는다.
 * 꼴은 둘 — HP 형(누적 HP 소진) · 문턱형(한 방이 N 이상일 때만 탄 1발 소모, 미만은 몇 번이고 무효).
 * 「사격만 막는가」 는 備考에 없어 data/barrier.override.json(위키 근거)이 w.barrier 로 붙인다.
 * 맞는 쪽 피해 경감 스킬·파츠가 배리어에도 걸리는지는 원문에 없어 **걸지 않는다**(내성·상성·배리어 −N% 만). */
/**
 * 함께 나가는 무장 묶음 — 방아쇠 하나에 다른 무장이 같이 나가는데, 위키 무장 표에는 따로 적힌 것.
 * 무장 표가 묶음 끝에 「동시 사격 도합」 을 붙인다(2026-12-08, 사용자가 범위를 정함: 아래 두 꼴만).
 *   ① 備考 「X で同時使用」 · 「X 内で同時使用」 → X 가 기준 무장(풀 아머 건담[타입 B] 일제 사격 · FA 인게이지[A플랜] ·
 *      F90[S타입] · 플린트의 [연동 사격])
 *   ② 備考 「…連動して自動発射」 + 이름 「Y（○○部分）」 → 같은 Y 의 다른 「（○○部分）」 이 기준(고트라탄 리미터 해제)
 * 넣지 않는 것: 「兵装「X」使用時に発射」(프리덤 — 기준 무장이 합계를 이미 든다), 격투에 붙어 나가는 것(F90I · 리젤 C형),
 * 「15秒間自機の攻撃行動とともに自動攻撃」 하는 [연동] 비트류(따로 켜 두는 무장).
 * @returns {Array<{lead:object, members:object[]}>} members 는 lead 를 뺀 것, 넘겨받은 순서
 */
function linkedFireGroups(weapons) {
  const list = (weapons || []).filter(Boolean);
  const nk = s => String(s || '').normalize('NFC').trim();
  const byName = new Map(list.map(w => [nk(w.name), w]));
  const leadOf = new Map();
  for (const w of list) {
    const segs = String((w.info && w.info['備考']) || '').split(/\s*\/\s*/);
    let lead = null;
    for (const s of segs) {
      const m = s.match(/^(.+?)(?:内)?で同時使用$/);
      if (m && byName.has(nk(m[1]))) { lead = byName.get(nk(m[1])); break; }
    }
    if (!lead && segs.some(s => /連動して自動発射/.test(s))) {
      const m = nk(w.name).match(/^(.+)（[^（）]+部分）$/);
      const sib = m ? list.filter(x => x !== w && nk(x.name).startsWith(m[1] + '（') && /部分）$/.test(nk(x.name))) : [];
      if (sib.length === 1) lead = sib[0];
    }
    if (lead && lead !== w) leadOf.set(w, lead);
  }
  const groups = [];
  for (const w of list) {
    if (leadOf.has(w) || ![...leadOf.values()].includes(w)) continue;
    groups.push({ lead: w, members: list.filter(x => leadOf.get(x) === w) });
  }
  return groups;
}

const BARRIER_HP_RE = /バリアのHP[：:]\s*(\d+)/;
const BARRIER_THR_RE = /(\d+)\s*以上のダメージを受けた時、弾数1発消費/;
function barrierOf(w) {
  if (!w) return null;
  const info = w.info || {};
  const note = String(info['備考'] || '');
  const hpM = BARRIER_HP_RE.exec(note), thM = BARRIER_THR_RE.exec(note);
  // 「バリアのHP：?000」 — 위키가 값을 못 잰 배리어(V2 어설트 버스터). 배리어이긴 하니 판정은 하되 발수는 안 센다
  const hpQ = /バリアのHP[：:]\s*[?？]/.test(note);
  if (!hpM && !thM && !hpQ) return null;
  const ov = w.barrier || null;
  if (ov && ov.none) return null;                   // 꼴만 닮았다 — 부위 실드 등(덧입력 표에 근거)
  const durM = note.match(/最長\s*([\d.]+)\s*秒持続/);
  const cutM = note.match(/展開中の被ダメージ\s*[－\-−]\s*(\d+)\s*[%％]/);
  const ammoM = String(info['OHまでの弾数'] || '').match(/(\d+)\s*発/);
  const modeM = note.match(/^\s*[＜<]([^＞>]+)[＞>]/);
  return {
    unknown: !ov,                                   // 덧입력 표에 없다 — 막는 범위를 모른다(셈하지 않는다)
    kind: hpM ? 'hp' : 'thr',
    hp: hpM ? Number(hpM[1]) : null,
    hpUnknown: !hpM && !thM,                        // 원문 「?000」 — 몇 발에 깨지는지 셀 수 없다
    front: !!(ov && ov.front),                      // 정면에만 펼친다 — 뒤·옆에서 맞으면 안 막는다
    thr: thM ? Number(thM[1]) : null,
    ammo: thM ? (ammoM ? Number(ammoM[1]) : 1) : null,
    blocks: ov ? ov.blocks : null,                  // 'shoot' | 'all'
    cut: cutM ? Number(cutM[1]) : ((ov && ov.cut) || 0),
    cutFrom: cutM ? 'note' : ((ov && ov.cut) ? 'wiki' : null),
    tackleBreaks: /タックルを受けたとき、弾数全弾消費/.test(note),
    dur: durM ? Number(durM[1]) : null,
    shrink: /被ダメージ時持続時間短縮/.test(note),
    form: modeM ? (/通常/.test(modeM[1]) ? 'normal' : 'transform') : null
  };
}
/** 이 공격을 배리어가 막는가. melee = 격투 무장, attr = 무장 속성(격투 속성 사격은 'melee'). */
function barrierBlocks(b, { melee, attr, tackle }) {
  if (!b || b.unknown) return false;
  if (tackle && (b.tackleBreaks || b.blocks === 'shoot')) return false;
  if (b.blocks === 'all') return true;
  return !melee && attr !== 'melee';
}
/**
 * 배리어를 깨고 본체를 격파하기까지의 방아쇠 수.
 *   bh    배리어가 받는 1히트(실효 HP 자 — 본체 hit 과 같은 단위, 맞는 쪽 경감 스킬 전 · 배리어 −N% 후)
 *   scale 실효 HP ÷ HP (문턱은 HP 로 들어가는 값으로 잰다)
 *   n 방아쇠당 히트 · hit 본체 1히트 · per 본체 방아쇠당(고정 피해 포함) · eff 본체 실효 HP
 *   unit  한 공격으로 묶이는 히트 수 — 1 은 히트마다(연속 발사·연속 히트), 동시 발사는 그 묶음 크기.
 *         「6発同時発射 x 3回攻撃」 은 6 이다: 6발 묶음이 세 번 — 배리어가 깨진 뒤 묶음은 본체로 간다.
 *         (예전 인자 volley:true 는 unit = n 과 같다 — 방아쇠 전체가 한 묶음)
 * @returns {{blocked, inf?, bhHp, absorbed, triggers, leftover, body, total}}
 */
function barrierShots(b, { blocked, bh, scale, n, hit, per, eff, volley, unit }) {
  const u = Math.max(1, Math.min(n || 1, unit || (volley ? n : 1)));
  const bhHp = scale > 0 ? Math.round(bh / scale) : bh;
  const bodyOf = left => {
    const rem = eff - left * hit;
    return rem <= 0 ? 0 : (per > 0 ? Math.ceil(rem / per) : null);
  };
  if (!blocked) { const body = bodyOf(0); return { blocked: false, bhHp, absorbed: 0, triggers: 0, leftover: 0, body, total: body }; }
  if (b.hpUnknown) return { blocked: true, hpUnknown: true, bhHp, absorbed: 0, triggers: null, leftover: 0, body: null, total: null };
  if (!(bh > 0) || !(n > 0)) return { blocked: true, bhHp, absorbed: 0, triggers: null, leftover: 0, body: null, total: null };
  let hits;
  if (b.kind === 'thr') {
    if (bhHp < b.thr) return { blocked: true, inf: true, bhHp, absorbed: 0, triggers: null, leftover: 0, body: null, total: null };
    // 문턱을 넘는 히트마다 탄 1발. 탄이 떨어진 히트가 속한 묶음까지는 막는다(동시 발사는 통째로 무효)
    hits = Math.ceil((b.ammo || 1) / u) * u;
  } else {
    const bEff = b.hp * scale;
    hits = Math.ceil(bEff / (bh * u)) * u;     // 깨뜨린 묶음까지 막고 넘친 몫은 버린다
  }
  const triggers = Math.ceil(hits / n);
  const leftover = triggers * n - hits;        // 깨진 뒤 그 방아쇠의 남은 히트 — 본체로 간다
  const body = bodyOf(leftover);
  return { blocked: true, bhHp, absorbed: hits, triggers, leftover, body, total: body == null ? null : triggers + body };
}

/* ---------- 슬러스터(부스트) ----------
 * 화면과 자동 구성이 같은 자를 쓰게 여기 둔다. 위키 83(전투 시스템) 실측표.
 * 초기소비·소비속도는 % 가 아니라 '스라값 그 자체'(절대값)다.
 *   「初期消費量はスラスター値そのもの（固定値）」「回復速度は全機固定で約5/s」
 * 열은 표준/강습/적성 셋뿐이라, 적성이 있으면 적성 · 없고 강습이면 강습 · 그 외 표준.
 */
const THRUSTER_TBL = {
  ground: { init: { std: 20, assault: 15, adapt: 19 }, rate: { std: 8, assault: 8, adapt: 7.6 } },
  space: { init: { std: 15, assault: 16, adapt: 12 }, rate: { std: 6.4, assault: 6.4, adapt: 4.0 } }
};
const THR_RECOVER = 5;                 // 스라값/초 — 전 기체 공통
const isTankMs = ms => /タンク|ヒルドルブ/.test(String((ms && ms.MS名) || ''));

/** 이 환경에서 쓸 표 열 (적성 → 강습 → 표준). */
const thrusterCol = (ms, env) => {
  const adapt = env === 'ground' ? ms['環境適正_地上'] : ms['環境適正_宇宙'];
  return adapt ? 'adapt' : (ms['属性'] === '強襲' ? 'assault' : 'std');
};

/** 장착 파츠의 슬러스터 효과(% 합). 회복·OH 단축·소비 경감. */
function thrusterPartFx(equipped) {
  let recover = 0, oh = 0, cutInit = 0, cutRate = 0;
  for (const p of equipped || []) {
    const d = String((p && p.description) || '').replace(/\\n/g, ' ');
    let m = d.match(/スラスターの回復速度が\s*(\d+)\s*[%％]\s*上昇/);
    if (m) recover += Number(m[1]);
    m = d.match(/スラスターオーバーヒート時の回復時間が\s*(\d+)\s*[%％]\s*短縮/);
    if (m) oh += Number(m[1]);
    // 「高速移動開始時と…消費量を N%軽減」은 초기소비까지, 「高速移動中の…」은 이동 중만
    m = d.match(/高速移動開始時[^。]*?スラスター消費量を\s*(\d+)\s*[%％]\s*軽減/);
    if (m) { cutInit += Number(m[1]); cutRate += Number(m[1]); }
    else {
      m = d.match(/高速移動中の[^。]*?スラスター消費量を\s*(\d+)\s*[%％]\s*軽減/);
      if (m) cutRate += Number(m[1]);
    }
  }
  return { recover, oh, cutInit, cutRate };
}

/**
 * 부스트 지속(초) — (스라값 − 초기소비) ÷ 소비속도. 탱크형은 소비속도가 위키 미확정이라 null.
 *
 * **슬러스터는 선형이다** — 한 포인트는 어디서나 1/소비속도 초다(내성처럼 분모에 안 들어간다).
 * 비선형인 곳은 그 옆이다: 부스트로 가는 **거리 = 고속이동 × 지속**, 곱이다.
 * 그래서 고속이동과 슬러스터를 따로 선형으로 더하면 둘이 서로를 값지게 만드는 몫을 못 본다.
 */
function boostSecFrom(ms, thrusterVal, fx, env) {
  if (!ms || !thrusterVal || isTankMs(ms)) return null;
  const t = THRUSTER_TBL[env];
  const col = thrusterCol(ms, env);
  const init = t.init[col] * (1 - (fx.cutInit || 0) / 100);
  const rate = t.rate[col] * (1 - (fx.cutRate || 0) / 100);
  if (!(thrusterVal > init) || !(rate > 0)) return null;
  return (thrusterVal - init) / rate;
}

/* 소비경감을 **미리 더해 둔 표**로 부르는 길을 따로 둔다 — 자동 구성은 평가마다
   파츠 설명을 훑을 수 없다(방어 축에서 그렇게 했다가 6.9초가 12.5초가 됐다).
   경감은 파츠별로 더해지므로(thrusterPartFx 가 합산) 미리 나눠 둘 수 있다. */
function boostSecOf(ms, thrusterVal, equipped, env) {
  return boostSecFrom(ms, thrusterVal, thrusterPartFx(equipped), env);
}

/** 무장 속성(solid/beam/melee)에 실제로 걸리는 피해 경감 배수. 경감은 **곱으로** 쌓인다. */
/** 이 경감이 지금 공격에 걸리는가. foeCat 은 때린 쪽 병과('汎用' 등) — 모르면(내구 지표 · 자동 구성) 비운다.
 *  c.foeCat(「強襲カテゴリからの…」 처럼 병과가 붙은 경감)은 그 병과일 때만 — **모르면 안 건다**(모르는 조건은 상시가 아니다). */
function cutApplies(c, attr, foeCat) {
  const kind = attr === 'melee' ? 'melee' : 'shoot';
  if (!(c.scope === 'all' || c.scope === kind || c.scope === attr)) return false;
  return !c.foeCat || (!!foeCat && c.foeCat.includes(foeCat));
}
function staggerDmgFactor(cuts, attr, foeCat) {
  let f = 1;
  for (const c of cuts) if (cutApplies(c, attr, foeCat)) f *= (1 - c.pct / 100);
  return f;
}

const MAX_PARTS = 8;

/* ------------------------------------------------------------------
 * 특수 파츠 규칙
 * 이름·설명문으로 분기하는 예외 규칙을 한곳에 모아 둔다.
 * (원본 번들 raw/app.js 의 판정식을 그대로 옮긴 것)
 * ------------------------------------------------------------------ */

/** 파츠·기체 이름에서 `_LVn` 접미사를 뗀 기본 이름. */
const partBase = name => (name || '').replace(/_LV\d+$/i, '').trim();

const hasText = (s, subs) => !!s && subs.some(x => s.includes(x));

/** 스피드·선회 상승 파츠와 배타인 파츠. */
const SPEED_TURN_EXCLUSIVE = ['運動性能強化機構', 'コンポジットモーター'];

/* 「なお、高速移動が上昇するパーツとの同時装備は行えない」 — **고속이동** 쪽 금지다.
   스피드·선회 금지와 다른 줄이라 여태 아무도 안 보고 있었다: CP 내장 특수 구조재와
   하로(V)가 같이 달렸다(사용자 보고). 하로는 고속이동 +3 이라 CP 쪽 규칙에 걸린다
   — 하로의 규칙은 「스피드」라서 반대 방향으로는 안 걸린다. **한쪽만 적어 둔 금지**다.
   이름으로 적는다(설명 정규식은 문구가 바뀌면 조용히 샌다). 대신 자가 설명에서
   다시 뽑아 대조하므로, 새 파츠가 생기면 그때 운다. */
const HIGHSPEED_EXCLUSIVE = ['CP内蔵特殊構造材'];

/* 「スピードが上昇するパーツとの同時装備は行えない」 — **스피드** 쪽 금지가 원문에 적힌 파츠(운동성능 강화 기구 ·
   컴포지트 모터는 「스피드 또는 선회」 라 위 SPEED_TURN_EXCLUSIVE 가 맡는다).
   예전엔 원본 번들대로 「스피드가 오르는 파츠끼리는 모두 금지」 였는데, 수수께끼의 전자 회로(스피드 +3)와
   고성능 주행 제어 기구(스피드 +5)는 **둘 다 금지 문구가 없고 인게임에서 같이 달린다**(2026-11-19 사용자 확인).
   그래서 「둘 중 하나라도 금지가 적혀 있을 때만」 막는다 — 고속이동 금지(HIGHSPEED_EXCLUSIVE)와 같은 꼴.
   이름으로 적고, movecap_check 가 설명에서 다시 뽑아 대조한다(새 파츠가 생기면 그때 운다). */
const SPEED_EXCLUSIVE = ['ハロ（V）', 'コネクティングシステム[汎用Ⅰ型]'];

/* 동시 장착 금지를 **안 받는** 파츠 — 상대 쪽에 금지가 적혀 있어도 같이 달린다.
   의문의 전자 회로: 2026-10-29 공식 문언 조정 「一部のカスタムパーツにある同時装備不可の制限を受けない」
   (위키 7967 備考 「スピード上昇系パーツとも同時装備可能」, gbo2.jp 판정식도 이 파츠를 뺀다). */
const EXCLUSION_FREE = ['謎の電子回路'];
const isExclusionFree = p => !!(p && p.name && EXCLUSION_FREE.some(n => p.name.includes(n)));

/** `カテゴリ特攻プログラム_<속성>` — 이름의 속성과 기체 속성이 같아야 장착 가능. */
const CATEGORY_PROGRAM = /^カテゴリ特攻プログラム_(.+)$/;

/**
 * 커넥팅 시스템 종류를 `<속성><로마숫자>` 로 정규화한다. (예: '強襲I', '支援II')
 * 데이터에 Ⅰ/I·Ⅱ/II 표기가 섞여 있어 한 번에 흡수한다.
 */
const connectingKind = name => {
  if (!name || !name.includes('コネクティングシステム')) return null;
  const m = name.replace(/Ⅰ/g, 'I').replace(/Ⅱ/g, 'II').match(/\[(汎用|強襲|支援)(I{1,2})型\]/);
  return m ? m[1] + m[2] : null;
};

/** 스피드를 올리는 커넥팅 시스템 (수치가 아닌 이름으로 판정). */
const CONNECT_RAISES_SPEED = ['強襲I', '汎用I'];

/** ハロ（V）: 기체 속성에 따라 평면 효과 위에 얹히는 추가 보너스 (원본 번들 로직). */
const HARO_V_BONUS = {
  '強襲': { highSpeedMovement: 3, thruster: 3, speed: 3 },
  '汎用': { hp: 1000 },
  '支援': { armorRange: 3, armorBeam: 3, armorMelee: 3 }
};

/** 레벨링크 시스템 — 파츠 설명 그대로:
 *    「機体と主兵装のLVが一致すると効果量が上昇し、LVが高いほど効果量も高くなる」
 *  즉 **기체 LV 와 주무장 LV 가 같을 때만** 아래 보너스가 붙고, 다르면 파츠 기본값뿐이다.
 *  (위키에 수치표가 없다. 여기 값은 공식 사이트 계산기에서 그대로 옮긴 것이고,
 *   그 계산기는 무장 LV = 기체 LV 를 전제해 **불일치 자체를 다루지 않는다**.
 *   불일치 때 기본값만 남는다는 것은 설명문을 곧이곧대로 읽은 것이다.)
 *  `stats` 는 스탯키→파츠필드. */
const LEVEL_LINK_RULES = {
  // 격투·사격은 기본값(+5)이 파츠 데이터(melee·shoot)에 들어 있다.
  '格闘': { stats: { meleeCorrection: 'melee' }, bonus: lv => lv * 2 + 1 },
  '射撃': { stats: { shoot: 'shoot' }, bonus: lv => lv * 2 + 1 },
  // 장갑만 다르다 — 파츠 데이터에 armor_* 가 아예 없고, 기본값 +2 가 예전 표
  // [4,5,6,7,8] 안에 접혀 있었다. 일치할 때만 보면 같은 값이라 여태 드러나지 않았지만,
  // 어긋났을 때 기본값만 남기려면 둘을 갈라 놔야 한다(안 그러면 2 가 아니라 0 이 된다).
  // 갈라 놓아도 일치할 때의 합은 그대로다: 2+[2,3,4,5,6] = [4,5,6,7,8].
  '装甲': {
    stats: { armorRange: 'armor_range', armorBeam: 'armor_beam', armorMelee: 'armor_melee' },
    base: 2,
    bonus: lv => [2, 3, 4, 5, 6][Math.min(lv - 1, 4)]
  }
};

/** 효과 중복 배타 판정에 쓰는 설명문 키워드. */
const RELOAD_TEXT = ['リロード', '兵装のオーバーヒート'];
// 「리로드를 줄이는 파츠와는 함께 못 단다」 고 설명에 직접 밝힌 파츠 (신규 파츠용)
const RELOAD_EXCLUSIVE_RE = /リロード時間を短縮できるパーツとは同時装備不可/;
// 위 배타의 '상대'를 고르는 규칙. RELOAD_TEXT 는 원본 판정식(대용량 보급 팩)용이라
// 「兵装のオーバーヒート」 까지 포함하는데, 그건 리로드가 아니다 —
// 그대로 쓰면 補助ジェネレーター(빔 OH 복귀 단축)·水中戦適正化装置 까지 막힌다.
// 탄약 강화 키트의 문구는 「リロード時間を短縮できるパーツ」 이므로 리로드 시간만 본다.
const RELOAD_TIME_RE = /リロード時間[^。]*?(?:短縮|上昇)/;
const ASL_TEXT = ['ASL', '兵装の集束時間'];
/* 「同一効果…のパーツとは同時装備不可」 의 **같은 효과** — 탄약 강화 키트의 「敵に与えた一部の状態異常の継続時間を20%増加」.
   위키 7888: 同時装備不可は、クイックローダー、大容量補給パック、イレギュラーDBL、試験型イレギュラーDBL、コネクティングシステム［支援Ⅱ型］.
   리로드 쪽(RELOAD_EXCLUSIVE_RE)만 읽어 DBL 둘이 함께 달렸다(사용자 보고 2026-10-28).
   특수 연소제는 「焼夷効果の継続時間」 이라 걸리지 않는다 — 위키도 「焼夷効果限定のため同時装備可能」. */
const STATUS_DUR_RE = /状態異常の継続時間/;
const SAME_EFFECT_RE = /同一効果[^。]*同時装備不可/;
const CONNECT_SUPPORT1 = 'コネクティングシステム[支援Ⅰ型]_LV1';

/* ---------- 기본 유틸 ---------- */

const zeroStats = () => STAT_KEYS.reduce((o, k) => (o[k] = 0, o), {});

function msLevel(name) {
  const m = name && name.match(/_LV(\d+)/i);
  return m ? Number(m[1]) : 1;
}

/**
 * 발동한 버프 스킬들(GBO2_SKILLS 의 LV 구간 값 목록) → calcStats 에 넘길 스탯 가산분. 없으면 null.
 * 앱(파츠 화면)과 대결이 **이 한 함수**를 쓴다 — 예전엔 두 벌이라 상한 상승을 앱은 더하고 대결은
 * 큰 것 하나만 썼다(2026-11-17 코드 정리 점검). 규칙은 앱의 것을 따른다:
 *   · 값은 스킬끼리 더한다(상한 상승 limitUp 도).
 *   · 사격/격투 보정 %(ZERO 시스템 등)는 % 를 다 더한 뒤 스킬을 뺀 총보정(bare)에 곱해 한 번 반올림한다.
 * bare 는 객체이거나 그것을 돌려주는 함수(% 스킬이 있을 때만 부른다 — 스탯 계산을 아끼려고).
 */
function skillStatBonusOf(effects, bare) {
  const list = (effects || []).filter(Boolean);
  if (!list.length) return null;
  const s = k => list.reduce((a, e) => a + (Number(e[k]) || 0), 0);
  let shoot = s('shoot'), melee = s('melee');
  const shootPct = s('shootPct'), meleePct = s('meleePct');
  let pctShoot = 0, pctMelee = 0;
  if (shootPct || meleePct) {
    const b = (typeof bare === 'function' ? bare() : bare) || {};
    pctShoot = Math.round((b.shoot || 0) * shootPct / 100);
    pctMelee = Math.round((b.meleeCorrection || 0) * meleePct / 100);
    shoot += pctShoot; melee += pctMelee;
  }
  const out = {};
  /* % 로 오른 몫(ZERO 시스템)만 따로 적어 둔다 — calcStats 가 「특수 강화 장치」 같은 % 파츠를 곱할 때 **이 몫만** 뺀다.
     고정값 스킬(EXAM 「사격 +N」 등)은 파츠 % 를 받는다(사용자 확인 2026-12-01 — 「ZERO 시스템 수치만 반영 안 된다」). */
  if (pctShoot || pctMelee) out.fromPct = { shoot: pctShoot, meleeCorrection: pctMelee };
  if (shoot) out.shoot = shoot;
  if (melee) out.meleeCorrection = melee;
  for (const [from, to] of [['armorRange', 'armorRange'], ['armorBeam', 'armorBeam'], ['armorMelee', 'armorMelee'],
    ['speed', 'speed'], ['hispeed', 'highSpeedMovement'], ['thruster', 'thruster'], ['hpUp', 'hp']]) {
    const v = s(from);
    if (v) out[to] = v;
  }
  const turn = s('turn');
  if (turn) { out.turnPerformanceGround = turn; out.turnPerformanceSpace = turn; }
  if (!Object.keys(out).length) return null;
  // ZERO 시스템 등은 발동 중 사격·격투 **상한**도 올린다(파츠로 상한 근처까지 올린 구성에서 차이가 난다)
  const limitUp = s('limitUp');
  if (limitUp) out.limit = { shoot: limitUp, meleeCorrection: limitUp };
  return out;
}

/**
 * 변형/변신 시에만 쓰는 소체 값. 절대값이라 통상치를 대체한다.
 * 원본 시뮬레이터는 이 필드를 읽지 않아 대조할 기준이 없다 — 위키 수치표를 근거로 한다.
 * 파츠·강화·확장 보정은 통상시와 똑같이 이 값 위에 얹힌다.
 */
const TRANSFORM_FIELD = {
  speed: 'スピード_変形時',
  highSpeedMovement: '高速移動_変形時',
  turnPerformanceGround: '旋回_地上_変形時',
  turnPerformanceSpace: '旋回_宇宙_変形時',
  shoot: '射撃補正_変身時',
  meleeCorrection: '格闘補正_変身時'
};

/** 변형 시 수치가 따로 있는 기체인가. */
const hasTransform = ms =>
  !!ms && (Object.values(TRANSFORM_FIELD).some(f => ms[f] != null) || ms['旋回_変形時'] != null);

function getBaseStats(ms, form) {
  if (!ms) return zeroStats();
  const base = baseStatsNormal(ms);
  if (form !== 'transform') return base;

  // 지상·우주 구분 없이 하나로 주는 기체가 있어 먼저 깔고, 개별 값이 있으면 덮어쓴다
  if (ms['旋回_変形時'] != null) {
    const v = Number(ms['旋回_変形時']);
    if (!isNaN(v)) { base.turnPerformanceGround = v; base.turnPerformanceSpace = v; }
  }
  for (const [key, field] of Object.entries(TRANSFORM_FIELD)) {
    if (ms[field] == null) continue;
    // 숫자가 아니면 통상치를 그대로 쓴다 — NaN 을 넣으면 합계가 통째로 NaN 이 되어
    // 화면에 「NaN」 이 찍힌다. 값을 모르는 것과 0 은 다르다.
    const v = Number(ms[field]);
    if (!isNaN(v)) base[key] = v;
  }
  // 変形 스탯이 없는 「시스템 발동(트랜잠) 등」 모드 — override 로 넣은 절대값으로 갈아끼운다.
  const alt = ms._altMode;
  if (alt) for (const k of STAT_KEYS) if (typeof alt[k] === 'number') base[k] = alt[k];
  return base;
}

function baseStatsNormal(ms) {
  return {
    hp: Number(ms.HP || 0),
    armorRange: Number(ms.耐実弾補正 || 0),
    armorBeam: Number(ms.耐ビーム補正 || 0),
    armorMelee: Number(ms.耐格闘補正 || 0),
    shoot: Number(ms.射撃補正 || 0),
    meleeCorrection: Number(ms.格闘補正 || 0),
    speed: Number(ms.スピード || 0),
    highSpeedMovement: Number(ms.高速移動 || 0),
    thruster: Number(ms.スラスター || 0),
    turnPerformanceGround: Number(ms.旋回_地上_通常時 || 0),
    turnPerformanceSpace: Number(ms.旋回_宇宙_通常時 || 0)
  };
}

function initializeLimits(ms) {
  const limits = { ...DEFAULT_LIMITS };
  const flags = {};
  for (const key of STAT_KEYS) {
    const field = LIMIT_FIELD[key];
    const raw = ms[field];
    if (raw === undefined || raw === null) continue;
    /* 빈 문자열을 거른다. Number('') 는 0 이라, 상한이 빈 칸으로 들어오면
       그 스탯이 **0 으로 깎인다** — 화면에 HP 0 이 뜨는 꼴이다.
       지금 데이터에는 없지만(전수 0건), 미러가 한 번 비워 보내면 바로 난다. */
    if (typeof raw === 'string' && raw.trim() === '') continue;
    const n = Number(raw);
    if (!isNaN(n)) { limits[key] = n; flags[key] = true; }
  }
  return { currentLimits: limits, limitChangedFlags: flags };
}

/** 강화리스트 단계에 따라 실제로 적용되는 항목만 남긴다. */
function activeFullst(ms, stage) {
  if (!stage || !Array.isArray(ms.fullst)) return [];
  return stage === 4 ? ms.fullst.slice(0, 4) : ms.fullst;
}

/* ---------- 슬롯 ---------- */

function calcSlots(ms, equipped, stage, fullstDefs) {
  if (!ms) return { close: 0, mid: 0, long: 0, maxClose: 0, maxMid: 0, maxLong: 0 };
  let close = 0, mid = 0, long = 0;
  for (const p of equipped) {
    close += Number(p.close || 0);
    mid += Number(p.mid || 0);
    long += Number(p.long || 0);
  }
  const baseClose = Number(ms.近スロット || 0);
  const baseMid = Number(ms.中スロット || 0);
  const baseLong = Number(ms.遠スロット || 0);

  // 원본(gbo2.jp)은 슬롯 보너스만은 단계(4/6)와 무관하게 강화리스트 "전체"를 더한다.
  // (스탯은 4단계에서 앞 4개만 — activeFullst) 그래서 슬롯 강화가 5·6번째 항목에 들어간
  // ギャプランTR-5_LV4·バウンド・ドック_LV2 는 4단계에서도 파츠칸이 늘어난다.
  const add = { close: 0, mid: 0, long: 0 };
  const slotEntries = stage && Array.isArray(ms.fullst) ? ms.fullst : [];
  for (const entry of slotEntries) {
    const def = fullstDefs.find(d => d.name === entry.name);
    // calcStats 와 동일하게 숫자로 비교한다(문자열 레벨이 섞여도 어긋나지 않게).
    const eff = def && def.levels.find(l => Number(l.level) === Number(entry.level))?.effects;
    if (!eff) continue;
    if (typeof eff.近スロット === 'number') add.close += eff.近スロット;
    if (typeof eff.中スロット === 'number') add.mid += eff.中スロット;
    if (typeof eff.遠スロット === 'number') add.long += eff.遠スロット;
  }
  return {
    close, mid, long,
    baseClose, baseMid, baseLong,
    maxClose: baseClose + add.close,
    maxMid: baseMid + add.mid,
    maxLong: baseLong + add.long,
    additionalSlots: add
  };
}

/* ---------- 스탯 계산 ---------- */

/**
 * @param {object} ms          기체
 * @param {object[]} equipped  장착 파츠
 * @param {0|4|6} stage        강화리스트 단계
 * @param {string} expansion   확장 스킬명
 * @param {object} partsByCat  { 防御:[], 攻撃:[], ... }
 * @param {object[]} fullstDefs 강화리스트 정의
 * @param {number} [expLevel]  확장 스킬 레벨 1~5 (생략 시 최대치)
 * @param {'normal'|'transform'} [form] 변형 시 수치로 볼지 (기본 통상)
 * @param {object} [skill] 기체 스킬 발동분 { shoot, meleeCorrection, ... } — 상한은 그대로 적용된다
 */
/**
 * @param {number|null} [weaponLv]  주무장 LV. 안 넘기면 기체 LV 와 같다고 본다 —
 *   예전 호출부(저장 구성·비교·최적화·원본 대조)는 이 값을 모르고, 게임에서도
 *   기본이 일치이므로 그 자리에서는 지금까지와 **한 글자도 달라지지 않는다**.
 */
/* ───────── 때가 되면 **바뀌는** 파츠 ─────────
   「작전 개시로부터 4분 경과하면, … 효과로 바뀐다」 — **바뀌는** 것이지 더해지는 것이 아니다.
   그런데 자료(parts.json)는 두 효과를 한 파츠에 다 싣고 있어서, 그대로 더하면 한 장이
   두 장 몫을 한다. 실제로 자동 구성이 표본 18기 **전부**에서 이 파츠를 골랐다(사용자 보고).

   자료는 생성물이라 고칠 수 없다. 여기서 **어느 쪽을 쓸지 골라** 나머지를 뗀다.
   lateMode 가 거짓이면 초반(이동), 참이면 4분 뒤(보정)다 — 기본은 거짓이라
   이 값을 안 넘기는 옛 호출부는 초반 효과로 돈다.

   새로 생기면 여기에만 적으면 된다 — 화면도 자동 구성도 이 표를 본다. */
const MODE_PARTS = {
  '謎の電子回路_LV1': {
    label: '4분 경과',
    early: ['speed', 'turnPerformanceGround', 'turnPerformanceSpace', 'highSpeedMovement'],
    late: ['shoot', 'melee']
  },
  /* 교육형 컴퓨터 — 「4분 경과하면 효과가 상승」(2026-10-20). 원문 설명엔 상승 폭이 없고
     위키 상세 페이지 備考 의 실측값이다: 기본 3→8% · [特射] 4→8%(주는·받는 둘 다, 사용자 확인) ·
     [特格] 주는 5→8% · 받는 7→13%. 피해 % 파서(damage.js)와 경감 파서(partDamageCuts)는
     **설명을 읽으므로** 4분 뒤에는 설명의 수치를 바꿔 넘긴다(lateDesc). 치환이 하나라도 안 걸리면
     원문이 바뀐 것이라 edu_late_check 가 운다.
     [特防] 의 4분 뒤 효과는 「자기가 경직 중일 때만」 이라 상시 수치가 아니다 — 넣지 않고
     「계산 안 함」(UNMODELLED_FX)으로 밝힌다. */
  '教育型コンピューター_LV1': {
    label: '4분 경과', early: [], late: [],
    lateDesc: [['ダメージを3%増加', 'ダメージを8%増加'], ['ダメージを3%軽減', 'ダメージを8%軽減']]
  },
  '教育型コンピューター[特射]_LV1': {
    label: '4분 경과', early: [], late: [],
    lateDesc: [['ダメージを4%増加', 'ダメージを8%増加'], ['ダメージを4%軽減', 'ダメージを8%軽減']]
  },
  '教育型コンピューター[特格]_LV1': {
    label: '4분 경과', early: [], late: [],
    lateDesc: [['ダメージを5%増加', 'ダメージを8%増加'], ['ダメージを7%軽減', 'ダメージを13%軽減']]
  }
};

/** 때가 되면 바뀌는 파츠를 **지금 쓰는 쪽만** 남긴 사본으로. 아니면 원래 것 그대로. */
function applyPartMode(p, lateOn) {
  const m = p && MODE_PARTS[p.name];
  if (!m) return p;
  const drop = lateOn ? m.early : m.late;
  const q = { ...p };
  for (const k of drop) delete q[k];
  if (lateOn && m.lateDesc) {
    let d = String(q.description || '');
    for (const [from, to] of m.lateDesc) d = d.split(from).join(to);
    q.description = d;
  }
  return q;
}

/** 장착 목록 전체를 지금 시점(초반 / 4분 뒤)의 사본으로. 피해 % · 경감을 읽는 곳은 이것을 거친다 —
 *  스탯(calcStats)만 시점을 따르고 피해 쪽이 안 따르면, 교육형의 4분 뒤 값이 체크를 켜도 안 들어간다. */
const partsAt = (equipped, lateOn) => (equipped || []).map(p => applyPartMode(p, lateOn));

function calcStats(ms, equipped, stage, expansion, partsByCat, fullstDefs, expLevel, form, skill, weaponLv, lateMode) {
  if (!ms) {
    const z = zeroStats();
    return {
      base: z, partBonus: { ...z }, fullStrengthenBonus: { ...z }, expansionBonus: { ...z },
      skillBonus: { ...z }, total: { ...z }, rawTotal: { ...z },
      currentLimits: { ...DEFAULT_LIMITS, flags: {} },
      fullStrengthenSlotBonus: { close: 0, medium: 0, long: 0 }, isModified: { ...z }
    };
  }

  const base = getBaseStats(ms, form);
  const partBonus = zeroStats();
  const fullStrengthenBonus = zeroStats();
  const expansionBonus = zeroStats();
  // 기체 스킬(바이오센서·사이코프레임 공진 등) 발동분. 파츠·확장과 같이 상한 안에서 더한다.
  // 단 ZERO 시스템처럼 스킬이 상한 자체를 올리기도 해(skill.limit), 그 경우는 상한을 함께 올린다.
  const skillBonus = zeroStats();
  for (const [k, v] of Object.entries(skill || {})) {
    if (skillBonus.hasOwnProperty(k) && typeof v === 'number') skillBonus[k] += v;
  }
  const partLimitBonus = zeroStats();
  const slotBonus = { close: 0, medium: 0, long: 0 };
  const { currentLimits: limits, limitChangedFlags: flags } = initializeLimits(ms);
  if (skill && skill.limit) {
    for (const [k, v] of Object.entries(skill.limit)) {
      if (limits.hasOwnProperty(k) && typeof v === 'number' && !isNaN(v)) { limits[k] += v; flags[k] = true; }
    }
  }
  const level = msLevel(ms.MS名);
  const attribute = ms.属性 || ms.カテゴリ || ms.category;

  /* --- 파츠 보너스 --- */
  for (const p0 of equipped) {
    // 때가 되면 바뀌는 파츠는 **지금 쓰는 쪽만** 남겨 쓴다 (MODE_PARTS)
    const p = applyPartMode(p0, lateMode);
    // 코넥팅 시스템 [강습Ⅰ/Ⅱ형]: 속성이 강습일 때만 붙는 추가 효과가 있다
    const connect = connectingKind(p.name);
    if (connect === '強襲I') {
      partBonus.meleeCorrection += p.melee || 0;
      partBonus.armorMelee += p.armor_melee || 0;
      if (attribute === '強襲') partBonus.speed += p.speed || 0;
      continue;
    }
    if (connect === '強襲II') {
      partBonus.shoot += p.shoot || 0;
      partBonus.armorRange += p.armor_range || p.rangeDefense || 0;
      partBonus.armorBeam += p.armor_beam || p.beamDefense || 0;
      if (attribute === '強襲') partBonus.highSpeedMovement += p.highSpeedMovement || 0;
      continue;
    }

    // 레벨링크 시스템: 기체 LV 와 주무장 LV 가 **같을 때만** 보너스가 붙는다.
    // 파츠 칸이 맞아서 달아 두기만 한 경우(무장 LV 가 낮은 경우)는 기본값뿐이다.
    const link = p.name.match(/^レベルリンクシステム\[(.+)\]_LV1$/);
    const linkRule = link && LEVEL_LINK_RULES[link[1]];
    if (linkRule) {
      const linked = weaponLv == null || Number(weaponLv) === level;
      const bonus = linked ? linkRule.bonus(level || 1) : 0;
      for (const [key, field] of Object.entries(linkRule.stats)) {
        const flat = typeof p[field] === 'number' ? p[field] : (linkRule.base || 0);
        partBonus[key] += flat + bonus;
      }
      continue;
    }

    // ハロ（V）: 평면 효과에 더해 기체 속성별 추가 보너스가 붙는다 (continue 하지 않고 아래 평면값도 그대로 적용)
    if (p.name.includes('ハロ（V）')) {
      const b = HARO_V_BONUS[attribute];
      if (b) for (const [k, v] of Object.entries(b)) partBonus[k] += v;
    }

    // 기체 LV 스케일 파츠
    for (const [key, field] of Object.entries(BY_LEVEL_FIELD)) {
      if (Array.isArray(p[field])) {
        const v = p[field][Math.min(level, p[field].length) - 1];
        if (typeof v === 'number') partBonus[key] += v;
      }
    }

    // 강화 단계별 효과값 (_4 / _full).
    // 반환값 true = 처리 완료(또는 ByLevel 파츠라 건너뜀), false = 대체 필드로 넘어감.
    const staged = (key, plain, k4, kFull) => {
      if (Array.isArray(p[BY_LEVEL_FIELD[key]])) return true;
      if (stage === 6 && typeof p[kFull] === 'number') partBonus[key] += p[kFull];
      else if (stage === 4 && typeof p[k4] === 'number') partBonus[key] += p[k4];
      else if (typeof p[plain] === 'number') partBonus[key] += p[plain];
      else return false;
      return true;
    };
    staged('hp', 'hp', 'hp_4', 'hp_full');
    staged('shoot', 'shoot', 'shoot_4', 'shoot_full');
    staged('meleeCorrection', 'melee', 'melee_4', 'melee_full');
    if (!staged('armorRange', 'armor_range', 'armor_range_4', 'armor_range_full')
      && typeof p.shootDefense === 'number') partBonus.armorRange += p.shootDefense;
    if (!staged('armorBeam', 'armor_beam', 'armor_beam_4', 'armor_beam_full')
      && typeof p.beamDefense === 'number') partBonus.armorBeam += p.beamDefense;
    if (!staged('armorMelee', 'armor_melee', 'armor_melee_4', 'armor_melee_full')
      && typeof p.meleeDefense === 'number') partBonus.armorMelee += p.meleeDefense;

    if (!Array.isArray(p.thrusterByLevel) && typeof p.thruster === 'number') partBonus.thruster += p.thruster;
    if (!Array.isArray(p.speedByLevel) && typeof p.speed === 'number') partBonus.speed += p.speed;
    if (!Array.isArray(p.highSpeedMovementByLevel) && typeof p.highSpeedMovement === 'number') {
      partBonus.highSpeedMovement += p.highSpeedMovement;
    }
    if (typeof p.turnPerformanceGround === 'number') partBonus.turnPerformanceGround += p.turnPerformanceGround;
    if (typeof p.turnPerformanceSpace === 'number') partBonus.turnPerformanceSpace += p.turnPerformanceSpace;

    if (p.limitIncreases && typeof p.limitIncreases === 'object') {
      for (const k of Object.keys(p.limitIncreases)) {
        const v = p.limitIncreases[k];
        if (partLimitBonus.hasOwnProperty(k) && typeof v === 'number' && !isNaN(v)) partLimitBonus[k] += v;
      }
    }
  }

  for (const k of STAT_KEYS) {
    if (partLimitBonus[k] > 0) { limits[k] += partLimitBonus[k]; flags[k] = true; }
  }

  /* --- 강화리스트 --- */
  for (const entry of activeFullst(ms, stage)) {
    const def = fullstDefs.find(d => d.name === entry.name);
    if (!def || !Array.isArray(def.levels)) continue;
    const lv = def.levels.find(l => Number(l.level) === Number(entry.level));
    if (!lv) continue;
    for (const [effKey, raw] of Object.entries(lv.effects)) {
      if (typeof raw !== 'number' || isNaN(raw)) continue;
      if (effKey === '近スロット') { slotBonus.close += raw; continue; }
      if (effKey === '中スロット') { slotBonus.medium += raw; continue; }
      if (effKey === '遠スロット') { slotBonus.long += raw; continue; }
      const key = FULLST_EFFECT_MAP[effKey];
      if (key) fullStrengthenBonus[key] += raw;
    }
    if (lv.effects.limitIncreases && typeof lv.effects.limitIncreases === 'object') {
      for (const [k, v] of Object.entries(lv.effects.limitIncreases)) {
        if (limits.hasOwnProperty(k) && typeof v === 'number' && !isNaN(v)) { limits[k] += v; flags[k] = true; }
      }
    }
  }

  /* --- 확장 스킬 --- */
  const countIn = (...cats) => {
    const pool = cats.flatMap(c => partsByCat[c] || []);
    return equipped.filter(e => pool.some(p => p.name === e.name)).length;
  };
  const expDef = EXPANSION_LEVELS[expansion];
  if (expDef) {
    const lv = expLvOf(expLevel, expDef.length);
    const e = expDef[lv - 1];
    if (e.add) {
      for (const [k, v] of Object.entries(e.add)) expansionBonus[k] += v;
    }
    if (e.limit) {
      for (const [k, v] of Object.entries(e.limit)) { limits[k] += v; flags[k] = true; }
    }
    if (e.per) {
      const n = countIn(...e.per.cats);
      for (const [k, v] of Object.entries(e.per.add)) expansionBonus[k] += n * v;
    }
  }

  /* --- 합산 및 상한 적용 --- */
  const total = {}, rawTotal = {}, isModified = {};
  for (const k of STAT_KEYS) {
    const raw = (base[k] || 0) + (partBonus[k] || 0) + (fullStrengthenBonus[k] || 0)
      + (expansionBonus[k] || 0) + (skillBonus[k] || 0);
    rawTotal[k] = raw;
    const cap = limits[k] == null ? Infinity : limits[k];
    total[k] = cap !== Infinity ? Math.min(raw, cap) : raw;
    isModified[k] = base[k] !== total[k] || partBonus[k] !== 0 || fullStrengthenBonus[k] !== 0
      || expansionBonus[k] !== 0 || skillBonus[k] !== 0;
    if (total[k] === 0 && partBonus[k] === 0 && fullStrengthenBonus[k] === 0 && expansionBonus[k] === 0) {
      isModified[k] = false;
    }
  }

  // % 증가 파츠는 상한 적용 전 합계에 곱해진 뒤 다시 상한을 적용한다.
  //
  // 다만 **% 로 오른 스킬 몫(skillBonus.fromPct — ZERO 시스템)만** 빼고 곱한다. ZERO 시스템은 「발동 전 수치의 15%」 라
  // 그 '발동 전 수치'가 이미 파츠 % 를 먹은 값이고, 결과에 파츠 % 를 또 곱하면 이중 적용이 된다
  // (윙건담제로 + 특수강화장치[Type-β]: 67 → 79 로 나오던 것이 정상은 77).
  // 고정값 스킬(EXAM 「사격 +N」 등)은 파츠 % 를 받는다 — 예전엔 스킬 몫을 통째로 빼서 그 몫이 20% 를 못 받았다
  // (사용자 확인 2026-12-01 「ZERO 시스템 수치만 해당 파츠에 반영이 안 된다」).
  for (const [key, field] of Object.entries(PERCENT_FIELD)) {
    const pct = equipped.reduce((s, p) => s + (typeof p[field] === 'number' ? p[field] : 0), 0);
    if (pct <= 0) continue;
    const sk = (skill && skill.fromPct && skill.fromPct[key]) || 0;   // skillBonus 는 수치 칸만 옮겨 담아 fromPct 가 없다 — 넘겨받은 skill 에서
    const before = rawTotal[key] - sk;
    const after = Math.floor(before * (1 + pct / 100));
    partBonus[key] += after - before;
    rawTotal[key] = after + sk;
    total[key] = Math.min(rawTotal[key], limits[key] ?? Infinity);
    isModified[key] = true;
  }

  limits.flags = flags;
  return {
    base, partBonus, fullStrengthenBonus, fullStrengthenSlotBonus: slotBonus,
    currentLimits: limits, expansionBonus, skillBonus, rawTotal, total, isModified, partLimitBonus
  };
}

/* ---------- 장착 가능 판정 ---------- */

/**
 * 효과 중복으로 동시 장착이 불가한 파츠 판정 (원본 번들의 판정식을 그대로 이식).
 * 파츠 목록을 박아두지 않고 원본과 같이 "설명문에 특정 효과가 적혀 있는가"로 판정한다.
 *   大容量補給パック      ↔ 설명에 リロード / 兵装のオーバーヒート 가 있는 파츠
 *   火器管制最適化システム ↔ 설명에 ASL / 兵装の集束時間 가 있는 파츠
 *   コネクティングシステム[支援Ⅰ型] ↔ 위 두 파츠 (문구가 달라 이름으로 예외 처리)
 * @returns {string|null} 충돌하는 장착 파츠명, 없으면 null
 */
function effectConflict(part, equipped) {
  const name = (part && part.name) || '';
  const desc = (part && part.description) || '';

  const isSupply = name.includes('大容量補給パック');
  const isFCS = name.includes('火器管制最適化システム');
  const isConn1 = name.includes(CONNECT_SUPPORT1);
  const carriesReload = hasText(desc, RELOAD_TEXT);
  const carriesAsl = hasText(desc, ASL_TEXT);
  // 설명에 「リロード時間を短縮できるパーツとは同時装備不可」 를 직접 적어 둔 파츠(탄약 강화 키트).
  // 원본 번들에 없는 신규 파츠라 원본 판정식이 알 수 없어, 위키 문구를 그대로 규칙으로 쓴다.
  // 이름이 아니라 문구로 판정하므로 기존 161개에는 걸리지 않는다(전수 확인: 0건).
  const reloadExclusive = RELOAD_EXCLUSIVE_RE.test(desc);
  const carriesStatusDur = STATUS_DUR_RE.test(desc);

  // 대부분의 파츠는 어느 규칙에도 걸리지 않는다 — 장착 목록을 훑기 전에 끝낸다.
  // (탐색 루프에서 수만 번 호출되므로 이 조기 반환이 비용을 좌우한다)
  // 상태 이상 지속 파츠(DBL)도 여기서 걸러지면 안 된다 — 빠뜨려 DBL 쪽에서 낄 때 키트를 못 봤다.
  if (!isSupply && !isFCS && !isConn1 && !carriesReload && !carriesAsl && !carriesStatusDur) return null;

  const list = Array.isArray(equipped) ? equipped : [];
  const find = fn => list.find(fn) || null;

  // 「같은 효과(상태 이상 지속 시간)로 함께 못 단다」 고 밝힌 파츠 ↔ 상태 이상 지속 시간을 늘리는 파츠(양방향)
  if (carriesStatusDur) {
    const sameMine = SAME_EFFECT_RE.test(desc);
    const other = find(e => e.name !== name && STATUS_DUR_RE.test(e.description || '')
      && (sameMine || SAME_EFFECT_RE.test(e.description || '')));
    if (other) return other.name;
  }

  // 설명이 그렇게 밝힌 파츠는 리로드를 줄이는 아무 파츠와도 함께 못 단다(양방향).
  if (reloadExclusive) {
    const other = find(e => e.name !== name && RELOAD_TIME_RE.test(e.description || ''));
    if (other) return other.name;
  }
  if (RELOAD_TIME_RE.test(desc)) {
    const other = find(e => e.name !== name && RELOAD_EXCLUSIVE_RE.test(e.description || ''));
    if (other) return other.name;
  }

  const bySupply = p => p.name && p.name.includes('大容量補給パック');
  const byFCS = p => p.name && p.name.includes('火器管制最適化システム');

  if (isFCS) { const x = find(p => hasText(p.description, ASL_TEXT)); if (x) return x.name; }
  if (carriesAsl) { const x = find(byFCS); if (x) return x.name; }
  if (isSupply) { const x = find(p => hasText(p.description, RELOAD_TEXT)); if (x) return x.name; }
  if (carriesReload) { const x = find(bySupply); if (x) return x.name; }
  if (isConn1) { const x = find(bySupply) || find(byFCS); if (x) return x.name; }
  if (isSupply || isFCS) { const x = find(p => p.name && p.name.includes(CONNECT_SUPPORT1)); if (x) return x.name; }
  return null;
}

const isExclusiveMover = p => !!(p && p.name && SPEED_TURN_EXCLUSIVE.some(n => p.name.includes(n)));

/** 고속이동이 오르는 파츠인가 (ByLevel 꼴도 본다 — 레벨링크 파츠가 그 꼴이다) */
const raisesHighSpeed = p =>
  (typeof p.highSpeedMovement === 'number' && p.highSpeedMovement > 0) ||
  (Array.isArray(p.highSpeedMovementByLevel)
    && p.highSpeedMovementByLevel.some(v => typeof v === 'number' && v > 0));

/** 「고속이동이 오르는 파츠와는 같이 못 단다」고 적힌 파츠인가 */
const isHighSpeedExclusive = p =>
  !!(p && p.name && HIGHSPEED_EXCLUSIVE.some(n => p.name.includes(n)));

/** 「스피드가 오르는 파츠와는 같이 못 단다」고 적힌 파츠인가 (이름의 Ⅰ/I 표기 차이를 맞춘다) */
const isSpeedExclusive = p => {
  if (!p || !p.name) return false;
  const n = p.name.replace(/Ⅰ/g, 'I').replace(/Ⅱ/g, 'II');
  return SPEED_EXCLUSIVE.some(x => n.includes(x.replace(/Ⅰ/g, 'I').replace(/Ⅱ/g, 'II')));
};

const raisesSpeed = p => {
  if (CONNECT_RAISES_SPEED.includes(connectingKind(p.name))) return true;
  return typeof p.speed === 'number' && p.speed > 0;
};

const raisesTurn = p =>
  (typeof p.turnPerformanceGround === 'number' && p.turnPerformanceGround > 0) ||
  (typeof p.turnPerformanceSpace === 'number' && p.turnPerformanceSpace > 0) ||
  (Array.isArray(p.turnPerformanceGroundByLevel) && p.turnPerformanceGroundByLevel.some(v => typeof v === 'number' && v > 0)) ||
  (Array.isArray(p.turnPerformanceSpaceByLevel) && p.turnPerformanceSpaceByLevel.some(v => typeof v === 'number' && v > 0));

/** 스피드/선회 상승 파츠끼리의 동시 장착 제한. */
function conflictsWithMovement(part, equipped) {
  if (equipped.some(e => e.name === part.name)) return true;
  if (isExclusionFree(part)) return false;
  if (equipped.some(isExclusionFree)) equipped = equipped.filter(e => !isExclusionFree(e));
  const selfExclusive = isExclusiveMover(part);
  const selfSpeed = raisesSpeed(part);
  const selfTurn = raisesTurn(part);
  const hasExclusive = equipped.some(isExclusiveMover);
  const hasSpeed = equipped.some(e => raisesSpeed(e) && !isExclusiveMover(e));
  /* 스피드끼리 금지는 **둘 중 하나라도 금지가 적혀 있을 때만** — 적힌 쪽이 먼저 달렸든 나중에 달든 같게(양방향) */
  const selfSpeedEx = isSpeedExclusive(part);
  const hasSpeedClash = equipped.some(e => e.name !== part.name && raisesSpeed(e) && !isExclusiveMover(e)
    && (selfSpeedEx || isSpeedExclusive(e)));
  const hasTurn = equipped.some(e => raisesTurn(e) && !isExclusiveMover(e));
  const hasOtherExclusive = equipped.some(e => isExclusiveMover(e) && e.name !== part.name);
  const sameKind = part.kind && equipped.some(e => e.kind === part.kind && e.name !== part.name);
  /* 고속이동 쪽 금지 — **한쪽만 적혀 있어도 둘 다 막는다.**
     CP 내장 특수 구조재에만 적혀 있지만, 금지는 짝에 대한 것이라 어느 쪽을 먼저 달든 같아야 한다.
     (하로(V)를 먼저 달고 CP 를 달 때도, 그 반대로도 막혀야 한다) */
  const selfHsEx = isHighSpeedExclusive(part);
  const selfHs = raisesHighSpeed(part);
  const hasHsEx = equipped.some(e => isHighSpeedExclusive(e) && e.name !== part.name);
  const hasHs = equipped.some(e => raisesHighSpeed(e) && e.name !== part.name);
  return !!(
    (selfHsEx && hasHs) ||
    (selfHs && hasHsEx) ||
    (selfSpeed && hasSpeedClash) ||
    ((selfSpeed || selfTurn) && hasExclusive && !selfExclusive) ||
    (selfExclusive && (hasSpeed || hasTurn)) ||
    (selfExclusive && hasOtherExclusive) ||
    sameKind
  );
}

/** 카테고리 특공 프로그램은 해당 속성 기체에만 장착 가능. */
/** 이 파츠가 요구하는 카테고리(카테고리 특공 프로그램 등). 제한이 없으면 null. */
function categoryOfPart(part) {
  const base = part && part.name ? part.name.replace(/_LV\d+$/, '') : '';
  const m = base.match(CATEGORY_PROGRAM);
  return m && ATTRIBUTES.includes(m[1]) ? m[1] : null;
}
function categoryRestricted(part, ms) {
  if (!ms) return false;
  const c = categoryOfPart(part);
  return !!c && ms.属性 !== c;
}

/**
 * 장착 가능 여부와 불가 사유를 함께 돌려준다.
 * `param` 은 원본 일본어(속성명·계열명)이므로 표시할 때 번역해서 쓴다.
 * @returns {{ok: boolean, code: string|null, param: string|null}}
 */
function checkEquip(part, ms, equipped, slots) {
  const no = (code, param = null) => ({ ok: false, code, param });
  if (equipped.some(e => e.name === part.name)) return no('equipped');
  if (equipped.length >= MAX_PARTS) return no('full');
  // 파츠가 '요구하는' 카테고리를 넘긴다 — 내 기체 카테고리를 넘기면
  //  강습 전용 파츠가 범용 기체에서 '범용 전용' 으로 보인다.
  if (categoryRestricted(part, ms)) return no('category', categoryOfPart(part));
  if (part.kind && equipped.some(e => e.kind === part.kind)) return no('kind', part.kind);
  const clash = effectConflict(part, equipped);
  if (clash) return no('effect', clash);
  if (conflictsWithMovement(part, equipped)) return no('movement');
  if (slots) {
    if (slots.close + Number(part.close || 0) > slots.maxClose) return no('slotClose');
    if (slots.mid + Number(part.mid || 0) > slots.maxMid) return no('slotMid');
    if (slots.long + Number(part.long || 0) > slots.maxLong) return no('slotLong');
  }
  return { ok: true, code: null, param: null };
}

/* ---------- 내보내기 ---------- */

/* 원본이 기체 이름을 바꾼 표(옛 이름 → 새 이름). 저장 목록 · 플랜 · 즐겨찾기 · 공유 코드 · 갤러리에는 옛 이름이 그대로
   남아 있고 기체는 이름 전체로 찾는다 — 안 거치면 쓰던 구성이 말없이 사라진다. 들어오는 입구에서 이 함수를 거친다.
   gbo2.jp 2026-11-05: 전각 「Ｘ-０」 → 반각 「X-0」 */
const MS_RENAMED = {
  'クロスボーン・ガンダムＸ-０_LV1': 'クロスボーン・ガンダムX-0_LV1',
  'Ｆ９０[ＮＧタイプ]_LV1': 'F90［NGタイプ］_LV1',   // 2026-12-24
};
const msRenamed = name => MS_RENAMED[name] || name;

const GBO2Core = {
  STAT_KEYS, STAT_LABEL, DEFAULT_LIMITS, ATTRIBUTES, CATEGORIES, CATEGORY_LABEL, MODE_PARTS, applyPartMode, partsAt, HIGHSPEED_EXCLUSIVE, SPEED_TURN_EXCLUSIVE, SPEED_EXCLUSIVE, raisesHighSpeed,
  EXPANSION_SKILLS, EXPANSION_LABEL, EXPANSION_LEVELS, MAX_EXPANSION_LEVEL, MAX_PARTS,
  CATEGORY_ALL, EXPANSION_NONE,
  zeroStats, msLevel, skillStatBonusOf, getBaseStats, initializeLimits, hasTransform, TRANSFORM_FIELD,
  calcSlots, calcStats, checkEquip, conflictsWithMovement, categoryRestricted, categoryOfPart,
  durabilityOf, ARMOR_KEY_OF, partDamageCuts, partHitCuts, applyHitCuts, hpGateOf, hpGateOn, HP_AND_RE, hpGateTarget, hpPhaseSteps, hpAutoGate, skillRowsHpGate, hpBands, linkedFireGroups, barrierOf, barrierBlocks, barrierShots, staggerDmgFactor, cutApplies,
  THRUSTER_TBL, THR_RECOVER, isTankMs, thrusterCol, thrusterPartFx, boostSecOf, boostSecFrom,
  expansionShieldHp,
  effectConflict, partBase, MS_RENAMED, msRenamed
};

if (typeof module !== 'undefined' && module.exports) module.exports = GBO2Core;
if (typeof window !== 'undefined') window.GBO2Core = GBO2Core;
