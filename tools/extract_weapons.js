// raw/wiki/*.html 의 무장 표를 data/weapons.json 으로 뽑아낸다.
//   node tools/fetch_wiki.js        # 먼저 위키 페이지 수집
//   node tools/extract_weapons.js
//
// 표 구조가 무장 종류마다 다르므로(사격은 弾数·리로드, 격투는 쿨타임) 위치가 아니라
// 헤더 이름으로 값을 읽는다. rowspan/colspan 을 펼쳐 2차원으로 만든 뒤 처리한다.
const fs = require('fs');
const path = require('path');
const { parseTable: parseGrid } = require('./lib/table.js');

const ROOT = path.join(__dirname, '..');
// GBO2_WIKI_DIR · GBO2_DATA_OUT: update.js --check 용 — 임시 폴더의 페이지를 읽어 지금 데이터에 겹친 결과를 임시 폴더에 쓴다
const WIKI = process.env.GBO2_WIKI_DIR || path.join(ROOT, 'raw', 'wiki');

// 備考는 원문에서 <br> 로 항목을 나눈다. 공백으로 뭉개면 한 줄로 이어져 읽기 어려우니
// 구분자를 남긴다.
const clean = s => s
  .replace(/<br\s*\/?>/gi, ' / ')
  .replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  /* 위키 작성자가 남긴 홀로 있는 `&` 를 뗀다. 원문 HTML 이 실제로 `ひるみ有&amp;<br />` 이다 —
     우리 잘못이 아니라 **위키 쪽 잡음**인데, 그대로 옮기면 화면에 「집속 시간: 3초&」로 보인다.
     전수로 세어 5건뿐이고 모두 잡음이었다(2026-09-23). 반각 `&` 만 본다 —
     「Ζ건담［IFC＆IFB장비］」처럼 **뜻이 있는 것은 전각 ＆** 라 건드리지 않는다. */
  .replace(/&/g, '')
  .replace(/\s+/g, ' ').trim();

const parseTable = html => parseGrid(html, clean);

/* 값 칸의 전각 숫자 · 배수 기호를 반각으로 — 앱의 정규식은 \d 와 x 로 읽는다.
   위키 작성자가 「2発同時発射ｘ４回攻撃」 처럼 적으면 파서마다 조용히 빠진다(MSN-04FF 사자비 조사 판넬:
   피해 2히트 · 누적치 1히트, 실제는 둘 다 8). 읽는 곳이 여럿이라 **들어오는 입구** 한 곳에서 고친다.
   무장 이름은 사전 키라 건드리지 않고, Ｘ 는 뒤에 숫자가 올 때만 배수로 본다(「ガンダムＸ」 같은 이름). */
const halfDigits = s => String(s)
  .replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
  .replace(/[ｘＸ](?=\s*\d)/g, 'x')
  // 가타카나 「ニ」 를 한자 「二」 로 잘못 쓴 「ニ発同時発射」(V2AB 베스버 등) — 앞이 가타카나면 낱말의 일부라 둔다
  .replace(/(?<![ァ-ヺー])ニ(?=\s*発)/g, '二')
  /* 쉼표를 소수점으로 쓴 「3,5秒」(하이젠슬레이 부스티드 라이플 등 4건, 2026-12-03) — 앱은 「5秒」 만 읽어 5초로 셌다.
     쉼표 뒤가 1~2자리이고 「秒」 가 붙을 때만 — 「1,500」 같은 천 단위 쉼표는 3자리라 걸리지 않는다. */
  .replace(/(\d)[,，](\d{1,2})(?=\s*秒)/g, '$1.$2');

const LV = /^LV\s*(\d+)$/i;

/**
 * 위키에 LV1 을 그냥 「LV」로 적어 둔 표가 있다 (ディジェ（CA）의 격투 표, 전체에서 1건).
 * 그대로 두면 그 행이 헤더로 빨려 들어가 위력·쿨타임이 통째로 사라지므로,
 * 숫자를 함께 담고 있는 행에 한해 LV1 로 보정한다. (열 이름 행에는 숫자가 없다)
 */
function fixBareLevel(grid) {
  for (const row of grid) {
    if (!row.some(c => /^\d[\d,]*$/.test(c))) continue;
    const i = row.findIndex(c => /^LV$/i.test(c));
    if (i >= 0) row[i] = 'LV1';
  }
  return grid;
}

/** 첫 데이터 행(LV1 …) 위쪽은 전부 헤더로 본다. 집속 무기는 헤더가 2줄(威力/ノン·フル). */
function splitHeader(grid) {
  const at = grid.findIndex(r => r.some(c => LV.test(c)));
  return at <= 0 ? null : { head: grid.slice(0, at), body: grid.slice(at) };
}

/** 헤더 여러 줄을 열마다 합쳐 이름을 만든다. (威力 + ノン → "威力/ノン") */
function columnNames(head) {
  const width = Math.max(...head.map(r => r.length));
  const out = [];
  for (let c = 0; c < width; c++) {
    const parts = [];
    for (const r of head) {
      const v = (r[c] || '').trim();
      if (v && parts[parts.length - 1] !== v) parts.push(v);
    }
    out.push(parts.join('/'));
  }
  return out;
}

const num = s => {
  const m = String(s).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
};

/**
 * 「よろけ値」(누적치) 표기를 뽑는다.
 * 집속 무기는 非集束/集束 을 따로 적기도 하고, 한 값에 (17HIT) 처럼 덧붙기도 한다.
 */
// 備考는 ' / ' 로 이어진 불릿 목록이다. 값은 다음 불릿 전까지가 한 덩어리다.
// \S+ 로 끊으면 「よろけ値：30%（65% x2）」가 공백에서 멎어 닫는 괄호를 잃는다
// — 실제로 46건이 「30%（65% x2」로 저장돼 있었다.
function parseStagger(note) {
  const non = /非集束よろけ値：([^/\n]+?)(?=\s*(?:\/|$))/.exec(note);
  const chg = /(?:^|[^非])集束よろけ値：([^/\n]+?)(?=\s*(?:\/|$))/.exec(note);
  if (non && chg) return non[1].trim() + ' (' + chg[1].trim() + ')';
  if (non) return non[1].trim();
  if (chg) return chg[1].trim();
  // 非集束/集束 표기를 지운 뒤 남은 일반 표기를 본다
  const rest = note.replace(/(?:非)?集束よろけ値：[^/\n]+/g, '');
  const plain = /よろけ値：([^/\n]+?)(?=\s*(?:\/|$))/.exec(rest);
  return plain ? plain[1].trim() : null;
}

/**
 * 방어용 실드 표.
 * 무장 표와 달리 행·열이 뒤집혀 있고 威力 열이 없어 일반 경로에서는 통째로 걸러졌다.
 *   |        | LV1  | LV2  | LV3  |
 *   | シールドHP | 3000 | 3300 | 3600 |
 *   | サイズ   | L    |
 * 레벨마다 값이 다른 행은 levels[N].raw 로, 한 칸뿐인 행은 info 로 담아
 * 나머지 무장과 같은 모양으로 맞춘다.
 */
function parseShield(grid, section, heading) {
  const hpRow = grid.findIndex(r => /^(シールド)?HP$|^耐久(値)?$/.test((r[0] || '').replace(/\s/g, '')));
  if (hpRow < 0) return null;
  // 첫 행이 LV 머리글이어야 실드 표다 (기체 스펙 표에도 シールドHP 가 섞여 있다)
  const lvCols = [];
  (grid[0] || []).forEach((c, i) => { const m = LV.exec((c || '').replace(/\s/g, '')); if (m) lvCols.push([i, m[1]]); });
  if (!lvCols.length) return null;

  const w = {
    name: heading && /シールド|盾/.test(heading) ? heading : 'シールド',
    section: section || 'シールド',
    type: 'shield',
    levels: {},
    info: {}
  };
  for (const [, lv] of lvCols) w.levels[lv] = { power: null, raw: {} };

  for (const row of grid.slice(1)) {
    const label = (row[0] || '').trim();
    if (!label) continue;
    const vals = lvCols.map(([i]) => (row[i] || '').trim());
    // 한 칸만 채워진 행(サイズ 등)은 레벨과 무관한 값이다
    const filled = vals.filter(Boolean);
    if (!filled.length) continue;
    if (filled.every(v => v === filled[0])) w.info[label] = filled[0];
    else lvCols.forEach(([, lv], k) => { if (vals[k]) w.levels[lv].raw[label] = vals[k]; });
  }
  for (const l of Object.values(w.levels)) if (!Object.keys(l.raw).length) delete l.raw;
  return w;
}

/* ---------- 격투 방향·연격 보정 ---------- */

/** 첫 칸이 `firstCell` 인 표를 찾는다 (格闘方向 / 連撃数). */
function findGrid(grids, firstCell) {
  for (const g of grids) if (g[0] && g[0][0] === firstCell) return g;
  return null;
}

const OWN_COL = /^(本武器|本MS|本機).{0,2}倍率$/;   // 「本武器倍率」= 이 무장의 배율
/**
 * 무장명·열명을 토큰으로 쪼갠다. 괄호 안(打突·強化 등)과 xN(x2·x3)을 각각 토큰으로 남긴다.
 * 이렇게 해야 「ムラマサ」「ムラマサ[打突]」「ムラマサ[打突](最大出力)」 세 변형이 섞이지 않는다.
 */
/* 위키는 무장명·열명을 한 글자 약칭으로 자주 줄인다 — 「B・S」 = ビーム・サーベル, 「L・B・S」 = ロング・ビーム・サーベル,
   「H・B・S」 = ハイパー・ビーム・サーベル, 「N・ダスター」 = ナックルダスター. 한쪽만 줄여 적으면 토큰이 안 맞아
   **조용히 標準倍率** 로 떨어졌다(고기동형 켐퍼 B・S 의 하격 등 10개, 2026-12-04). 토큰 하나가 통째로 이 글자일 때만 푼다.
   H 는 ヒート 일 수도 있지만 양쪽이 다 H 면 똑같이 풀리므로 맞춤에는 해가 없다. */
const ABBR = { B: 'ビーム', S: 'サーベル', L: 'ロング', H: 'ハイパー', N: 'ナックル' };
const nameTokens = s => String(s).replace(/^.*用/, '')
  .replace(/[【［(（]/g, '・').replace(/[】］)）]/g, '・')     // 괄호를 구분자로
  .replace(/([^・])([x×]\d+)/g, '$1・$2')                     // xN 을 따로 떼어
  .replace(/倍率/g, '').replace(/×/g, 'x')
  .split(/[・\s]/).filter(Boolean)
  .map(t => ABBR[t] || t);

/**
 * 방향/연격 표의 열(무장 약칭)을 무장명에 맞춘다.
 * 열의 모든 토큰(괄호·xN 포함)이 무장명에 순서대로 있어야 그 열을 쓴다.
 * 토큰은 **포함**으로 본다 — 위키 열은 「アロンダイト」처럼 무장명(アロンダイトビームソード)의
 * 토큰 **앞부분만** 적는 일이 흔하다. 완전 일치로 보던 동안 그런 무장 34개가 열을 못 찾아
 * 조용히 「標準倍率」(기체 공통값)로 떨어졌다 — 데스티니의 하격 315%(45%x7)가 130% 로 보였다.
 *   ① 가장 구체적인(토큰 많은) 열 → ② 가장 **가려내는** 열 → ③ 「本武器倍率」 → ④ 「標準倍率」
 * 「ムラマサ[打突]」은 打突 토큰까지 있는 [타돌] 무장에만 걸리고, 민 무라마사는 「ムラマサ」에 걸린다.
 *
 * ②가 왜 '이름이 긴 열'이 아닌가: 「ビーム・ナギナタ［片刃］」는 「ナギナタ」와 「片刃」 둘 다
 * 한 토큰으로 맞는다. 이름 길이로 끊으면 ナギナタ(4자)가 이겨 **［강화］와 ［편인］이 같은 열**을
 * 쓰게 된다 — 그래서 片刃 열은 아무도 안 쓰고 남았다. 같은 페이지의 다른 격투 무장 이름에
 * 덜 나오는 토큰이 그 무장을 가려내는 토큰이므로, 그쪽을 먼저 쓴다.
 * (siblings = 그 페이지의 격투 무장 이름들. 없으면 예전처럼 이름 길이로 끊는다.)
 */
function matchColumn(cols, wname, siblings) {
  const wt = nameTokens(wname);
  // 토큰이 형제 무장 이름 몇 개에 나오는가 — 적을수록 그 무장을 가려낸다
  const sibTok = (siblings || []).filter(n => n !== wname).map(nameTokens);
  const rarity = t => 1 + sibTok.filter(ts => ts.some(x => x.includes(t))).length;
  let best = -1, bestScore = 0, bestRare = Infinity, bestLen = 0;
  for (let i = 1; i < cols.length; i++) {
    const c = cols[i];
    if (!c || c === '標準倍率' || OWN_COL.test(c)) continue;
    const ct = nameTokens(c);
    if (!ct.length) continue;
    /* 열 토큰 여럿이 무장명 토큰 **하나 안에** 차례로 들어 있어도 맞는다 — 「N・ダスター」 의 ナックル·ダスター 가
       무장명 「ナックルダスターx2」 의 한 토큰 안에 있다. 그래서 토큰 안의 위치(pos)까지 따라간다. */
    let wi = 0, pos = 0, matched = 0;
    for (const t of ct) {
      while (wi < wt.length) { const at = wt[wi].indexOf(t, pos); if (at >= 0) { pos = at + t.length; break; } wi++; pos = 0; }
      if (wi < wt.length) matched++;
    }
    if (matched !== ct.length) continue;
    const rare = Math.max(...ct.map(rarity));
    const better = matched > bestScore
      || (matched === bestScore && (rare < bestRare
        || (rare === bestRare && c.length > bestLen)));
    if (better) { best = i; bestScore = matched; bestRare = rare; bestLen = c.length; }
  }
  if (best >= 0) return best;
  /* 토큰으로 못 찾았다. 여기서 바로 標準倍率 로 떨어지면 **기체 공통값**을 그 무장의 값으로
     쓰게 된다. 위키가 「ガルバルディα用ビーム・サーベル」를 「αサーベル」처럼 줄여 적은 경우
     토큰이 통째로 달라 안 걸리므로, 글자 순서(부분수열)로 한 번 더 본다.
     標準倍率 로 떨어질 때만 쓰고, 긴 열부터 봐서 **딱 하나** 남을 때만 받는다 —
     3084(高機動型Gαサーベル / αサーベル)처럼 둘 다 걸리면 더 긴 쪽이 그 무장이다. */
  const nz = x => String(x).replace(/[・\s［］【】()（）]/g, '').replace(/×/g, 'x');
  const sub = (need, hay) => { let i = 0; for (const ch of hay) { if (ch === need[i]) i++; if (i >= need.length) return true; } return false; };
  const nw = nz(wname);
  let pick = -1, pickLen = 0;
  for (let i = 1; i < cols.length; i++) {
    const c = cols[i];
    if (!c || c === '標準倍率' || OWN_COL.test(c) || /ヘビーアタック/.test(c)) continue;
    if (sub(nz(c), nw) && c.length > pickLen) { pick = i; pickLen = c.length; }
  }
  if (pick >= 0) return pick;
  const own = cols.findIndex(c => OWN_COL.test(c));
  return own >= 0 ? own : cols.indexOf('標準倍率');
}

/** 「240%(120%x2)」→ [1.2,1.2], 「100%」→ [1.0], 「連撃不可」→ null. */
function parseMult(raw) {
  const s = String(raw || '').trim();
  if (!s || /連撃不可|不可|-|―|無/.test(s)) return null;
  /* 닫는 괄호를 요구하면 「1750%(250%x7(3＋4))」처럼 **안에 괄호가 더 있는** 표기를 놓쳐
     합계 1750% 를 1히트로 삼킨다. 히트 수는 피해 경감·「1HIT마다 추가 피해」에 그대로
     걸리므로 1히트와 7히트는 다른 수가 된다. 그래서 닫는 괄호를 보지 않는다. */
  const multi = s.match(/[(（](\d+(?:\.\d+)?)\s*[%％]\s*[x×ｘ]\s*(\d+)/);
  if (multi) return Array(Number(multi[2])).fill(Number(multi[1]) / 100);
  const one = s.match(/(\d+(?:\.\d+)?)\s*[%％]/);
  return one ? [Number(one[1]) / 100] : null;
}

/** 방향 표의 한 열을 {방향:히트} 행 목록으로. */
function dirRows(grid, col) {
  const rows = [];
  for (const r of grid.slice(1)) {
    const hits = parseMult(r[col]);
    if (hits) rows.push({ label: r[0], raw: r[col].trim(), hits });
  }
  return rows;
}

/** 스킬 상태 라벨 한글화 (「最大出力（T）」→ 최대출력). */
const STATE_KO = {
  '最大出力': '최대출력', '最大稼働': '최대가동', 'レイド中': '레이드 중', '覚醒': '각성', 'ハイパーモード': '하이퍼 모드',
  'トランザム': '트랜잠', 'バーサク': '버서크', 'MEPE': 'MEPE', 'サイコフレーム共振': '사이코프레임 공진',
  'パージ後': '퍼지 후'
};
const stateLabel = s => {
  const core = s.replace(/[（(][^）)]*[）)]/g, '').trim();   // (T) 같은 부기 제거
  return STATE_KO[core] || STATE_KO[s] || core || s;
};

/**
 * 페이지의 격투 무장에 방향·연격 보정을 붙인다.
 * 한 무장이 상태(기본/헤비어택/최대출력 등)별로 방향 배율이 다를 수 있어 variants 로 담는다.
 *   기본       — 무장명이 맞는 열
 *   헤비어택   — 「ヘビーアタック」 열 (備考에 대응 표기가 있는 무장)
 *   <상태>     — 「<기본열>（상태）」 열 (스킬 발동 시)
 */
/** 備考가 대응한다고 밝힌 스킬 이름들 — 「スキル「最大稼働（S）」対応」 → ['最大稼働（S）'] */
const skillsInNote = note => [...String(note || '').matchAll(/スキル「([^」]+)」対応/g)].map(m => m[1]);

/* 열이 무장명이 아니라 **스킬 발동 전/후** 로 나뉜 표 — 캐논 건담 「標準倍率 | パージ前 | パージ後」.
   무장명으로는 어느 열도 안 맞아 標準倍率 로 떨어졌다(퍼지 후 하격 260% 와 퍼지 전 2격 60% 가 없었다, 2026-12-04).
   그 무장의 備考가 「スキル「ウェポンパージ」対応」 처럼 **그 스킬에 대응한다고 말할 때만**, 스킬명에 든 줄기(パージ)로
   「<줄기>前」 을 기본 열, 「<줄기>後」 를 상태 열로 받는다. 대응 표기가 없는 무장(같은 기체의 실드)은 그대로 둔다. */
function phaseCols(cols, note) {
  const skills = skillsInNote(note);
  if (!skills.length) return null;
  const find = suf => cols.findIndex((c, i) => {
    if (i === 0 || !c) return false;
    const m = String(c).match(/^(.+?)(前|後)$/);
    return !!m && m[2] === suf && skills.some(s => s.includes(m[1]));
  });
  const pre = find('前'), post = find('後');
  return pre >= 0 || post >= 0 ? { pre, post } : null;
}

function attachMeleeMods(weapons, grids) {
  const dir = findGrid(grids, '格闘方向');
  const combo = findGrid(grids, '連撃数');
  const melees = weapons.filter(w => w.type === 'melee');
  if (!dir && !combo) return;
  const sibNames = melees.map(w => w.name);   // 가려내는 토큰을 고르는 데 쓴다

  // 각 무장의 기본 열 (상태 열은 무장명에 상태 토큰이 없어 여기 안 걸린다)
  const baseIdx = new Map();
  const isBaseName = new Set();
  const noteOf = w => (w.info && w.info['備考']) || '';
  /* 무장명으로 열을 못 찾아 標準倍率(또는 本武器倍率)로 떨어졌을 때만 「스킬 발동 전」 열로 바꾼다 */
  const fellBack = (cols, ci) => ci < 0 || cols[ci] === '標準倍率' || OWN_COL.test(cols[ci] || '');
  const baseCol = (cols, w) => {
    const ci = matchColumn(cols, w.name, sibNames);
    const ph = fellBack(cols, ci) ? phaseCols(cols, noteOf(w)) : null;
    return ph && ph.pre >= 0 ? ph.pre : ci;
  };
  if (dir) for (const w of melees) {
    const ci = baseCol(dir[0], w);
    baseIdx.set(w, ci);
    const cn = dir[0][ci];
    if (cn && cn !== '標準倍率' && !OWN_COL.test(cn)) isBaseName.add(cn);
  }

  for (const w of melees) {
    const variants = [];
    if (dir) {
      const bi = baseIdx.get(w), bn = dir[0][bi];
      const base = dirRows(dir, bi);
      if (base.length) variants.push({ label: '기본', direction: base });
      const note = noteOf(w);
      const ph = /前$/.test(bn || '') ? phaseCols(dir[0], note) : null;   // 기본 열이 「スキル発動前」 열일 때만
      for (let i = 1; i < dir[0].length; i++) {
        const c = dir[0][i];
        if (!c || i === bi || isBaseName.has(c)) continue;   // 다른 무장의 기본 열은 건너뛴다
        if (ph && i === ph.post) {                             // 「パージ後」 — 스킬 발동 후 상태
          const rows = dirRows(dir, i);
          if (rows.length) variants.push({ label: stateLabel(c), direction: rows });
          continue;
        }
        // 헤비어택 — 이 무장이 대응할 때만
        if (/ヘビーアタック/.test(c) && /ヘビーアタック/.test(note)) {
          const rows = dirRows(dir, i);
          if (rows.length) variants.push({ label: '헤비어택', direction: rows });
          continue;
        }
        // 「<기본열>（상태）」 — 스킬 발동 상태
        /* 괄호는 （）뿐 아니라 ［］도 쓴다 — 「ソードメイス［阿頼耶識］」가 그래서 빠져 있었다. */
        const m = c.match(/^(.*?)[（(［【]([^）)］】]+)[）)］】]\s*$/);
        if (m && m[1] === bn) {
          const rows = dirRows(dir, i);
          if (rows.length) variants.push({ label: stateLabel(m[2]), direction: rows });
          continue;
        }
        /* 열 이름이 **무장명 없이 스킬명만** 적힌 경우 — 「最大稼働（S）」.
           위 가지는 「ザンバー（最大出力）」처럼 기본열 이름이 앞에 붙은 것만 받으므로
           이쪽은 통째로 버려졌다(데스티니의 최대가동 하격 270% 가 없었다).
           아무 열이나 받으면 다른 무장 것을 끌어오므로, **이 무장의 備考가
           「스킬「<열 이름>」대응」이라고 말할 때만** 받는다 — 전수에서 이 조건에
           걸리는 것은 그 무장의 상태 열뿐이었다(2026-10-13, 1건).
           열 이름이 「「最大出力（C）」発動中」 꼴이어도 같은 스킬이다(X-0 B버스터[S모드] 하격 250%, 2026-11-04). */
        const skillCol = c.replace(/^「(.+)」\s*発動中$/, '$1');
        if (skillsInNote(note).includes(skillCol)) {
          const rows = dirRows(dir, i);
          if (rows.length) variants.push({ label: stateLabel(skillCol), direction: rows });
        }
      }
    }
    let comboRows = null;
    if (combo) {
      const ci = baseCol(combo[0], w);
      const rows = [];
      for (const r of combo.slice(1)) {
        const hits = parseMult(r[ci]);
        if (hits) rows.push({ label: r[0], raw: r[ci].trim(), mult: hits[0] });
      }
      if (rows.length > 1) comboRows = rows;   // 1격뿐이면 연격이 아니다
    }
    if (variants.length || comboRows) {
      w.melee = {};
      if (variants.length) w.melee.variants = variants;
      if (comboRows) w.melee.combo = comboRows;
    }
  }
}

/** 備考에서 계산·표시에 쓰는 값을 뽑아낸다. */
function parseNote(note) {
  const pick = re => { const m = note.match(re); return m ? Number(m[1]) : null; };
  return {
    chargeRatio: pick(/倍率：([\d.]+)倍/),
    chargeTime: pick(/集束時間：([\d.]+)秒/),
    shieldMod: pick(/シールド補正：([\d.]+)倍/),
    stagger: parseStagger(note)
  };
}

/**
 * 사이코뮤 무장 표시. 판별 신호:
 *   ① 備考에 「ロックオン」 (판넬·인컴·사이코플레이트 등 공격 모드의 공통 표기)
 *   ② 같은 페이지에서 ①과 무장 계열(괄호·xN 제거한 이름)이 같은 무장 — [防御]/[射出] 등
 *      다른 모드 전개까지 포함 (아비고르 빔 사이스[防御]처럼 록온 형제가 없는 건 제외됨)
 * 리로드/OH 단축 파츠(CP 내장 특수 구조재 등)가 이 표시를 scope 로 노린다.
 */
// 자동 태깅은 순수하게 신호(록온·계열)만 본다. 록온이지만 사이코뮤가 아닌 오탐
// (베르가 기로스 GK의 ホッブバグ 등)은 data/psycommu.override.json 으로 build 시 교정한다.
// (작은 오버라이드 파일 + 재빌드만으로 패치 가능 — extract 재수신 불필요)
function tagPsycommu(weapons) {
  const fam = nm => String(nm).replace(/[［【（〔〈「].*$/, '').replace(/[x×]\d+.*$/i, '').trim();
  const lockFams = new Set();
  for (const w of weapons) {
    if (/ロックオン/.test(JSON.stringify(w))) { w.psycommu = true; lockFams.add(fam(w.name)); }
  }
  for (const w of weapons) {
    if (!w.psycommu && lockFams.has(fam(w.name))) w.psycommu = true;
  }
}

const files = fs.existsSync(WIKI) ? fs.readdirSync(WIKI).filter(f => f.endsWith('.html')) : [];
if (!files.length) {
  if (process.argv.includes('--merge')) {
    // 병합 모드에서 받은 페이지가 없으면 기존 weapons.json 을 그대로 둔다.
    console.log('갱신할 위키 페이지 없음 — 기존 weapons.json 유지');
    process.exit(0);
  }
  console.error('raw/wiki 가 비어 있습니다. 먼저 `node tools/fetch_wiki.js` 를 실행하세요.');
  process.exit(1);
}

// gbo2.jp 미러가 wiki_url 을 비워 보낸 신기체(예: ゴトラタン)를 override 로 보정 —
// 그래야 페이지↔기체 매핑이 서서 무장이 추출된다.
// 미러에 없어 손으로 넣은 기체·LV(msData.additions.json)도 함께 봐야 한다 —
// 빼면 그 LV 가 names 에 안 들어가 무장이 안 붙는다 (ギラ・ズール（EH） LV3·LV4).
/* 공용 병합(mergeMsAdditions)을 쓴다 — 같은 이름이 미러에 이미 있으면 건너뛴다. 예전엔 concat 으로 그냥 붙여,
   마그나 마텔이 미러에 올라온 뒤 names 에 같은 이름이 두 번 들어갔다(2026-10-22). */
const msData = require('./lib/msdata.js').applyWikiOverride(
  JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'msData.json'), 'utf8')), ROOT);
require('./lib/dataset.js').mergeMsAdditions(ROOT, msData);
const namesByPage = new Map();
for (const m of msData) {
  const id = (String(m.wiki_url || '').match(/pages\/(\d+)\.html/) || [])[1];
  if (!id) continue;
  if (!namesByPage.has(id)) namesByPage.set(id, []);
  namesByPage.get(id).push(m.MS名);
}

// --merge: 기존 weapons.json 을 바탕으로, raw/wiki 에 있는 페이지만 다시 뽑아 덮어쓴다.
// (배포본 증분 업데이트용 — 위키 캐시 전체 없이 새/변경 페이지만 반영)
const DEST = path.join(ROOT, 'data', 'weapons.json');
const MERGE = process.argv.includes('--merge');
const out = MERGE && fs.existsSync(DEST) ? JSON.parse(fs.readFileSync(DEST, 'utf8')) : {};
const baseCount = Object.keys(out).length;
let tableCount = 0, weaponCount = 0, skipped = 0, shieldCount = 0;
const stubbed = [];

/**
 * 아직 아무도 값을 안 채운 '스텁' 기체 페이지인가.
 * 게임에 갓 나온 기체는 위키에 틀만 먼저 생기는데, 그 상태로 긁으면 무장 표 자리에
 * 위키의 예시·용어집 표가 들어와 엉뚱한 위력이 박힌다(ガンダムDX 가 그랬다 —
 * G해머 3400 이 1100 으로, 실드 HP 8000 이 2000 으로).
 * 판정: 스탯 표의 「機体HP」 행에 숫자가 하나도 없으면 스텁으로 본다.
 */
function isStubPage(html) {
  // 「機体HP」 는 스킬 설명 안에도 흔히 나온다(機体HPが30%以下… 등). 그래서 문서 전체가
  // 아니라 '스탯 표'(Cost 와 機体HP 가 같이 있는 표)의 機体HP 행만 본다.
  //   정상: | 機体HP | 26500 |      스텁: | 機体HP | | | (값 없음)
  for (const t of html.match(/<table[\s\S]*?<\/table>/g) || []) {
    if (!t.includes('Cost') || !t.includes('機体HP')) continue;
    const row = t.match(/<tr[^>]*>(?:(?!<\/tr>)[\s\S])*?機体HP[\s\S]*?<\/tr>/);
    if (!row) continue;
    return !/\d/.test(row[0].replace(/<[^>]+>/g, ' '));   // 숫자가 하나도 없으면 스텁
  }
  return false;                                           // 스탯 표가 없으면 판단하지 않는다
}


for (const f of files) {
  const id = f.replace('.html', '');
  const html = fs.readFileSync(path.join(WIKI, f), 'utf8')
    .replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '');

  if (isStubPage(html)) {
    const who = (namesByPage.get(id) || [])[0] || ('페이지 ' + id);
    console.log(`  건너뜀: ${who} — 위키 스탯 표가 비어 있어(스텁) 무장을 신뢰할 수 없습니다.`);
    stubbed.push(who);
    continue;
  }

  // 표 직전의 제목을 따라가며 「主兵装 / 副兵装」 구획과 이름 없는 표의 무장명을 잡는다.
  // 각 무장 표는 <div id="table_weapon_XXX"> 로 감싸여 있고, 그 접미사가 무장의 속성이다
  //   _shell=실탄 · _beam=빔 · _close=격투 · _shield=실드 · _etc=기타 (atwiki 렌더가 이 id 로 속성을 색칠한다)
  const marks = [];
  for (const m of html.matchAll(/<h[2-5][^>]*>([\s\S]*?)<\/h[2-5]>|id="table_weapon(\w*)"|<table[\s\S]*?<\/table>/gi)) {
    marks.push({
      at: m.index,
      heading: m[1] !== undefined ? clean(m[1]) : null,
      container: m[2] !== undefined ? m[2] : null,
      table: (m[1] === undefined && m[2] === undefined) ? m[0] : null
    });
  }

  const WEAPON_ATTR = { _shell: 'solid', _beam: 'beam', _close: 'melee', _shield: 'shield', _etc: 'other' };
  const weapons = [];
  const allGrids = [];               // 방향·연격 보정 표를 나중에 찾으려고 전부 모아 둔다
  let section = null, lastHeading = null, curAttr = null;

  for (const mk of marks) {
    // 속성 컨테이너(_close 등)는 curAttr 설정. 데이터 표는 무접미 <div id="table_weapon"> 안에
    // 따로 있으므로, 미인식 접미사('' / _initial 등)에서는 curAttr 을 유지한다.
    if (mk.container !== null) { if (mk.container in WEAPON_ATTR) curAttr = WEAPON_ATTR[mk.container]; continue; }
    if (mk.heading !== null) {
      if (/^(主兵装|副兵装|射撃武器|格闘武器|その他)/.test(mk.heading)) section = mk.heading;
      else lastHeading = mk.heading;
      continue;
    }
    const grid = fixBareLevel(parseTable(mk.table));
    allGrids.push(grid);
    const flat = grid.flat().join(' ');
    const shield = parseShield(grid, section, lastHeading);
    if (shield) { weapons.push(shield); weaponCount++; shieldCount++; continue; }
    // 威力 열이 있는 일반 무장, 또는 威力 없이 リペア(회복)만 있는 버프형 특수병장(サイコフレーム展開 등)
    if (!/威力|リペア/.test(flat)) continue;
    if (/記号|意味/.test(grid[0].join(' '))) { skipped++; continue; }   // 범례 표
    const sp = splitHeader(grid);
    if (!sp) { skipped++; continue; }
    tableCount++;

    // clean() 이 <br> 을 ' / ' 로 남기지만 그게 필요한 곳은 備考뿐이다.
    // 헤더와 나머지 값에서는 되돌려 「15초 / OH복귀」가 열 조회를 깨뜨리지 않게 한다.
    const unbreak = v => String(v == null ? '' : v).split(' / ').join(' ');
    const cols = columnNames(sp.head.map(r => r.map(unbreak)));
    const idx = name => cols.findIndex(c => c === name);
    const find = (...cands) => { for (const c of cands) { const i = idx(c); if (i >= 0) return i; } return -1; };

    const iName = find('武器名');
    const iLv = find('LV');
    // 「威力」「威力/ノン」 외에 다탄 무장의 「威力(x2)」 같은 표기도 받는다
    const iPowFull = cols.findIndex(c => c === '威力/フル');
    const iPow = cols.findIndex((c, i) => i !== iPowFull && /^威力/.test(c));
    // 威力 도 リペア 도 없으면 무장 표가 아니다 (スキル情報·運用 등이 걸리지 않게).
    // リペア만 있는 버프형 특수병장은 위력 없이(=null) 무장으로 남긴다.
    const iRepair = cols.findIndex(c => /^リペア/.test(c));
    if (iPow < 0 && iRepair < 0) { skipped++; continue; }
    const iNote = find('備考');
    const isMelee = cols.some(c => /クールタイム/.test(c));

    const byName = new Map();
    for (const rawRow of sp.body) {
      const row = rawRow.map((v, i) => {
        const cell = i === iNote ? v : unbreak(v);
        return i === iName ? cell : halfDigits(cell);
      });
      const lvCell = row[iLv >= 0 ? iLv : row.findIndex(c => LV.test(c))];
      const lvm = LV.exec(lvCell || '');
      if (!lvm) continue;
      const wname = (iName >= 0 && row[iName]) ? row[iName] : (lastHeading || '(이름 없음)');
      if (!byName.has(wname)) {
        byName.set(wname, {
          name: wname,
          section: section || '主兵装',
          type: isMelee ? 'melee' : 'shooting',
          attr: curAttr,                 // 컨테이너 id 기반 실제 속성(격투 판정 사격무장 구분용)
          columns: cols.filter(Boolean),
          levels: {}
        });
      }
      const w = byName.get(wname);
      const lvl = { power: iPow >= 0 ? num(row[iPow]) : null, raw: {} };
      if (iPowFull >= 0) lvl.powerCharged = num(row[iPowFull]);
      // 「威力(x2)」처럼 발수가 붙은 표기는 그대로 남겨 화면에서 알려준다
      if (iPow >= 0 && cols[iPow] !== '威力' && cols[iPow] !== '威力/ノン') w.powerLabel = cols[iPow];
      // 이미 따로 담는 열은 raw 에 중복 저장하지 않는다
      // 이름·LV·위력은 따로 담고, DP(획득 비용)는 빌드 계산과 무관해 버린다
      const SKIP = new Set(['武器名', 'LV', '威力', '威力/ノン', '威力/フル', 'DP', '必要DP']);
      cols.forEach((c, i) => { if (c && !SKIP.has(c)) lvl.raw[c] = row[i]; });
      w.levels[lvm[1]] = lvl;
      w._note = iNote >= 0 ? (row[iNote] || '') : '';
    }
    // LV 간 값이 같은 열은 무장 단위로 한 번만 남긴다 (備考·射程 등이 LV마다 중복돼 용량이 커진다)
    for (const w of byName.values()) {
      const lvls = Object.values(w.levels);
      w.info = {};
      for (const c of w.columns) {
        if (c === 'LV' || c === '武器名') continue;
        const first = lvls[0].raw[c];
        if (lvls.every(l => l.raw[c] === first)) {
          if (first) w.info[c] = first;
          for (const l of lvls) delete l.raw[c];
        }
      }
      for (const l of lvls) if (!Object.keys(l.raw).length) delete l.raw;
      // 備考에서 뽑은 배율은 레벨마다 같으므로 무장 단위로 한 번만 둔다
      const mods = parseNote(w._note || w.info['備考'] || '');
      for (const [k, v] of Object.entries(mods)) if (v != null) (w.mods = w.mods || {})[k] = v;
      delete w._note;
      delete w.columns;
      weapons.push(w);
      weaponCount++;
    }
    curAttr = null;   // 이 데이터 표에만 적용 — 다음 무장으로 새지 않게 리셋
  }

  attachMeleeMods(weapons, allGrids);   // 격투 무장에 방향·연격 보정을 붙인다
  tagPsycommu(weapons);                 // 사이코뮤 무장 표시(리로드/OH 단축 파츠가 이걸 노린다)
  /* 위키 틀의 자리 문구(「シールド名」 등)가 무장 이름으로 남아 있으면 **아직 채우는 중인 페이지**다 —
     스탯 표는 채워져 isStubPage 를 지나도 무장 칸은 틀 그대로다(팬텀 건담 2026-12-09: 같은 무장 4번 + シールド名).
     기존 값을 지키고 건너뛴다. 다음 수신(감시·누락 재시도)에서 채워지면 들어온다. */
  const placeholder = weapons.find(w => /^(?:シールド|武器|武装|兵装)名$/.test(String(w.name).trim()));
  if (placeholder) {
    const who = (namesByPage.get(id) || [])[0] || ('페이지 ' + id);
    console.log(`  건너뜀: ${who} — 무장 이름에 위키 틀 문구(${placeholder.name})가 남아 있어 아직 채우는 중으로 봅니다.`);
    stubbed.push(who);
    continue;
  }
  if (weapons.length) out[id] = { names: namesByPage.get(id) || [], weapons };
}

const OUT_FILE = process.env.GBO2_DATA_OUT ? path.join(process.env.GBO2_DATA_OUT, 'weapons.json') : DEST;
fs.writeFileSync(OUT_FILE, JSON.stringify(out, null, 1));
const mode = MERGE ? `병합(기존 ${baseCount} → ${Object.keys(out).length}, 이번 갱신 ${files.length}페이지)` : `${Object.keys(out).length}/${files.length}`;
console.log(`페이지 ${mode} · 무장 ${weaponCount}종(실드 ${shieldCount}) · 표 ${tableCount}개 (건너뜀 ${skipped})`);
console.log('→', path.relative(process.cwd(), OUT_FILE), (fs.statSync(OUT_FILE).size / 1024).toFixed(0) + 'KB');
