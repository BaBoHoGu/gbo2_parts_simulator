// 위키 「アップデート履歴」 에서 한 날짜의 조정 내역을 읽는가(tools/lib/wiki_history.js entryHtml · changesIn).
//   node tools/wikihist_check.js        (Chrome·서버 없이 돈다)
//
// 왜 (2026-12-06)
//   위키는 한 날짜를 최상위 줄 두 개로 적기도 한다. entryHtml 은 첫째만 읽어, 조정 내용을 통째로 잃었다.
//     · 내용 없는 「2026/11/26：性能調整」 다음에 내용이 달린 같은 줄 — 티타니아 · 제간[고기동 사양] 11-26
//       (공식이 생략한 수치를 위키에서 채우는 extract_patchnotes 가 두 기체를 「위키 대기」 로 두었다)
//     · 「DP交換窓口に…追加」 와 「性能調整」 을 따로 — 건담 시작 1호기 2020/10/22 등
//   캐시 607쪽 5590개 날짜 중 10곳. 고친 뒤 바뀐 것은 그 10곳(0줄 → N줄)뿐이었다.
//   10곳의 내용은 공식 일본어 공지의 숫자 쌍과 모두 대 보았다(제간 이력의 그레네이드 재장전 「10秒 → 8秒」 만
//   공식 「10.0 → 9.0」 과 다르다 — 위키 이력의 오기, 위키 표와 데이터는 9秒).
//
// 재는 것
//   ① 빈 줄 + 내용 줄 — 내용을 읽는다 (was 0줄)
//   ② 다른 소식 + 조정 — 조정 내용을 읽는다 (was 0줄)
//   ③ 날짜 머리줄은 하나도 남기지 않는다
//   ④ 한 줄짜리 보통 항목 · 0 을 안 채운 날짜(2020/7/21)는 그대로
//   ⑤ 다른 항목 글 속에 나온 날짜(머리가 아닌 자리)는 읽지 않는다 · 2026/11/2 가 2026/11/26 에 걸리지 않는다
'use strict';
const H = require('./lib/wiki_history.js');

let pass = 0, fail = 0;
const ok = (label, good, extra) => {
  console.log((good ? '  PASS ' : '  FAIL ') + label + (!good && extra !== undefined ? '  — ' + JSON.stringify(extra) : ''));
  good ? pass++ : fail++;
};
const ul = (...li) => '<ul>' + li.join(' ') + '</ul>';
const li = (t, kids) => '<li>' + t + (kids || '') + '</li>';
const texts = (sec, d) => (H.changesIn(sec, d) || []).map(l => l.text);

// ① 티타니아 · 제간 꼴
const s1 = ul(
  li('2026/07/23：キャンペーン先行入手として新規追加'),
  li('2026/11/26：性能調整'),
  li('2026/11/26：性能調整', ul(li('機体HP<span id="buff">上昇</span>', ul(li('Lv1：20000 → 22000'))),
    li('近距離パーツスロット<span id="buff">増加</span>', ul(li('Lv1：18 → 19'))))));
const t1 = texts(s1, '2026-11-26');
ok('① 빈 줄 다음의 같은 날짜 — 내용을 읽는다 (was 0줄)', t1.includes('Lv1：20000 → 22000') && t1.includes('Lv1：18 → 19'), t1);
const b1 = (H.changesIn(s1, '2026-11-26') || []).find(l => l.text === '機体HP上昇');
ok('   버프 표식이 남는다', !!b1 && b1.buff === true, b1);

// ② 건담 시작 1호기 꼴
const s2 = ul(
  li('2020/09/03：抽選配給にて Lv3追加'),
  li('2020/10/22：DP交換窓口に Lv1追加'),
  li('2020/10/22：性能調整', ul(li('機体HP<span id="buff">上昇</span>', ul(li('Lv1：15000 → 16000'))))),
  li('2021/06/24：抽選配給にて Lv4追加'));
const t2 = texts(s2, '2020-10-22');
ok('② 다른 소식 다음의 같은 날짜 조정 — 내용을 읽는다 (was 0줄)', t2.includes('Lv1：15000 → 16000'), t2);
ok('   다음 날짜(2021/06/24)까지 넘어가지 않는다', !t2.some(t => /Lv4追加/.test(t)), t2);

ok('③ 날짜 머리줄은 남기지 않는다', ![...t1, ...t2].some(t => /^20\d\d\//.test(t)), [...t1, ...t2]);

// ④ 보통 항목 · 0 안 채운 날짜
const s4 = ul(
  li('2020/7/21：性能調整', ul(li('格闘補正<span id="buff">上昇</span>', ul(li('Lv4：34 → 39'))))),
  li('2021/09/09：DP交換窓口に Lv5追加'));
const t4 = texts(s4, '2020-07-21');
ok('④ 한 줄짜리 항목 · 0 을 안 채운 날짜는 그대로', JSON.stringify(t4) === JSON.stringify(['格闘補正上昇', 'Lv4：34 → 39']), t4);
ok('   없는 날짜는 null', H.changesIn(s4, '2020-07-22') === null);

// ⑤ 글 속의 날짜 · 앞자리가 같은 날짜
const s5 = ul(
  li('2026/11/2：性能調整', ul(li('2026/11/26の調整で再度変更予定'))),
  li('2026/11/26：性能調整', ul(li('威力<span id="buff">上昇</span>', ul(li('Lv1：900 → 1000'))))));
const t5 = texts(s5, '2026-11-26');
ok('⑤ 다른 항목 글 속의 날짜는 읽지 않는다', JSON.stringify(t5) === JSON.stringify(['威力上昇', 'Lv1：900 → 1000']), t5);
const t5b = texts(s5, '2026-11-02');
ok('   2026/11/2 는 2026/11/26 항목을 끌어오지 않는다', H.changesIn(s5, '2026-11-02') !== null && !t5b.some(t => /900 → 1000|威力/.test(t)), t5b);

console.log('\n' + pass + ' PASS / ' + fail + ' FAIL');
process.exit(fail ? 1 : 0);
