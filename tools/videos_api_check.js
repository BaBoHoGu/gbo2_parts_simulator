// /api/videos 가 **걸러야 할 것을 거르고, 할당량을 지키는가**.
//   node tools/videos_api_check.js
/* D1 과 유튜브를 시늉으로 끼워 넣는다.
   배포 한 번이 비싸서가 아니라, 여기서 잡히는 버그를 거기서 잡으면 사용자가 먼저 본다.
   (시늉이 진짜 자료를 덮지 않게 — 아무것도 디스크에 쓰지 않는다) */
const path = require('path');
const ROOT = path.join(__dirname, '..').split(path.sep).join('/');
const u = p => 'file:///' + encodeURI(ROOT + '/' + p);

let pass = 0, fail = 0;
const ok = (l, g, x) => { console.log((g ? '  PASS ' : '  FAIL ') + l
  + (!g && x != null ? '  — ' + JSON.stringify(x) : '')); g ? pass++ : fail++; };

/** 아주 작은 D1 시늉 — 이 함수가 쓰는 네 가지 질의만 안다. */
function fakeDB() {
  const videos = new Map(), ytq = new Map();
  const prep = (sql) => ({
    bind(...a) { this.a = a; return this; },
    async first() {
      /* takeQuota — 진짜 질의는 「합이 한도 이하일 때만 올리고 RETURNING」 이다(한 질의).
         처음 줄은 조건 없이 들어간다. 시늉도 그대로 따라간다. */
      if (/INSERT INTO ytq/.test(sql)) {
        const [d, add, cap] = this.a, cur = ytq.get(d);
        if (cur == null) { ytq.set(d, add); return { n: add }; }
        if (cur + add > cap) return null;
        ytq.set(d, cur + add); return { n: cur + add };
      }
      if (/FROM videos/.test(sql)) return videos.get(this.a[0]) || null;
      if (/FROM ytq/.test(sql)) { const n = ytq.get(this.a[0]); return n == null ? null : { n }; }
      return null;
    },
    async run() {
      /* 진짜 질의는 `VALUES (?, ?) … SET n = n + excluded.n` 다 — **더하는 값이 인자로 온다.**
         시늉이 +1 로 굳어 있으면 「유닛으로 센다」를 검사해도 늘 1 이 나와, 기체 수로
         세던 옛 코드도 통과해 버린다. 시늉은 진짜를 따라가야 한다. */
      if (/INSERT INTO ytq/.test(sql)) {
        // refundQuota — 음수를 더하고 0 아래로는 안 내려간다(MAX(0, …))
        const d = this.a[0], add = Number(this.a[1] == null ? 1 : this.a[1]);
        ytq.set(d, Math.max(0, (ytq.get(d) || 0) + add)); return;
      }
      if (/INSERT INTO videos/.test(sql)) {
        videos.set(this.a[0], { data: this.a[1], n: this.a[2], at: this.a[3] }); return;
      }
    },
    async all() { return { results: [] }; }
  });
  return { prepare: prep, async batch(xs) { for (const x of xs) await x.run(); },
           _videos: videos, _ytq: ytq };
}

/** 유튜브 시늉 — 실제로 샜던 제목들을 섞어 둔다. 걸러지는지 보려는 것이다. */
const SEARCH_ITEMS = [
  { id: 'aaa', title: '【バトオペ2】強化内容が"激アツ"過ぎる！！【ヘイズル・アウスラ】', ch: '小倉', views: 42700 },
  { id: 'bbb', title: '『バトオペ２』ヘイズルアウスラ！ヒートブレード強化でテイクダウンと火力の両立', ch: 'オンドレヤス', views: 93134 },
  // ↓ 아래 셋은 **들어오면 안 되는 것**이다
  { id: 'ccc', title: '【バトオペ２】射撃強化されたってことはそういうことゴリね？ヘイズル・アウスラ GAU【解説】', ch: 'トム肉', views: 11361 },
  { id: 'ddd', title: '【ガンプラ】ディテールはポイントを絞れ！【改造】MG ガンダムヘイズルアウスラ', ch: 'Chop', views: 12525 },
  { id: 'eee', title: '『バトオペ２』ドム！最古参機が超強化で', ch: 'x', views: 168356 },
  // ↓ 쓸모 규칙에 걸려야 하는 것들 (사용자 결정: 1,000회 · 3분 · 쇼츠 제외)
  { id: 'fff', title: '【バトオペ2】ギードムくんの日常(スパガン編) #shorts', ch: 'x', views: 18360 },
  // 낮춘 기준(300회)에도 못 미치는 값으로 둔다 — 500 은 조용한 기체에서 **들어오는 게 맞다**
  { id: 'ggg', title: '【バトオペ2】ドム ちょっとだけ', ch: 'x', views: 90 },
  // 2분 하한에 걸리는 길이로 둔다. 하한을 2분으로 내렸을 때 2분 30초짜리가 정당하게
  // 통과해 이 검사가 울었다 — 자가 맞고 시험 자료가 낡았던 경우다.
  { id: 'hhh', title: '【バトオペ2】ドム 短いクリップ', ch: 'x', views: 50000, dur: 'PT1M30S' },
  // 긴 참가형 생방송 — 조회수·길이 하한은 지나지만 파츠 참고용이 아니다(사용자 지적)
  { id: 'iii', title: '【バトオペ2：参加型】なんかドムがかなりいい強化っぽいので', ch: 'x', views: 9947, dur: 'PT7H54M3S' }
];

function fakeFetch(calls) {
  return async (url) => {
    calls.push(String(url));
    if (String(url).includes('/search?')) {
      return { ok: true, async json() { return { items: SEARCH_ITEMS.map(v => ({ id: { videoId: v.id } })) }; } };
    }
    return { ok: true, async json() {
      return { items: SEARCH_ITEMS.map(v => ({
        id: v.id,
        snippet: { title: v.title, channelTitle: v.ch, publishedAt: '2026-09-28T00:00:00Z' },
        statistics: { viewCount: String(v.views) },
        contentDetails: { duration: v.dur || 'PT8M36S' } })) };
    } };
  };
}

const call = (mod, env, ms) =>
  mod.onRequestGet({ request: new Request('https://x/api/videos?ms=' + encodeURIComponent(ms)), env });

(async () => {
  const mod = await import(u('functions/api/videos.js'));
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = fakeFetch(calls);
  try {
    const env = { DB: fakeDB(), YT_API_KEY: 'dummy' };

    // ① 모르는 기체는 거절한다 (우리 키로 아무거나 검색하는 창구가 되면 안 된다)
    const r0 = await call(mod, env, '없는기체');
    ok('모르는 기체를 거절한다', r0.status === 400, { status: r0.status });
    ok('그때 유튜브를 부르지 않는다', calls.length === 0, { 부른횟수: calls.length });

    // ② 정상 — 거를 것은 걸러지는가
    const r1 = await call(mod, env, 'ヘイズル・アウスラ');
    const j1 = await r1.json();
    const ids = j1.videos.map(v => v.id);
    ok('영상을 돌려준다', j1.ok && j1.videos.length > 0, j1);
    ok('GAU 영상이 안 들어온다', !ids.includes('ccc'), ids);
    ok('건프라 영상이 안 들어온다', !ids.includes('ddd'), ids);
    ok('다른 기체(ドム) 영상이 안 들어온다', !ids.includes('eee'), ids);
    /* 화면 차례는 **최신순**이다(사용자 결정). 받아 둔 것을 내줄 때도 다시 세우므로,
       순서를 바꿔도 캐시를 버릴 필요가 없다 — 버리면 기체마다 202유닛이 다시 든다. */
    ok('최신순으로 돌려준다', j1.videos.every((v, i) => i === 0 || Date.parse(j1.videos[i-1].at) >= Date.parse(v.at)),
      j1.videos.map(v => v.at));
    ok('재생 시간을 읽는다', j1.videos[0].len === '8:36', j1.videos[0].len);
    ok('검색어에 게임 이름이 들어간다', calls[0].includes(encodeURIComponent('バトオペ2')), calls[0].slice(0, 90));
    ok('1년 이내로 묶는다', calls[0].includes('publishedAfter'), calls[0].slice(0, 90));
    /* **후보를 50개 받는가.** 25 를 받든 50 을 받든 유닛은 똑같이 100 이다 — 25 만 받고
       있어서 V2건담은 후보 안에 그 기체 영상이 2개밖에 안 들어왔다. 공짜인 것을 안 받고
       있었던 셈이라, 25 로 되돌아가도 「영상이 적네」로만 보이고 아무도 모른다. */
    ok('후보를 50개 받는다 (25든 50이든 유닛은 같다)', calls[0].includes('maxResults=50'), calls[0].slice(0, 90));
    /* **관련도 순으로 받는다.** 조회수 순으로 받으면 「느슨하게 걸린 것 중 조회수 높은 것」
       이 와서, 그 기체와 상관없는 인기 영상이 후보 칸을 다 차지한다 —
       V2건담은 후보 47개 중 그 기체 영상이 2개뿐이었다(웹 검색 기본 정렬로는 20개 중 15개).
       조회수 순서는 우리가 받아 온 뒤 직접 매긴다(videos_check 의 「화면 순서는 조회수 순」). */
    ok('관련도 순으로 받는다 (조회수 순으로 받으면 후보가 남의 인기 영상으로 찬다)',
      calls[0].includes('order=relevance'), calls[0].slice(0, 90));

    /* 할당량은 **유닛으로** 센다. 기체 수로 세면 한 기체에 드는 값이 바뀔 때 어긋난다 —
       실제로 검색을 하나에서 둘로 늘렸을 때(101→201유닛) 세는 쪽이 「기체 수」 그대로여서,
       쓰지도 않은 예산을 남긴 채 먼저 멈췄다. */
    {
      const day = Math.floor((Date.now() - 8 * 3600e3) / 86400e3);
      const used = env.DB._ytq.get(day);
      ok('한 기체에 202유닛을 잡아 둔다 (기체 수가 아니라 유닛)', used === 202, { 잡은값: used });
    }

    // ③ 두 번째는 캐시에서 — 유튜브를 다시 부르지 않아야 한다 (할당량이 걸린 문제다)
    const before = calls.length;
    const r2 = await call(mod, env, 'ヘイズル・アウスラ');
    const j2 = await r2.json();
    ok('두 번째는 유튜브를 다시 안 부른다', calls.length === before, { 추가호출: calls.length - before });
    ok('캐시임을 밝힌다', j2.cached === true, j2);

    /* 받아 둔 것을 **읽을 때도 다시 세우는가.** 순서를 바꾸기 전에 받아 둔 줄은 옛 차례로
       저장돼 있다 — 읽을 때 안 세우면 그 기체만 옛 순서로 보이고, 그걸 고치려면 캐시를
       통째로 버려야 한다(기체마다 202유닛). 일부러 어긋난 차례를 넣어 둔다. */
    {
      const env3 = { DB: fakeDB(), YT_API_KEY: 'dummy' };
      const day = Math.floor((Date.now() - 8 * 3600e3) / 86400e3);
      const stored = [
        { id: 'a', title: 't', ch: 'c', views: 900, at: '2025-01-01T00:00:00Z', sec: 500 },
        { id: 'b', title: 't', ch: 'c', views: 100, at: '2026-09-01T00:00:00Z', sec: 500 }
      ];   // 조회수 차례로 저장돼 있다 (날짜로는 거꾸로)
      env3.DB._videos.set('ドム', { data: JSON.stringify(stored), n: 2, at: Date.now() });
      const rc = await call(mod, env3, 'ドム');
      const jc = await rc.json();
      ok('받아 둔 것도 최신순으로 내준다', jc.cached === true && jc.videos[0].id === 'b',
        { 차례: jc.videos.map(v => v.id) });
    }

    // ④ LV 이 붙어도 같은 칸을 쓴다
    const before2 = calls.length;
    await call(mod, env, 'ヘイズル・アウスラ_LV2');
    ok('LV 을 떼고 같은 캐시를 쓴다', calls.length === before2, { 추가호출: calls.length - before2 });

    // ⑤ 영상이 0개인 기체도 적어 둔다 (안 적으면 열 때마다 할당량을 태운다)
    const r3 = await call(mod, env, 'ドム');     // 시늉 결과에 ドム 영상이 하나 있다
    const j3 = await r3.json();
    /* ドム 칸에는 ドム 영상만, 그리고 **쓸모 규칙에 걸리는 것은 빠진 채로**.
       fff(쇼츠) · ggg(500회) · hhh(2분 30초) 는 전부 ドム 영상이지만 들어오면 안 된다. */
    ok('ドム 칸에는 ドム 영상만', j3.videos.every(v => v.id === 'eee'), j3.videos.map(v => v.id));
    ok('쇼츠·저조회수·짧은 것·긴 생방송이 함수를 통과하지 못한다',
      !j3.videos.some(v => ['fff', 'ggg', 'hhh', 'iii'].includes(v.id)), j3.videos.map(v => v.id));
    /* 게임 카테고리 조건은 뺐다(측정해 보니 득이 없었다) — 들어오면 되레 멀쩡한 것을 잃는다. */
    /* **조용한 기체는 조회수 기준을 낮춘다**(사용자 결정). 9칸을 못 채울 때만이다 —
       영상이 적은 기체는 조회수도 같이 적어서, 인기 기체에 맞춘 선을 그대로 대면
       앗가이 7개·육전형 건담 1개처럼 칸이 빈 채 남는다. 낮춰도 안 늘면 그대로 둔다. */
    {
      const lib = await import(u('functions/lib/videos.js'));
      const quiet = Array.from({ length: 4 }, (_, i) => ({
        id: 'q' + i, title: '【バトオペ2】ドム 解説 ' + i, ch: 'c',
        views: 500, sec: 600, at: '2026-09-28T00:00:00Z' }));
      const r = lib.selectFor('ドム', quiet);
      ok('칸이 비면 조회수 기준을 낮춘다', r.loosened === true && r.list.length === 4,
        { 낮춤: r.loosened, 엄격: r.strict, 느슨: r.loose });

      // 인기 기체(칸이 차는 경우)는 **손대지 않는다** — 낮추면 질 낮은 것이 섞인다
      const many = Array.from({ length: 12 }, (_, i) => ({
        id: 'm' + i, title: '【バトオペ2】ドム 解説 ' + i, ch: 'c',
        views: 5000 + i, sec: 600, at: '2026-09-28T00:00:00Z' }));
      const r2 = lib.selectFor('ドム', [...many, ...quiet]);
      ok('칸이 차면 기준을 안 낮춘다', r2.loosened === false && r2.list.length === lib.TAKE,
        { 낮춤: r2.loosened, 개수: r2.list.length });
      ok('그때 낮은 조회수는 안 들어온다', !r2.list.some(v => v.id.startsWith('q')),
        r2.list.map(v => v.id));

      // 낮춘 기준에도 못 미치면 여전히 뺀다 — 아무거나 들이는 것이 아니다
      const tooLow = quiet.map(v => ({ ...v, views: 90 }));
      const r3 = lib.selectFor('ドム', tooLow);
      ok('낮춘 기준에도 못 미치면 뺀다', r3.list.length === 0, r3.list.map(v => v.views));
    }
    ok('게임 카테고리로 좁히지 않는다', !calls[0].includes('videoCategoryId'), calls[0].slice(0, 120));

    /* **창을 둘로 뒤지는가.** 2년치를 조회수 순으로만 보면 갓 올라온 영상이 영영 안 걸린다
       — 사용자가 지적한 바로 그 문제다. 창이 하나로 되돌아가면 여기서 운다. */
    const searches = calls.filter(c => c.includes('/search?'));
    const afters = [...new Set(searches.map(c => (c.match(/publishedAfter=([^&]+)/) || [])[1]))];
    ok('검색을 두 번 한다 (2년치 + 최근치)', searches.length >= 2, { 검색: searches.length });
    ok('두 검색의 기간이 서로 다르다', afters.length >= 2, afters);
    {
      // 좁은 창이 두 달 안쪽인가 — 「2달 이내」가 사용자가 정한 값이다
      /* 호출마다 밀리초가 달라 같은 창도 서로 다른 글자가 된다 — 앞뒤 두 개를 집으면
         둘 다 좁은 창일 수 있다(실제로 [60,60,730,730] 이 나와 울었다). 최소·최대를 본다. */
      const days = afters.map(a => (Date.now() - Date.parse(decodeURIComponent(a))) / 86400e3);
      const lo = Math.round(Math.min(...days)), hi = Math.round(Math.max(...days));
      ok('좁은 창이 두 달쯤이다', lo >= 55 && lo <= 65, { 좁은: lo, 넓은: hi });
      ok('넓은 창이 두 해쯤이다', hi >= 700 && hi <= 760, { 좁은: lo, 넓은: hi });
    }
    const before3 = calls.length;
    await call(mod, env, 'ドム');
    ok('0개든 아니든 두 번째는 캐시', calls.length === before3, { 추가호출: calls.length - before3 });

    // ⑥ 키가 없으면 꺼졌다고 답한다 (화면은 절을 숨긴다)
    const r4 = await call(mod, { DB: fakeDB() }, 'ドム');
    const j4 = await r4.json();
    ok('키가 없으면 off 로 답한다', j4.ok && j4.off === true && j4.videos.length === 0, j4);

    /* ⑥-2 0개로 받아 둔 것은 7일 뒤 다시 받는다 — 신기체가 출시 직후 받혀 빈 결과가 30일 굳었다(밴디트, 2026-10-22).
       결과가 있는 것은 30일 그대로(할당량). 세 경우를 따로 잰다. */
    {
      const day8 = Date.now() - 8 * 86400e3, day3 = Date.now() - 3 * 86400e3;
      const cases = [['0개 · 8일 전 → 다시 받는다', 0, day8, true], ['0개 · 3일 전 → 받아 둔 것', 0, day3, false],
        ['5개 · 8일 전 → 받아 둔 것(30일)', 5, day8, false]];
      /* 조정 안 된 기체로 잰다 — 갓 조정된 기체는 「패치 뒤 한 번 다시 받기」(⑧)가 따로 걸린다.
         ドム 이 11-26 조정 목록에 들어 8일 전 목록이 다시 받혀 이 단정이 울었다(2026-12-06, 자가 맞고 자료가 낡았던 경우) */
      const Dd = await import(u('functions/lib/dict.js'));
      const quiet = ['ドム', 'ザクⅡ', 'ジム', 'ザクⅠ'].find(n => !Dd.PATCHED.has(n));
      for (const [lb, n, at, refetch] of cases) {
        const envX = { DB: fakeDB(), YT_API_KEY: 'dummy' };
        envX.DB._videos.set(quiet, { data: '[]', n, at, diag: null });
        const before = calls.length;
        await call(mod, envX, quiet);
        ok('빈 결과 재수신 — ' + lb, (calls.length > before) === refetch, { 추가호출: calls.length - before });
      }
    }

    // ⑦ 하루 한도 — 넘으면 유튜브를 안 부르고 busy 로 답한다
    const env2 = { DB: fakeDB(), YT_API_KEY: 'dummy' };
    const day = Math.floor((Date.now() - 8 * 3600e3) / 86400e3);
    env2.DB._ytq.set(day, 9500);          // 한도를 유닛으로 센다 (기체 수가 아니다)
    const n0 = calls.length;
    const r5 = await call(mod, env2, 'ドム');
    const j5 = await r5.json();
    ok('한도를 넘으면 유튜브를 안 부른다', calls.length === n0, { 추가호출: calls.length - n0 });
    ok('그때 busy 로 답한다', j5.ok && j5.busy === true && j5.videos.length === 0, j5);

    // ⑧ 유튜브가 거절하면 이유를 남긴다 (키 틀림/제한/할당량이 서로 다른 일이다)
    globalThis.fetch = async () => ({ ok: false, status: 403,
      async text() { return '{"error":{"errors":[{"reason":"accessNotConfigured"}]}}'; } });
    const env6 = { DB: fakeDB(), YT_API_KEY: 'dummy' };
    const r6 = await call(mod, env6, 'ドム');
    const j6 = await r6.json();
    ok('거절 이유를 그대로 남긴다', j6.err === 'accessNotConfigured', j6);
    /* 거절되면 미리 잡은 202유닛을 **돌려주는가.** 안 돌려주면 키가 틀린 날 47번 만에
       그날 몫이 바닥나, 키를 고쳐도 그날은 영상이 안 떴다(2026-10-19 버그 탐색). */
    ok('거절되면 잡아 둔 유닛을 돌려준다', (env6.DB._ytq.get(day) || 0) === 0, { 남은값: env6.DB._ytq.get(day) });
    // 몇 번을 거절당해도 한도가 바닥나지 않는다
    for (let i = 0; i < 60; i++) await call(mod, env6, 'ドム');
    ok('거절이 60번 쌓여도 한도가 안 준다', (env6.DB._ytq.get(day) || 0) === 0, { 남은값: env6.DB._ytq.get(day) });

    // ⑧-2 망이 끊기면 fetch 가 던진다 — 500 이 아니라 실패 답이어야 한다
    globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
    const env8 = { DB: fakeDB(), YT_API_KEY: 'dummy' };
    let r8, threw = null;
    try { r8 = await call(mod, env8, 'ドム'); } catch (e) { threw = e.message; }
    const j8 = r8 ? await r8.json() : null;
    ok('망이 끊겨도 던지지 않고 network 로 답한다', !threw && j8 && j8.err === 'network', threw || j8);
    ok('그때도 유닛을 돌려준다', (env8.DB._ytq.get(day) || 0) === 0, { 남은값: env8.DB._ytq.get(day) });

    /* ⑨ 상세 조회를 **50개씩 끊는가.** 검색을 둘(각 50) 하므로 최대 100개가 오는데,
       videos.list 는 한 번에 50까지다. 안 끊으면 요청이 통째로 거절돼 **영상이 0개**가 된다
       — 조용히 비는 종류의 고장이라 눈으로는 「영상이 없나 보다」로 보인다. */
    {
      const N = 60;
      const many = Array.from({ length: N }, (_, i) => 'id' + i);
      const seen = [];
      globalThis.fetch = async (url) => {
        const u = String(url);
        if (u.includes('/search?')) {
          return { ok: true, async json() { return { items: many.map(id => ({ id: { videoId: id } })) }; } };
        }
        const got = (u.match(/[?&]id=([^&]*)/) || [])[1] || '';
        const list = decodeURIComponent(got).split(',').filter(Boolean);
        seen.push(list.length);
        if (list.length > 50) return { ok: false, status: 400, async text() { return '{"reason":"tooMany"}'; } };
        return { ok: true, async json() {
          return { items: list.map(id => ({ id,
            snippet: { title: '【バトオペ2】ドム 解説 ' + id, channelTitle: 'c', publishedAt: '2026-09-28T00:00:00Z' },
            statistics: { viewCount: '5000' }, contentDetails: { duration: 'PT9M0S' } })) }; } };
      };
      const r7 = await call(mod, { DB: fakeDB(), YT_API_KEY: 'dummy' }, 'ドム');
      const j7 = await r7.json();
      ok('상세 조회를 50개 이하로 끊는다', seen.length > 0 && seen.every(n => n <= 50), { 끊은크기: seen });
      ok('끊어 받은 것이 전부 쓰인다', j7.diag == null || j7.videos.length === 6, { 개수: j7.videos.length });
      ok('50을 넘겨 거절당하지 않았다', !j7.err, j7.err);
    }
    /* ⑧ 갓 조정된 기체가 패치 당일에 받아 둔 목록 — 일주일이 지나면 **처리기가 실제로** 다시 받는가(2026-12-06).
       유니콘 건담은 11-26 밤에 받은 목록을 30일 썼다. 사전(dict.js)의 PATCHED · PATCH_DATE 를 그대로 쓴다. */
    {
      const D = await import(u('functions/lib/dict.js'));
      const pd = String(D.PATCH_DATE || '').match(/^(\d{4})(\d{2})(\d{2})$/);
      const ms = [...D.PATCHED][0];
      if (!pd || !ms) console.log('  (건너뜀) 사전에 패치 날짜·조정 기체가 없다');
      else {
        const t0 = Date.UTC(+pd[1], +pd[2] - 1, +pd[3]) + 23 * 3600e3;     // 패치 당일 밤
        const settled = Date.now() >= Date.UTC(+pd[1], +pd[2] - 1, +pd[3]) + 7 * 86400e3;
        const db = fakeDB();
        db._videos.set(ms, { data: JSON.stringify([{ id: 'old', title: 't', at: '2026-01-01T00:00:00Z' }]), n: 1, at: t0 });
        const c8 = []; globalThis.fetch = fakeFetch(c8);
        const r8 = await call(mod, { DB: db, YT_API_KEY: 'dummy' }, ms);
        const j8 = await r8.json();
        if (settled) ok('패치 당일에 받아 둔 목록을 일주일 뒤 다시 받는다 (' + ms + ')', c8.length > 0 && !j8.cached, { 부른횟수: c8.length, cached: j8.cached });
        else ok('패치 뒤 일주일 전에는 받아 둔 것을 쓴다 (' + ms + ')', c8.length === 0 && j8.cached === true, { 부른횟수: c8.length });
        /* 다시 받은 뒤에는 또 받지 않는다 */
        const c9 = []; globalThis.fetch = fakeFetch(c9);
        const r9 = await call(mod, { DB: db, YT_API_KEY: 'dummy' }, ms);
        ok('   다시 받은 다음에는 받아 둔 것을 쓴다', c9.length === 0 && (await r9.json()).cached === true, { 부른횟수: c9.length });
      }
    }
  } finally {
    globalThis.fetch = realFetch;
  }
  console.log('\n' + pass + ' PASS / ' + fail + ' FAIL');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
