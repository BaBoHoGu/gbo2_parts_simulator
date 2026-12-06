#!/usr/bin/env node
/**
 * pnlv1_check — 패치노트의 「LV 별 수치」(위키에서 채움) 첫 칸이 공식 숫자와 같은가.
 *
 * 공식 줄은 「a」→「b」 를 대표 LV 하나로 적는다. 위키 이력이 그 칸을 잘못 적어도(네모Ⅲ HP 17000 → 9000,
 * 돔 캐논[단포] 롱 캐논 100 → 2000) 채우기는 무장·항목으로만 짝지어 그대로 실었다 — 2026-12-07.
 * extract_patchnotes 의 pinLv1ToOfficial 이 첫 칸을 공식으로 맞춘다(LV2 이상은 위키 그대로). 이 검사는 그 결과를 본다.
 *
 *   node tools/pnlv1_check.js
 */
'use strict';
const path = require('path');
const pn = require(path.join(__dirname, '..', 'data', 'patchnotes.json'));

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  PASS ' + m); } else { fail++; console.log('  FAIL ' + m); } };
const num = s => parseFloat(String(s).replace(/,/g, ''));

let lines = 0, pinned = 0;
const bad = [];
for (const p of pn.patches || []) for (const a of p.adjusted || []) for (const s of a.sections || []) for (const r of s.rows || []) {
  (r.changes || []).forEach((ln, i) => {
    const f = (r.fill || [])[i];
    if (!f || !Array.isArray(f.lv) || !f.lv.length) return;
    const m = String(ln).normalize('NFKC').match(/「([\d.,]+)%?」\s*(?:→|->)\s*「([\d.,]+)%?」/);
    if (!m) return;
    lines++;
    const x = f.lv[0];
    if (x.src === 'official') pinned++;
    const a1 = String(x.from).match(/[\d.,]+/), b1 = String(x.to).match(/[\d.,]+/);
    if (!a1 || !b1 || num(a1[0]) !== num(m[1]) || num(b1[0]) !== num(m[2]))
      bad.push(p.date + ' ' + a.ko + ' ' + (r.weapon || '') + ' | ' + ln.trim() + ' ⇒ ' + x.lv + ' ' + x.from + '→' + x.to);
  });
}

console.log('■ 공식 숫자가 있는 줄의 LV 별 수치 ' + lines + '줄 (대표 LV 를 공식으로 맞춘 것 ' + pinned + ')');
ok(lines >= 100, '맞춰 볼 줄이 있다 (' + lines + ' ≥ 100 — 바닥만 막는다)');
ok(!bad.length, '대표 LV 칸이 공식 숫자와 같다' + (bad.length ? ' — 어긋남 ' + bad.length + ':\n       ' + bad.join('\n       ') : ''));
/* LV2 이상은 위키 값 그대로 — 공식으로 바꾼 칸은 첫 칸뿐이어야 한다 */
let deep = 0;
for (const p of pn.patches || []) for (const a of p.adjusted || []) for (const s of a.sections || []) for (const r of s.rows || [])
  for (const f of r.fill || []) if (f && Array.isArray(f.lv)) f.lv.slice(1).forEach(x => { if (x.src === 'official') deep++; });
ok(deep === 0, 'LV2 이상 칸은 건드리지 않았다 (공식 표시 ' + deep + ')');

/* 짝짓기 — 「格闘補正」 은 「耐格闘補正上昇」 에도 들어 있다(2026-11-26 건담 시작 1호기, 위키가 耐格闘 을 먼저 적음) */
{
  const JP = require('./lib/patchnote_jp.js');
  const items = [
    { label: '耐格闘補正上昇', value: 'Lv1：20 → 24' },
    { label: '射撃補正上昇', value: 'Lv1：27 → 35' },
    { label: '格闘補正上昇', value: 'Lv1：30 → 35' },
  ];
  const pick = ln => JP.pickValue(items, JP.keyOfJa(ln) || [], null, false);
  console.log('■ 보정 항목 짝짓기');
  ok(pick('・格闘補正「30」→「35」に上昇（併せて上位LVも上昇）') === 'Lv1：30 → 35', '格闘補正 줄은 格闘補正上昇 을 받는다');
  ok(pick('・耐格闘補正「20」→「24」に上昇（併せて上位LVも上昇）') === 'Lv1：20 → 24', '耐格闘補正 줄은 耐格闘補正上昇 을 받는다');
  ok(pick('・射撃補正「27」→「35」に上昇（併せて上位LVも上昇）') === 'Lv1：27 → 35', '射撃補正 줄은 그대로');
}

console.log('\n' + pass + ' PASS / ' + fail + ' FAIL');
process.exit(fail ? 1 : 0);
