// 위키 감시의 「다시 받을 페이지」 고르기(wikiwatch.due).
//   node tools/wikiwatch_check.js        (Chrome·서버 없이 돈다)
//
// 왜 (2026-12-05 사용자 결정 — 「2일 규칙이 효과가 있는가」)
//   감시 페이지는 캐시가 2일(REFETCH_DAYS)보다 오래돼야 다시 받았다. 이 간격은 **새 기체**의
//   「두 번 연속 같으면 다 채워졌다」 판정을 지키려는 것이다(하루 두 번 배포에 몇 시간 사이로 같은 값을 두 번 보고
//   감시를 떼면 그 뒤 채워지는 무장을 놓친다 — 카풀).
//   그런데 **밸런스 패치로 붙잡아 둔 페이지**(hold, 공지일 + 30일)는 같아도 안 떼므로 간격이 지킬 것이 없고,
//   위키가 하루 중 아무 때나 따라오는데 배포가 2일 동안 다시 안 받았다. 11-26 조정에서 캐시 시각을 손으로
//   늙혀 다시 받게 한 것이 네 번이었다(12-03 둘 · 12-04 · 12-05 트리스리터). 38개를 받는 데 약 1분.
//
// 재는 것
//   ① 붙잡아 둔(until 이 오늘 뒤) 페이지는 캐시가 방금 받은 것이어도 다시 받는다
//   ② 붙잡지 않은 새 기체 페이지는 2일 간격을 지킨다 — 방금 받은 것은 안 받고, 오래된 것은 받는다
//   ③ 붙잡기가 끝난(until 이 지난) 페이지는 새 기체와 같이 간격을 지킨다
//   ④ 캐시가 없는 페이지는 받는다
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const WW = require('./lib/wikiwatch.js');

let pass = 0, fail = 0;
const ok = (label, good, extra) => {
  console.log((good ? '  PASS ' : '  FAIL ') + label + (!good && extra !== undefined ? '  — ' + JSON.stringify(extra) : ''));
  good ? pass++ : fail++;
};

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'wikiwatch-'));
try {
  const dir = path.join(ROOT, 'raw', 'wiki');
  fs.mkdirSync(dir, { recursive: true });
  const DAY = 864e5, now = Date.now();
  const iso = t => new Date(t).toISOString().slice(0, 10);
  const put = (id, ageDays) => {
    const f = path.join(dir, id + '.html');
    fs.writeFileSync(f, '<html></html>');
    const t = (now - ageDays * DAY) / 1000;
    fs.utimesSync(f, t, t);
  };
  put('101', 0.01);   // 붙잡음 · 방금 받음
  put('102', 0.01);   // 새 기체 · 방금 받음
  put('103', 3);      // 새 기체 · 3일 전
  put('104', 0.01);   // 붙잡기 끝남 · 방금 받음
  const watch = {
    101: { since: iso(now - 9 * DAY), sig: 'a', same: 3, until: iso(now + 20 * DAY) },
    102: { since: iso(now), sig: 'b', same: 0 },
    103: { since: iso(now - 5 * DAY), sig: 'c', same: 1 },
    104: { since: iso(now - 40 * DAY), sig: 'd', same: 5, until: iso(now - 2 * DAY) },
    105: { since: iso(now), sig: '', same: 0 }   // 캐시 없음
  };
  const due = new Set(WW.due(ROOT, watch));
  ok('① 붙잡아 둔 패치 페이지는 방금 받았어도 다시 받는다 (was 2일 동안 안 받았다)', due.has('101'), [...due]);
  ok('② 새 기체 페이지 — 방금 받은 것은 간격을 지켜 안 받는다', !due.has('102'), [...due]);
  ok('   새 기체 페이지 — 2일이 지난 것은 받는다', due.has('103'), [...due]);
  ok('③ 붙잡기가 끝난 페이지는 간격을 지킨다', !due.has('104'), [...due]);
  ok('④ 캐시가 없는 페이지는 받는다', due.has('105'), [...due]);
} finally {
  fs.rmSync(ROOT, { recursive: true, force: true });
}

console.log('\n' + pass + ' PASS / ' + fail + ' FAIL');
process.exit(fail ? 1 : 0);
