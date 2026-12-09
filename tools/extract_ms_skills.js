// 위키 「スキル情報」 표에서 기체의 전체 스킬(효과·설명 포함)을 뽑아 data/ms_skills.json 으로.
//   node tools/extract_ms_skills.js [--merge]
// 가변·변형 기체는 ＜通常時＞/＜変形時＞ 등 모드별로 나눠 담는다.
// 구조: { "<기체>": [ { mode, skills: [ { cat, name, lv, msLv, eff, desc } ] } ] }
const fs = require('fs');
const path = require('path');
const { parseTable: parseGrid } = require('./lib/table.js');
const ROOT = path.join(__dirname, '..');
// GBO2_WIKI_DIR · GBO2_DATA_OUT: update.js --check 용(extract_weapons 와 같다)
const WIKI = process.env.GBO2_WIKI_DIR || path.join(ROOT, 'raw', 'wiki');
const DEST = path.join(ROOT, 'data', 'ms_skills.json');
// 정상 기체의 스킬 수는 최대 38개다. 그 배를 넘으면 스텁 페이지를 긁은 것으로 본다.
const SKILL_SANITY_MAX = 80;
const skipped = [];

const clean = s => s
  .replace(/<br\s*\/?>/gi, ' / ').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/\s+/g, ' ').replace(/(?:\s*\/\s*)+/g, ' / ').replace(/^\s*\/\s*|\s*\/\s*$/g, '').trim();

const parseTable = html => parseGrid(html, clean);

const CATS = ['足回り', '攻撃', '防御', 'その他', '移動'];
const isLv = s => /^(LV|Lv)\s*\d/.test(String(s || '').trim());

/** 이어진 표의 줄을 머리줄 폭에 맞춘다. 표 안에서는 table.js 가 rowspan 을 채우지만 표 경계를 넘는 것은 못 채운다.
 *  · 칸이 더 많으면 — 빈 칸을 뒤에서부터 뺀다(위키에 빈 <td> 가 하나 더 들어간 줄).
 *  · 첫 칸이 LV 면 — 이름 칸(과 맨 끝 설명 칸)이 앞 표의 rowspan 에 있었다. 앞 스킬 줄에서 물려받는다.
 *  · 이름 다음 칸이 「LV1～2」 꼴(기체 LV)이면 — 스킬 LV 칸이 빠졌다. 비워 둔다(짐작하지 않는다). */
function mendRow(row, col, last) {
  const width = col.head.length;
  row = row.slice();
  for (let i = row.length - 1; row.length > width && i > 0; i--) if (!String(row[i] || '').trim()) row.splice(i, 1);
  if (last && isLv(row[0]) && row.length < width) {
    row.unshift(last.name);
    if (row.length === width - 1 && col.iDesc === width - 1) row.push(last.desc);
  }
  else if (row.length === width - 1 && col.iLv === col.iName + 1 && col.iMsLv === col.iLv + 1
    && /～/.test(row[col.iLv] || '') && isLv(row[col.iLv]) && !isLv(row[col.iMsLv])) row.splice(col.iLv, 0, '');
  return row;
}

/** 한 모드 구간의 표들에서 스킬 목록을 뽑는다. */
function parseSkills(seg) {
  const skills = [];
  /* 머리줄 없는 표는 **앞 표의 이어짐**으로 읽는다(열 배치 · 분류 · 앞 스킬 이름을 물려받는다).
     위키 원문에서 한 줄에 칸이 하나 더 들어가면 atwiki 가 표를 거기서 끊어 그린다 — 트리스리터(2818, 2026-12-05)는
     스킬 표가 5개로 쪼개졌고, 머리줄이 첫 표에만 있어 스킬 12개 중 2개만 남았다(배포 27). 검사 skilltable_check. */
  let col = null, cat = '', last = null;
  for (const t of seg.matchAll(/<table[\s\S]*?<\/table>/gi)) {
    const grid = parseTable(t[0]);
    // 헤더 행에서 열 위치를 잡는다
    const head = grid.find(r => r.includes('スキル') && (r.includes('効果') || r.includes('説明')));
    if (head) {
      col = { head, iName: head.indexOf('スキル'), iLv: head.findIndex(c => /レベル/.test(c)),
        iMsLv: head.findIndex(c => /機体LV/.test(c)), iEff: head.findIndex(c => /効果/.test(c)), iDesc: head.findIndex(c => /説明/.test(c)) };
      cat = ''; last = null;
    }
    if (!col) continue;
    const { iName, iLv, iMsLv, iEff, iDesc } = col, width = col.head.length;
    for (let row of grid) {
      if (row === head) continue;
      if (!head && row.length !== width) {
        row = mendRow(row, col, last);
        if (row.length !== width) continue;          // 고쳐도 폭이 안 맞으면 스킬 표의 이어짐이 아니다
      }
      const nameCell = (row[iName] || '').trim();
      if (CATS.includes(nameCell) && !isLv(row[iLv])) { cat = nameCell; continue; }
      // 스킬 LV 칸이 빠진 줄(mendRow 가 비워 둠)은 기체 LV 가 있으면 남긴다 — LV 는 짐작하지 않는다
      if (!isLv(row[iLv]) && !(row[iLv] === '' && isLv(row[iMsLv]))) continue;   // 스킬 행이 아님
      /* atwiki 는 **없는 페이지로 가는 링크**를 「이름?」으로 그린다
         (`<a title="作成されていません">MACSSオフ? LV1</a>`). 물음표는 위키의 표시 기호지
         이름의 일부가 아닌데, 태그를 지우고 읽으므로 글자로 딸려 들어왔다 —
         화면에 「돌격 자세 개?」·「핀 노즐 제어 기구?」로 보였다(13종).
         GBO2 스킬 이름에 ? 로 끝나는 것은 없다. 캐시 601페이지를 훑어 확인했다. */
      const name = (nameCell || (row.find(c => c && !isLv(c)) || '')).replace(/\?+$/, '').trim();
      if (!name || name.length < 2) continue;
      skills.push(last = {
        cat,
        name,
        lv: (row[iLv] || '').trim(),
        msLv: (row[iMsLv] || '').trim(),
        eff: iEff >= 0 ? (row[iEff] || '').trim() : '',
        desc: iDesc >= 0 ? (row[iDesc] || '').trim() : ''
      });
    }
  }
  // 표 밖(같은 열)에서 같은 스킬이 여러 번 잡히면 중복 제거.
  // 열쇠에 **기체 LV(msLv)** 도 넣는다 — 위키가 새 기체 LV 줄의 스킬 LV 를 앞 줄과 같게 적는 일이 있다
  // (아마쿠사 バイオ脳制御機構: 「LV1 · LV1」 과 「LV1 · LV2～」, 값은 사격 +10/+15). 스킬 LV 만 보면 LV2 줄이 버려져
  // 스킬 칸 · 원문 대조(skill_value_check)가 LV2 값을 잃었다(2026-11-20).
  const seen = new Set();
  return skills.filter(s => { const k = s.cat + '|' + s.name + '|' + s.lv + '|' + s.msLv; if (seen.has(k)) return false; seen.add(k); return true; });
}

// 검사(skilltable_check)가 표 읽기만 부른다 — require 될 때는 추출을 돌리지 않는다
module.exports = { parseSkills };
if (require.main !== module) return;

// page id → 기체 base 이름들
// wiki_url 이 빈 신기체(ゴトラタン 등)를 override 로 보정 — 페이지↔기체 매핑에 필요.
const msData = require('./lib/msdata.js').applyWikiOverride(
  JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'msData.json'), 'utf8')), ROOT);
// additions 기체도 페이지↔기체 매핑에 넣는다 — 무장(extract_weapons)은 합치는데 여기만 빠져,
// 마그나 마텔(2026-10-19)이 무장은 있고 스킬은 없었다.
require('./lib/dataset.js').mergeMsAdditions(ROOT, msData);
const byPage = new Map();
for (const m of msData) {
  const id = (String(m.wiki_url || '').match(/pages\/(\d+)\.html/) || [])[1];
  if (!id) continue;
  const base = m.MS名.replace(/_LV\d+$/, '');
  if (!byPage.has(id)) byPage.set(id, new Set());
  byPage.get(id).add(base);
}

const MERGE = process.argv.includes('--merge');
const out = MERGE && fs.existsSync(DEST) ? JSON.parse(fs.readFileSync(DEST, 'utf8')) : {};
const files = fs.existsSync(WIKI) ? fs.readdirSync(WIKI).filter(f => f.endsWith('.html')) : [];
let mechs = 0, modeCount = 0;

for (const f of files) {
  const id = f.replace('.html', '');
  const bases = byPage.get(id);
  if (!bases) continue;
  const html = fs.readFileSync(path.join(WIKI, f), 'utf8').replace(/<script[\s\S]*?<\/script>/gi, '');

  // 모든 「スキル情報[＜모드＞]」 제목 위치 + 라벨
  const marks = [...html.matchAll(/<h[2-5][^>]*>([^<]*スキル情報[^<]*)<\/h[2-5]>/gi)]
    .map(m => ({ at: m.index, label: (m[1].match(/＜([^＞]+)＞/) || [])[1] || '' }));
  if (!marks.length) continue;
  /* 「スキル情報」 표가 둘 이상인데 모드 이름(＜変形時＞ 등)이 빈 것이 둘 이상이면 **아직 채우는 중인 페이지**다 —
     두 표가 다 통상 모드로 겹쳐 변형 시 스킬이 통상에 섞인다(팬텀 건담 2026-12-09, 変形機構最適化制御 가 통상 상시로 잡혔다).
     기존 값을 지키고 건너뛴다. */
  if (marks.filter(m => !m.label).length > 1) {
    const who = [...bases][0] || ('페이지 ' + id);
    console.log(`  건너뜀: ${who} — 스킬 표 ${marks.length}개 중 모드 이름이 빈 것이 여럿이라 아직 채우는 중으로 봅니다.`);
    skipped.push(who);
    continue;
  }
  // 다음 큰 섹션(강화리스트/고찰/概要 등)까지가 스킬 구간
  const endAt = (() => { const m = html.slice(marks[0].at).search(/<h[2-5][^>]*>[^<]*(強化リスト情報|機体考察|機体概要|アップデート履歴)/); return m < 0 ? html.length : marks[0].at + m; })();

  const modes = [];
  marks.forEach((mk, i) => {
    const segEnd = i + 1 < marks.length ? marks[i + 1].at : endAt;
    const skills = parseSkills(html.slice(mk.at, segEnd));
    if (skills.length) modes.push({ mode: mk.label, skills });
  });
  if (!modes.length) continue;

  // 아직 스탯이 안 채워진 '스텁' 페이지는 스킬 표 자리에 위키의 스킬 용어집(전 스킬 목록)이
  // 그대로 들어 있어, 긁으면 기체가 수백 개 스킬을 가진 것처럼 된다.
  // (실제로 ガンダムDX 가 306개로 들어왔다 — 정상 기체의 최대는 38개)
  // 상한을 넘으면 추출 실패로 보고 건너뛴다. 기체 하나 빠지는 편이 거짓 데이터보다 낫다.
  const total = modes.reduce((a, m) => a + m.skills.length, 0);
  if (total > SKILL_SANITY_MAX) {
    const who = [...bases][0] || ('페이지 ' + id);   // bases 는 Set 이라 인덱스로 못 꺼낸다
    console.log(`  건너뜀: ${who} — 스킬 ${total}개(상한 ${SKILL_SANITY_MAX}). 위키 페이지가 아직 스텁으로 보입니다.`);
    skipped.push(who);
    continue;
  }

  for (const base of bases) { out[base] = modes; }
  mechs++; modeCount += modes.length;
}

const OUT_FILE = process.env.GBO2_DATA_OUT ? path.join(process.env.GBO2_DATA_OUT, 'ms_skills.json') : DEST;
fs.writeFileSync(OUT_FILE, JSON.stringify(out, null, 1) + '\n');
const kb = (fs.statSync(OUT_FILE).size / 1024).toFixed(0);
console.log(`스킬 추출: 기체 ${Object.keys(out).length}기 (이번 ${mechs}) · 모드 ${modeCount} → ${path.relative(ROOT, OUT_FILE)} ${kb}KB`);
if (skipped.length) console.log(`⚠ 스텁으로 보여 건너뛴 기체 ${skipped.length}기: ${skipped.join(', ')}`);
