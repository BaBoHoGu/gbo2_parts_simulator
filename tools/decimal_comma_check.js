// 무장 수치에 쉼표 소수점(「3,5秒」)이 남아 있지 않은가.
//   node tools/decimal_comma_check.js
//
// ■ 왜 — 2026-12-03: 위키가 하이젠슬레이 부스티드 라이플 발사 간격을 「3,5秒」 로 적었다(공식은 3.5초).
//   앱의 정규식은 「([\d.]+)\s*秒」 라 「5秒」 만 읽어 5초로 셌다 — DPS 가 조용히 틀린다.
//   같은 오기가 4건 있었다. 수집 입구(extract_weapons 의 halfDigits)에서 「3.5秒」 로 맞춘다.
// ■ 자 — weapons.json 의 info · levels 전체에서 「숫자,숫자1~2자리 秒」 를 센다. 0 이어야 한다.
//   천 단위 쉼표(「1,500」)는 3자리라 걸리지 않는다.
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

let pass = 0, fail = 0;
const ok = (label, good, extra) => {
  console.log((good ? '  PASS ' : '  FAIL ') + label + (!good && extra !== undefined ? '  — ' + JSON.stringify(extra) : ''));
  good ? pass++ : fail++;
};

const W = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'weapons.json'), 'utf8'));
const RE = /\d[,，]\d{1,2}\s*秒/;
const hits = [];
let cells = 0;
const walk = (v, where) => {
  if (v == null) return;
  if (typeof v === 'object') { for (const [k, x] of Object.entries(v)) walk(x, where + '.' + k); return; }
  cells++;
  if (RE.test(String(v))) hits.push(where + ' = ' + v);
};
for (const [id, e] of Object.entries(W)) for (const w of e.weapons || []) {
  walk(w.info, id + ' ' + w.name + ' info');
  walk(w.levels, id + ' ' + w.name + ' levels');
}
ok('무장 수치 칸을 실제로 셌다 (검사가 헛돌지 않게)', cells > 10000, { 칸: cells });
ok('쉼표 소수점(「3,5秒」)이 남은 칸이 없다', hits.length === 0, hits.slice(0, 6));

console.log('\n' + (fail ? 'FAIL' : 'OK') + '  쉼표 소수점 ' + pass + '/' + (pass + fail));
process.exit(fail ? 1 : 0);
