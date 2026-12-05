// 위키 스킬 표가 **여러 표로 쪼개져도** 스킬을 다 읽는가(tools/extract_ms_skills.js parseSkills · mendRow).
//   node tools/skilltable_check.js        (Chrome·서버 없이 돈다)
//
// 왜 (2026-12-05 배포 27)
//   위키 원문에서 한 줄에 빈 칸이 하나 더 들어가면 atwiki 가 표를 거기서 끊어 그린다. 트리스리터(2818)는
//   스킬 표가 5개로 쪼개졌고 머리줄은 첫 표에만 있었다. 추출기는 머리줄 없는 표를 버려 스킬 14개 중 2개만 남았고
//   (緊急回避制御 · 高性能バランサー) 그대로 배포됐다.
//   쪼개진 자리의 꼴: ① 빈 <td> 가 하나 더 든 줄(칸 6개) ② 이름·설명 칸이 앞 표의 rowspan 에 있던 줄(첫 칸이 LV)
//   ③ 스킬 LV 칸이 빠진 줄(이름 다음이 기체 LV 「LV1～2」) ④ 머리줄 없는 표 안의 분류 줄(「攻撃」).
//
// 재는 것
//   ① 쪼개진 표(트리스리터 꼴)에서 스킬을 다 읽는다 · 이름·설명을 물려받는다 · 빈 칸을 뺀다 · 분류를 잇는다
//   ② 스킬 LV 칸이 빠진 줄은 남기되 LV 를 짐작하지 않는다(빈칸) — 공식 고정(official.override)이 채운다
//   ③ 한 표짜리 보통 표는 그대로
//   ④ 실데이터 — 트리스리터 스킬이 12개 이상이고, 공식 고정을 얹으면 空中制御プログラム LV1～2 줄이 LV3
'use strict';
const fs = require('fs');
const path = require('path');
const { parseSkills } = require('./extract_ms_skills.js');
const D = require('./lib/dataset.js');
const ROOT = path.join(__dirname, '..');

let pass = 0, fail = 0;
const ok = (label, good, extra) => {
  console.log((good ? '  PASS ' : '  FAIL ') + label + (!good && extra !== undefined ? '  — ' + JSON.stringify(extra) : ''));
  good ? pass++ : fail++;
};

const th = s => '<th>' + s + '</th>', td = s => '<td>' + s + '</td>';
const tr = cells => '<tr>' + cells.join('') + '</tr>';
const HEAD = tr(['スキル', 'レベル', '機体LV', '効果', '説明'].map(th));
const CAT = c => tr(['<th colspan="5">' + c + '</th>']);

// 트리스리터 2818 의 쪼개진 꼴을 줄인 것
const split =
  '<table>' + HEAD + CAT('足回り')
  + tr([th('緊急回避制御'), td('LV2'), td('LV1～'), td('回避A'), td('説明A')])
  + tr([th('高性能バランサー'), td('LV1'), td('LV1～'), td('着地B'), td('説明B')]) + '</table>'
  + '<table>' + tr([th('強制噴射装置'), td('LV3'), td('LV1～2'), td('噴射C'), td(''), td('説明C')]) + '</table>'
  + '<table>' + tr([td('LV4'), td('LV3～'), td('噴射C4')]) + '</table>'
  + '<table>' + tr([th('空中制御プログラム'), td('LV1～2'), td('空中D'), td('説明D')]) + '</table>'
  + '<table>' + tr([td('LV4'), td('LV3～'), td('空中D4'), td('説明D')])
  + tr([th('高性能AMBAC'), td('LV2'), td('LV1～'), td('宇宙E'), td('説明E')])
  + CAT('攻撃')
  + tr([th('格闘連撃制御'), td('LV1'), td('LV1～'), td('連撃F'), td('')]) + '</table>';

const got = parseSkills(split);
const find = (name, lv) => got.find(s => s.name === name && (lv === undefined || s.lv === lv));
ok('① 쪼개진 표에서 스킬 줄을 다 읽는다 (was 2)', got.length === 8, got.map(s => s.name + ' ' + s.lv));
const c3 = find('強制噴射装置', 'LV3');
ok('   빈 칸이 하나 더 든 줄 — 효과·설명이 제 칸에', !!c3 && c3.eff === '噴射C' && c3.desc === '説明C', c3);
const c4 = find('強制噴射装置', 'LV4');
ok('   첫 칸이 LV 인 줄 — 앞 스킬 이름·설명을 물려받는다', !!c4 && c4.msLv === 'LV3～' && c4.eff === '噴射C4' && c4.desc === '説明C', c4);
const d4 = find('空中制御プログラム', 'LV4');
ok('   이름만 빠진 이어짐 줄 — 설명은 제 것', !!d4 && d4.eff === '空中D4' && d4.desc === '説明D', d4);
ok('   머리줄 없는 표의 분류 줄을 잇는다(格闘連撃制御 = 攻撃, 高性能AMBAC = 足回り)',
  (find('格闘連撃制御') || {}).cat === '攻撃' && (find('高性能AMBAC') || {}).cat === '足回り', got.map(s => s.cat + ':' + s.name));

const d3 = got.find(s => s.name === '空中制御プログラム' && s.msLv === 'LV1～2');
ok('② 스킬 LV 칸이 빠진 줄 — 남기고 LV 는 비운다(짐작 안 함)', !!d3 && d3.lv === '' && d3.eff === '空中D' && d3.desc === '説明D', d3);

const plain = '<table>' + HEAD + CAT('防御')
  + tr([th('マニューバーアーマー'), td('LV1'), td('LV1～'), td('効果G'), td('')])
  + tr([th('<a>高性能レーダー?</a>'), td('LV2'), td('LV1～'), td('効果H'), td('説明H')]) + '</table>'
  + '<table>' + tr([td('関係ない表'), td('LV1')]) + '</table>';
const p = parseSkills(plain);
ok('③ 보통 표는 그대로 — 뒤따르는 짧은 줄은 앞 스킬로 붙지 않는다',
  p.length === 2 && p[1].name === '高性能レーダー' && p[1].desc === '説明H', p);

const all = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'ms_skills.json'), 'utf8'));
const rows = () => ((all['トーリス・リッター'] || [])[0] || {}).skills || [];
ok('④ 실데이터 — 트리스리터 스킬이 12개 이상 (배포 27 은 2)', rows().length >= 12, rows().map(s => s.name));
D.applyOfficialPins(ROOT, { weapons: {}, msSkills: all, msData: [] });
const air = rows().filter(s => s.name === '空中制御プログラム').map(s => s.lv + '@' + s.msLv);
ok('   공식 고정을 얹으면 空中制御プログラム 이 LV3(LV1～2) · LV4(LV3～)', air.includes('LV3@LV1～2') && air.includes('LV4@LV3～'), air);

console.log('\n' + pass + ' PASS / ' + fail + ' FAIL');
process.exit(fail ? 1 : 0);
