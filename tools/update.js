// 신규/변경 기체를 감지해 데이터를 받고 추출·재빌드까지 자동으로 한다.
//   node tools/update.js            감지 → 변경 있으면 받기·추출·재빌드
//   node tools/update.js --check    감지만 하고 리포트 (반영 안 함)
//
// 출처
//   기체 스탯·wiki_url : https://gbo2.jp/data/msData.json  (공식 데이터 미러)
//   커스텀 파츠·강화   : gbo2.jp 앱 번들 (/assets/index-*.js)
//   무장·스킬·격투방향 : 일본 위키 (raw/wiki, msData 의 wiki_url 로 받음)
//   이미지             : gbo2.jp/images
const fs = require('fs');
const path = require('path');
const https = require('https');
const { resolvePageIds, nameKey, fetchWikiUrl } = require('./lib/wiki_fetch.js');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const REMOTE = path.join(ROOT, 'raw', 'remote');
const CHECK_ONLY = process.argv.includes('--check');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
  + '(KHTML, like Gecko) Chrome/120.0 Safari/537.36';

const rd = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const rdJson = (...p) => JSON.parse(rd(...p));

function get(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'ja,en' } }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects < 3) {
        res.resume();
        return resolve(get(new URL(res.headers.location, url).href, redirects + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode + ' ' + url)); }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.setTimeout(30000, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

const run = (script, args = []) => {
  console.log(`\n▶ ${script} ${args.join(' ')}`.trimEnd());
  execFileSync(process.execPath, [path.join('tools', script), ...args], { cwd: ROOT, stdio: 'inherit' });
};

// 실패해도 예외를 던지지 않고 종료 코드만 돌려준다 (검증처럼 "실패=경고"인 단계용).
const runSoft = (script, args = []) => {
  console.log(`\n▶ ${script} ${args.join(' ')}`.trimEnd());
  try { execFileSync(process.execPath, [path.join('tools', script), ...args], { cwd: ROOT, stdio: 'inherit' }); return 0; }
  catch (e) { return e.status ?? 1; }
};

const pageId = url => (String(url || '').match(/pages\/(\d+)\.html/) || [])[1];
// 변경 감지에 쓰는 계산 관련 필드 (표기·설명 등 잡음은 뺀다)
const STAT_KEYS = ['属性', 'コスト', 'HP', '耐実弾補正', '耐ビーム補正', '耐格闘補正',
  '射撃補正', '格闘補正', 'スピード', '高速移動', 'スラスター',
  '旋回_地上_通常時', '旋回_宇宙_通常時', '近スロット', '中スロット', '遠スロット'];

// 적용한 밸런스 패치 날짜 기록 (새 패치가 있을 때만 해당 기체 페이지를 다시 받는다)
const PATCH_FILE = path.join(ROOT, 'data', 'patch.json');
const readPatchApplied = () => { try { return rdJson('data', 'patch.json').applied || ''; } catch { return ''; } };

/**
 * 위키 첫 페이지의 「パラメータ調整」(밸런스 패치) 목록을 읽어,
 * 최근 패치들의 날짜와 조정된 "기체 페이지" ID(현재 msData 에 있는 것만)를 돌려준다.
 * 무장 밸런스 변경은 기체 스탯이 안 바뀌어 다른 방법으론 못 잡는다 — 이 목록이 유일한 신호.
 */
async function detectPatch(msList) {
  try {
    // 평문 https 는 Cloudflare 가 403 을 준다(실측). try/catch 가 이를 삼켜
    // '패치 없음'으로 조용히 넘어가는 바람에, 위키에 올라온 밸런스 조정이
    // 하나도 반영되지 않고 있었다. 헤드리스 경로로 받는다.
    const html = await fetchWikiUrl('https://w.atwiki.jp/battle-operation2/');
    if (!html) { console.log('  ⚠ 위키 첫 페이지를 받지 못해 밸런스 패치 감지를 건너뜁니다.'); return { date: '', ids: [] }; }
    const start = html.search(/パラメータ調整/);
    if (start < 0) { console.log('  ⚠ 위키에서 「パラメータ調整」 목록을 찾지 못했습니다.'); return { date: '', ids: [] }; }
    const rest = html.slice(start + 10);
    const endRel = rest.search(/<h3[ >]/);            // 다음 대분류 전까지
    const seg = endRel < 0 ? rest : rest.slice(0, endRel);
    const date = [...seg.matchAll(/(\d{8})アプデ分/g)].map(m => m[1]).sort().pop() || '';
    const msIds = new Set();
    for (const m of msList) { const id = (String(m.wiki_url || '').match(/pages\/(\d+)/) || [])[1]; if (id) msIds.add(id); }
    const ids = [...new Set([...seg.matchAll(/pages\/(\d+)\.html/g)].map(m => m[1]))].filter(id => msIds.has(id));
    return { date, ids };
  } catch (e) { return { date: '', ids: [], error: e.message }; }
}

(async () => {
  fs.mkdirSync(REMOTE, { recursive: true });
  console.log('■ gbo2.jp 최신 데이터를 확인합니다…');

  // 1) 원격 msData 내려받아 비교
  const remoteBuf = await get('https://gbo2.jp/data/msData.json');
  fs.writeFileSync(path.join(REMOTE, 'msData.json'), remoteBuf);
  const remote = JSON.parse(remoteBuf.toString('utf8'));
  const local = rdJson('data', 'msData.json');

  const localByName = new Map(local.map(m => [m.MS名, m]));
  const remoteNames = new Set(remote.map(m => m.MS名));

  const added = remote.filter(m => !localByName.has(m.MS名));
  const removed = local.filter(m => !remoteNames.has(m.MS名));
  const changed = [], otherChanged = [];
  for (const m of remote) {
    const o = localByName.get(m.MS名);
    if (!o) continue;
    const diff = STAT_KEYS.filter(k => m[k] !== o[k]);
    // 강화리스트(fullst)만 리밸런싱돼도 감지되도록 함께 비교한다.
    if (JSON.stringify(m.fullst) !== JSON.stringify(o.fullst)) diff.push('fullst');
    if (diff.length) changed.push({ ms: m, diff });
    /* 위 16칸 밖만 바뀐 것(카운터 · 필요 계급 · DP · 리사이클 티켓 · 레어도 …) — 예전엔 아무도 안 봐서 파일을
       안 받았고, 옛값이 계속 남았다. 밴디트 카운터 「特殊」 가 gbo2.jp·위키는 「連続格闘」 인데 며칠째 그대로였고,
       같은 식으로 17기가 옛값이었다(2026-10-22 검증). 스탯 변경과 섞지 않는다 — changed 는 위키 재수신에도 쓰인다. */
    else {
      const other = [...new Set([...Object.keys(m), ...Object.keys(o)])]
        .filter(k => JSON.stringify(m[k]) !== JSON.stringify(o[k]));
      if (other.length) otherChanged.push({ ms: m, diff: other });
    }
  }

  // 2) 앱 번들(파츠·강화) 변경 확인 — 번들을 받아 임시 폴더에 추출하고 내용을 실제 대조한다
  let partsChanged = false, remoteAppOk = false;
  try {
    const home = (await get('https://gbo2.jp/')).toString('utf8');
    const asset = (home.match(/\/assets\/index-[\w-]+\.js/) || [])[0];
    if (asset) {
      const bundle = await get('https://gbo2.jp' + asset);
      fs.writeFileSync(path.join(REMOTE, 'app.js'), bundle);
      remoteAppOk = true;
      const tmp = path.join(REMOTE, 'extract');
      fs.mkdirSync(tmp, { recursive: true });
      execFileSync(process.execPath,
        [path.join('tools', 'extract_data.js'), path.join(REMOTE, 'app.js'), tmp],
        { cwd: ROOT, stdio: 'ignore' });
      const same = f => fs.existsSync(path.join(tmp, f)) &&
        fs.readFileSync(path.join(tmp, f), 'utf8') === fs.readFileSync(path.join(ROOT, 'data', f), 'utf8');
      partsChanged = !(same('parts.json') && same('fullst.json'));
      const cnt = j => Object.values(JSON.parse(fs.readFileSync(path.join(tmp, j), 'utf8'))).reduce((a, b) => a + b.length, 0);
      const localCnt = Object.values(rdJson('data', 'parts.json')).reduce((a, b) => a + b.length, 0);
      console.log(`  파츠: 현재 ${localCnt}개 / 원격 ${cnt('parts.json')}개` + (partsChanged ? '  ← 변경' : ''));
    }
  } catch (e) {
    console.log('  (앱 번들 확인 건너뜀: ' + e.message + ')');
  }

  // 2.5) 위키 밸런스 패치 감지 — 무장 누적치·위력 등은 기체 스탯이 안 바뀌어 msData 로는
  //      못 잡는다. 위키 첫 페이지의 「パラメータ調整」 목록(조정 기체)만 보고, 새 패치면
  //      해당 기체 페이지만 다시 받아 무장을 갱신한다. (전체 재수신 불필요)
  const patch = await detectPatch(remote);
  const patchApplied = readPatchApplied();
  const patchNew = !!(patch.date && patch.date !== patchApplied);

  // 3) 리포트
  console.log('\n■ 변경 요약');
  console.log(`  기체  현재 ${local.length} / 원격 ${remote.length}`);
  console.log(`  신규  ${added.length}`);
  added.forEach(m => console.log(`     + ${m.MS名}  (${m.属性} 코스트${m.コスト})  ${m.wiki_url}`));

  // wiki_url 이 빈 기체는 무장·스킬을 못 받아온다(gbo2.jp 가 링크 없이 넣는 신기체 — 예: ゴトラタン).
  // override 에 wiki_url 을 넣으면 extract 가 매핑하므로, 안 넣은 것만 경고한다.
  {
    let ov = {}; try { ov = rdJson('data', 'msData.override.json'); } catch { /* 없어도 됨 */ }
    const noUrl = remote.filter(m => !String(m.wiki_url || '').trim() && !(ov[m.MS名] && ov[m.MS名].wiki_url));
    if (noUrl.length) {
      console.log(`  ⚠ wiki_url 없음 ${noUrl.length}기 — 이대로면 무장·스킬이 누락됩니다.`);
      console.log(`     위키에서 페이지 ID 를 찾아 data/msData.override.json 에 "wiki_url" 을 넣으세요:`);
      noUrl.slice(0, 10).forEach(m => console.log(`     ! ${m.MS名}  (${m.属性} 코스트${m.コスト})`));
    }
  }
  console.log(`  스탯 변경  ${changed.length}`);
  changed.slice(0, 20).forEach(c => {
    const o = localByName.get(c.ms.MS名);
    // fullst 는 객체 배열이라 값 대신 라벨만 보여 준다
    const parts = c.diff.map(k => k === 'fullst' ? '강화리스트' : `${k} ${o[k]}→${c.ms[k]}`);
    console.log(`     ~ ${c.ms.MS名}: ${parts.join(', ')}`);
  });
  if (changed.length > 20) console.log(`     … 외 ${changed.length - 20}건`);
  if (otherChanged.length) {
    console.log(`  기타 칸 변경  ${otherChanged.length}  (카운터 · 필요 계급 · DP 등 — 스탯 아님)`);
    otherChanged.slice(0, 8).forEach(c => console.log(`     · ${c.ms.MS名}: ${c.diff.join(', ')}`));
    if (otherChanged.length > 8) console.log(`     … 외 ${otherChanged.length - 8}건`);
  }
  console.log(`  삭제  ${removed.length}` + (removed.length ? '  ' + removed.slice(0, 5).map(m => m.MS名).join(', ') : ''));
  console.log(`  파츠 변경  ${partsChanged ? '있음' : '없음'}`);
  console.log(`  밸런스 패치  ${patch.date || '(확인 실패)'}`
    + (patchNew ? `  ← 새 패치 (조정 기체 ${patch.ids.length}개 무장 갱신)` : ' (이미 반영)'));

  // 무장·스킬이 비어 있거나 wiki_url 이 없는 기체를 매 실행 재점검한다(A·진단).
  // → gbo2.jp 가 먼저 패치되고 위키가 늦어도, 위키가 채워지는 다음 실행에서 자동 완성된다.
  const baseName = n => String(n).replace(/_LV\d+$/, '');
  let ovNow = {}; try { ovNow = rdJson('data', 'msData.override.json'); } catch { /* 없어도 됨 */ }
  const weapNow = (() => { try { return rdJson('data', 'weapons.json'); } catch { return {}; } })();
  const sklNow = (() => { try { return rdJson('data', 'ms_skills.json'); } catch { return {}; } })();
  const urlOf = m => (ovNow[m.MS名] && ovNow[m.MS名].wiki_url) || m.wiki_url || '';
  // M1: 받아봤지만 위키가 여전히 빈 페이지는 24시간 재시도 안 함 → 미완성 기체가 있어도
  //     매 실행 전체 재빌드로 폭주하지 않게 한다(run.ps1 을 실제로 "가볍게" 유지).
  const RETRY_MS = 24 * 3600 * 1000;
  let attempts = {}; try { attempts = rdJson('data', 'wiki_attempts.json'); } catch { /* 없어도 됨 */ }
  const triedRecently = key => attempts[key] && (Date.now() - attempts[key] < RETRY_MS);

  /* 위키 점검(무장 누락 · 감시 · 순회)은 **additions 기체까지** 본다. 예전엔 gbo2.jp 목록만 봐서,
     미러보다 먼저 위키 값으로 넣은 기체(마그나 마텔 2026-10-19)는 위키 페이지를 한 번도 받지 않아
     무장·스킬이 영영 비었다. 신규·삭제 비교(added/removed)에는 넣지 않는다 — 그건 미러 기준이다.
     같은 이름이 미러에 생기면 additions 쪽은 빠진다(mergeMsAdditions 와 같은 규칙). */
  const { mergeMsAdditions } = require('./lib/dataset.js');
  const wikiList = remote.slice();
  mergeMsAdditions(ROOT, wikiList);

  const emptyUrlAll = remote.filter(m => !String(urlOf(m)).trim());
  const emptyUrlMechs = emptyUrlAll.filter(m => !triedRecently('n:' + m.MS名));   // 이번에 조회할 것
  const seenBase = new Set();
  const staleAll = wikiList.filter(m => {
    const b = baseName(m.MS名); if (seenBase.has(b)) return false; seenBase.add(b);
    const id = pageId(urlOf(m)); if (!id) return false;      // 빈 url 은 emptyUrl 이 담당
    return !weapNow[id] || !(weapNow[id].weapons || []).length || !sklNow[b];
  });
  const staleMechs = staleAll.filter(m => !triedRecently('p:' + pageId(urlOf(m))));
  const skipped = (emptyUrlAll.length - emptyUrlMechs.length) + (staleAll.length - staleMechs.length);

  /* (A2) **덜 채워진 채 굳는 것**을 막는다 — 위 staleAll 은 「무장이 있냐 없냐」만 본다.
     위키는 새 기체의 틀을 먼저 만들고 며칠에 걸쳐 채우므로, 그 사이 한 번 긁히면
     무장이 1개라도 들어와 그 뒤로 영영 다시 안 본다(카풀 두 기체에서 5종이 빠져 있었다).
     그래서 새로 받은 페이지는 **값이 두 번 연속 같아질 때까지** 다시 받는다.
     규칙과 끝나는 조건은 lib/wikiwatch.js 에 있다. */
  const WW = require('./lib/wikiwatch.js');
  const baseByPage = new Map();
  for (const m of wikiList) {
    const id = pageId(urlOf(m));
    if (id && !baseByPage.has(id)) baseByPage.set(id, baseName(m.MS名));
  }
  let watch = WW.load(ROOT);
  let seeded = 0;
  if (!Object.keys(watch).length) {
    // 처음 도입 — 기체 추가 시점을 기록해 둔 적이 없어 페이지 번호가 큰 쪽(=최근)부터 본다
    watch = WW.seed([...baseByPage.keys()]);
    seeded = Object.keys(watch).length;
  }
  /* 최근 조정 공지(data/patchnotes.json, 공지일 + HOLD_DAYS 안)의 기체 페이지는 감시에 **붙잡아 둔다**(WW.hold).
     위키가 패치를 덜 고친 채 두 번 같은 값이 나와도 떼지 않는다 — 떼면 고친 뒤에도 몇 주를 못 본다(2026-10-30 점검). */
  let held = 0;
  try {
    const pn = rdJson('data', 'patchnotes.json');
    const pageByBase = new Map([...baseByPage].map(([id, b]) => [String(b).normalize('NFC'), id]));
    const cutoff = new Date(Date.now() - WW.HOLD_DAYS * 864e5).toISOString().slice(0, 10);
    for (const p of (pn && pn.patches) || []) {
      if (!p.date || p.date < cutoff) continue;
      const until = new Date(Date.parse(p.date + 'T00:00:00Z') + WW.HOLD_DAYS * 864e5).toISOString().slice(0, 10);
      const ids = (p.adjusted || []).map(a => pageByBase.get(String(a.ms || '').normalize('NFC'))).filter(Boolean);
      WW.hold(watch, ids, until); held += ids.length;
    }
  } catch (e) { console.log('  (패치 조정 페이지 붙잡기 건너뜀: ' + e.message + ')'); }
  const watchIds = WW.due(ROOT, watch);
  if (held) console.log(`  · 최근 조정 공지의 기체 페이지 ${held}개는 위키가 따라올 때까지(공지일 + ${WW.HOLD_DAYS}일) 감시합니다`);
  /* 감시에서 뗀 뒤에도 아주 가끔 돌아본다 — 캐시가 가장 오래된 것부터 ROLL 개.
     감시는 「값이 굳으면」 끝나므로, 그 뒤 위키가 고친 것은 밸런스 패치에 이름이
     오르지 않는 한 영영 안 본다. 오래된 캐시는 조용히 썩는다(ガンダムDX 가 그랬다). */
  const ROLL = 10;
  const rollIds = WW.roll(ROOT, [...baseByPage.keys()], ROLL, new Set(watchIds));

  if (emptyUrlAll.length) {
    console.log(`  ⚠ wiki_url 없음  ${emptyUrlAll.length}기 (무장·스킬 누락)`
      + (emptyUrlMechs.length ? ' — 위키에서 페이지 자동 조회 시도' : ''));
    emptyUrlAll.slice(0, 8).forEach(m => console.log(`     ! ${m.MS名}  (${m.属性} 코스트${m.コスト})`));
  }
  if (staleAll.length) console.log(`  ⚠ 무장/스킬 누락  ${staleAll.length}기`
    + (staleMechs.length ? ` — ${staleMechs.length}기 재수신` : ''));
  if (skipped && !CHECK_ONLY) console.log(`  (최근 24h 시도했으나 위키가 여전히 빈 ${skipped}건은 건너뜀 — data/wiki_attempts.json)`);
  if (seeded) console.log(`  · 위키 감시 목록을 처음 만듭니다 — 최근 기체 ${seeded}개부터 지켜봅니다.`);
  if (watchIds.length) console.log(`  · 아직 채워지는 중일 수 있는 페이지 ${watchIds.length}개를 다시 받습니다`
    + ` (감시 ${Object.keys(watch).length}개 — data/wiki_watch.json)`);
  if (rollIds.length) console.log(`  · 캐시가 가장 오래된 ${rollIds.length}개도 돌아봅니다 (순회 — 전체 한 바퀴에 약 ${Math.ceil(baseByPage.size / ROLL)}번)`);

  /* 받을 위키 페이지 — 반영(c)과 확인(--check)이 **같은 목록**을 쓴다.
     log=false 면 안내 줄을 안 찍는다(확인에서 한 번, 반영에서 또 찍지 않게). */
  function wikiTargets(staleList, log) {
    const ids = new Set();
    /* **감시에 올릴 것은 따로 모은다.** 받는 것과 감시하는 것은 다른 일이다 —
       예전엔 받은 페이지를 전부 감시에 넣어, 순회로 훑은 **오래된 기체까지** 딸려 들어갔다.
       그 결과 감시 목록이 189개로 불어났고 그 중 80개가 육전형 건담·돔 같은 옛 기체였다.
       감시의 이유는 「위키가 **아직 채우는 중**이라 며칠 뒤 값이 달라진다」 하나뿐이다.
       그런 기체는 둘이다: **새로 들어온 기체**와 **방금 패치로 조정된 기체**. */
    const watchAdd = new Set();
    for (const m of added) {
      const id = pageId(urlOf(m));
      if (id) { ids.add(id); watchAdd.add(id); }
    }
    for (const c of changed) { const id = pageId(urlOf(c.ms)); if (id) ids.add(id); }
    // 밸런스 패치로 무장이 바뀐 기체.
    // patchNew 만 보면, 감지가 실패한 채 patch.json 만 새 날짜로 적힌 적이 있을 때
    // 그 패치는 영영 안 받아진다(실제로 위키가 403 을 주던 동안 그렇게 됐다).
    // 그래서 '캐시가 패치 날짜보다 오래된' 페이지는 언제나 다시 받는다 — 스스로 복구된다.
    if (patch.date) {
      const stamp = Date.parse(patch.date.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3T00:00:00+09:00'));
      let stale = 0;
      for (const id of patch.ids) {
        // 패치 직후 위키는 수치를 며칠에 걸쳐 채운다 — 신규 기체와 같은 이유로 지켜본다
        if (patchNew) { ids.add(id); watchAdd.add(id); continue; }
        const f = path.join(ROOT, 'raw', 'wiki', id + '.html');
        let mt = 0;
        try { mt = fs.statSync(f).mtimeMs; } catch { mt = 0; }
        if (!mt || (stamp && mt < stamp)) { ids.add(id); stale++; }
      }
      if (log && !patchNew && stale) console.log(`  · 조정 기체 캐시가 패치(${patch.date})보다 오래돼 ${stale}개를 다시 받습니다.`);
    }
    for (const m of staleList) { const id = pageId(urlOf(m)); if (id) ids.add(id); }    // A: 누락 기체
    for (const m of emptyUrlMechs) { const id = pageId(urlOf(m)); if (id) ids.add(id); } // B: 방금 연결된 기체
    for (const id of watchIds) ids.add(id);                                                // A2: 아직 채워지는 중
    for (const id of rollIds) ids.add(id);                                                 // A3: 오래된 것 순회
    return { targetIds: [...ids], watchAdd };
  }

  const nothing = !added.length && !changed.length && !otherChanged.length && !removed.length && !partsChanged && !patchNew
    && !emptyUrlMechs.length && !staleMechs.length && !watchIds.length && !rollIds.length;
  if (nothing) { console.log('\n✔ 이미 최신 상태입니다.'); return; }
  if (CHECK_ONLY) {
    /* 「업데이트 확인」 은 위키까지 본다(사용자 지시 2026-12-09). 예전 --check 는 gbo2.jp 만 비교하고
       위키는 「다시 받습니다」 라고 목록만 찍어, 무장 수치 조정·누락 기체가 채워졌는지는 반영을 돌려야만 알 수 있었다.
       캐시(raw/wiki)와 data/ 는 건드리지 않는다 — 임시 폴더에 받아 추출하고 지금 데이터와 견준다.
       24h 재시도 막이(wiki_attempts)도 확인에서는 무시한다 — 기록을 남기지 않으니 폭주할 일이 없다. */
    await wikiCheck(wikiTargets(staleAll, false).targetIds);
    console.log('\n(--check: 감지만 하고 반영하지 않았습니다. 반영하려면 --check 없이 실행하세요.)');
    return;
  }

  async function wikiCheck(ids) {
    if (!ids.length) return;
    const os = require('os');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gbo2-check-'));
    const wikiDir = path.join(tmp, 'wiki');
    fs.mkdirSync(wikiDir);
    const env = { ...process.env, GBO2_WIKI_DIR: wikiDir, GBO2_DATA_OUT: tmp };
    const quiet = (script, args) => execFileSync(process.execPath, [path.join('tools', script), ...args],
      { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] }).toString('utf8');
    console.log(`\n■ 위키 확인 — 페이지 ${ids.length}개를 받아 지금 데이터와 견줍니다 (캐시·데이터는 그대로)`);
    try {
      const log = quiet('fetch_wiki.js', ['--pages=' + ids.join(','), '--force']);
      const sum = (log.match(/완료 — .*/) || [''])[0];
      if (sum) console.log('  ' + sum);
      const failLines = (log.split('실패 목록:')[1] || '').trim();
      if (failLines) console.log('  받기 실패:\n    ' + failLines.split(/\r?\n/).map(s => s.trim()).join('\n    '));
      const got = new Set(fs.readdirSync(wikiDir).filter(f => f.endsWith('.html')).map(f => f.slice(0, -5)));
      if (!got.size) { console.log('  ⚠ 받은 페이지가 없어 위키 비교를 못 했습니다.'); return; }
      quiet('extract_weapons.js', ['--merge']);
      quiet('extract_ms_skills.js', ['--merge']);
      const weapNew = JSON.parse(fs.readFileSync(path.join(tmp, 'weapons.json'), 'utf8'));
      const sklNew = JSON.parse(fs.readFileSync(path.join(tmp, 'ms_skills.json'), 'utf8'));
      const { diffWeapons, diffSkills } = require('./lib/wikidiff.js');
      let nChanged = 0;
      const stillEmpty = [];
      for (const id of ids) {
        if (!got.has(id)) continue;
        const b = baseByPage.get(id) || ('페이지 ' + id);
        const lines = [...diffWeapons((weapNow[id] || {}).weapons, (weapNew[id] || {}).weapons),
          ...diffSkills(sklNow[b], sklNew[b])];
        if (!((weapNew[id] || {}).weapons || []).length || !sklNew[b]) stillEmpty.push(b);
        if (lines.length) {
          nChanged++;
          console.log(`  ● ${b}  (pages/${id})`);
          lines.slice(0, 10).forEach(l => console.log('     ' + l));
          if (lines.length > 10) console.log(`     … 외 ${lines.length - 10}줄`);
        }
      }
      console.log(`  무장·스킬이 바뀐 기체  ${nChanged}` + (nChanged ? '  (반영하면 들어갑니다)' : '  (받은 페이지 전부 지금 데이터와 같음)'));
      if (stillEmpty.length) console.log(`  ⚠ 위키에 아직 무장/스킬이 비어 있음 ${stillEmpty.length}기: ${stillEmpty.slice(0, 6).join(', ')}`);
    } catch (e) {
      console.log('  ⚠ 위키 확인 실패: ' + String(e.message).split('\n')[0]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  // 4) 반영 — 변경 종류에 따라 필요한 단계만 실행한다.
  console.log('\n■ 변경을 반영합니다…');
  const msChanged = added.length || changed.length || otherChanged.length || removed.length;

  // (a) 파츠·강화 (앱 번들이 바뀐 경우)
  if (partsChanged && fs.existsSync(path.join(REMOTE, 'app.js'))) {
    fs.copyFileSync(path.join(REMOTE, 'app.js'), path.join(ROOT, 'raw', 'app.js'));
    run('extract_data.js');
    // 번들이 바뀌면 계산 로직도 바뀔 수 있다 — 대조 기준을 새 번들에서 다시 뽑아 둔다.
    run('extract_original_calc.js');
  }

  // (b0) 미러가 내린 기체 보험 — 위키에 아직 있으면 지우지 않고 보관한다.
  //
  // gbo2.jp 는 갓 나온 기체를 잠깐 실었다가 내리는 일이 있다(2026-08-28 ガンダムDX).
  // msData.json 을 원격으로 통째로 덮어쓰기 때문에, 그대로 두면 앱에서도 사라진다.
  // 위키에 남아 있으면 additions 로 옮겨 살려 두고, 미러가 다시 실으면 build 가
  // 같은 이름을 보고 추가분을 자동으로 무시한다.
  //
  // 위키 조회 자체가 실패하면(Cloudflare·Chrome 없음) '모르는 상태'이므로 전부 보관한다.
  // 잘못 지우는 쪽이 잘못 남기는 쪽보다 나쁘다.
  if (removed.length) {
    let map = null, lookupFailed = false;
    try { map = await resolvePageIds(); } catch { lookupFailed = true; }
    if (!map || !map.size) lookupFailed = true;

    const keep = [], gone = [];
    for (const m of removed) {
      const base = String(m.MS名).replace(/_LV\d+$/, '');
      const onWiki = !lookupFailed && (map.has(base) || map.has(nameKey(base)));
      (lookupFailed || onWiki ? keep : gone).push(m);
    }

    if (keep.length) {
      const ADD = path.join(ROOT, 'data', 'msData.additions.json');
      let adds = []; try { adds = JSON.parse(fs.readFileSync(ADD, 'utf8')); } catch { adds = []; }
      const have = new Set(adds.map(x => x.MS名));
      let n = 0;
      for (const m of keep) {
        if (have.has(m.MS名)) continue;
        adds.push({ ...m, _keptFromMirror: true,
          _source: `gbo2.jp 미러에서 사라져 보관 (${new Date().toISOString().slice(0, 10)}).`
            + (lookupFailed ? ' 위키 조회 실패로 보수적으로 남김.' : ' 위키에는 아직 있음.') });
        n++;
      }
      if (n) {
        fs.writeFileSync(ADD, JSON.stringify(adds, null, 1) + '\n');
        console.log(`  · 미러에서 사라진 ${n}기를 msData.additions 에 보관했습니다`
          + (lookupFailed ? ' (위키 조회 실패 — 보수적으로 전부 보관)' : ' (위키에 아직 있음)')
          + `: ${keep.slice(0, 5).map(m => m.MS名).join(', ')}`);
      }
    }
    if (gone.length) {
      console.log(`  · 위키에도 없어 그대로 삭제: ${gone.map(m => m.MS名).join(', ')}`);
    }
  }

  // (b) 기체 스탯이 바뀐 경우에만 msData 교체
  if (msChanged) fs.copyFileSync(path.join(REMOTE, 'msData.json'), path.join(ROOT, 'data', 'msData.json'));

  // (b2) 빈 wiki_url 자동 해소 (B) — 위키 機体一覧 에서 기체명 → 페이지ID 를 찾아 override 에 기록.
  //      gbo2.jp 가 링크 없이 넣은 기체(ゴトラタン 등)를 사람 손 없이 연결한다.
  if (emptyUrlMechs.length) {
    try {
      const map = await resolvePageIds();
      let n = 0;
      for (const m of emptyUrlMechs) {
        // 정확 일치 → 전각/반각 정규화 순으로 찾는다(gbo2 ゲルググＲ ↔ 위키 ゲルググR).
        const id = map.get(baseName(m.MS名)) || map.get(m.MS名)
          || map.get(nameKey(baseName(m.MS名))) || map.get(nameKey(m.MS名));
        if (!id) continue;
        ovNow[m.MS名] = { ...(ovNow[m.MS名] || {}), wiki_url: `https://w.atwiki.jp/battle-operation2/pages/${id}.html` };
        console.log(`     ↳ wiki_url 자동 연결: ${m.MS名} → pages/${id}`);
        n++;
      }
      if (n) fs.writeFileSync(path.join(ROOT, 'data', 'msData.override.json'), JSON.stringify(ovNow, null, 1) + '\n');
      const still = emptyUrlMechs.filter(m => !(ovNow[m.MS名] && ovNow[m.MS名].wiki_url));
      if (still.length) console.log(`     (위키에서 못 찾음 ${still.length}기 — 수동 override 필요: ${still.slice(0, 5).map(m => m.MS名).join(', ')})`);
    } catch (e) {
      console.log('  wiki_url 자동 조회 실패:', e.message, '— 수동으로 data/msData.override.json 에 wiki_url 을 넣으세요.');
    }
  }

  // (c) 위키·무장·스킬 — 신규/변경 기체 + 새 패치로 조정된 기체 + 무장/스킬 누락 기체(A) 를 받아 병합
  if (msChanged || patchNew || staleMechs.length || emptyUrlMechs.length || watchIds.length || rollIds.length) {
    const { targetIds, watchAdd } = wikiTargets(staleMechs, true);
    console.log(`  갱신 대상 위키 페이지 ${targetIds.length}개`);

    // --pages 로 한정하고 --force 로 강제 재수신한다(캐시를 미리 지우지 않아, 받기 실패해도
    // 기존 캐시가 남는다). 배포본 캐시가 비어도 전체 584개를 받지 않는다.
    if (targetIds.length) run('fetch_wiki.js', ['--pages=' + targetIds.join(','), '--force']);
    run('extract_weapons.js', ['--merge']);
    run('extract_ms_skills.js', ['--merge']);   // 기체 스킬 목록·설명 (무장 헤더 '스킬' 버튼)
    run('find_buff_skills.js', ['--ui', '--merge']);
    run('extract_burn.js');       // 위키 5891 소이 실측표 (무장 갱신 뒤에 돌려야 매핑이 맞는다)
    run('build_weapon_i18n.js');
    // 위키 스탯·슬롯이 gbo2.jp 와 다르면(gbo2 가 아직 패치 미반영) 위키 값으로 교정한다.
    if (targetIds.length) run('extract_ms_wiki.js', ['--pages=' + targetIds.join(',')]);
    // 위키 하단 이력에만 적고 표는 안 고친 칸을 찾는다(무장·스킬·기체 칸이 다 갱신된 뒤에 — 그 값과 맞대므로)
    run('extract_history_reflect.js');
    /* 파츠 화면 「업데이트 이력」 칸(data/ms_history.json) — 받은 위키 캐시 전체에서 다시 만든다.
       새로 나온 줄만 기계 번역에 보낸다(캐시 data/i18n/history.auto.json). 번역이 막혀도 그 줄은 원문으로 남을 뿐 멈추지 않는다. */
    run('extract_ms_history.js', ['--mt']);

    // M1: 받아봤는데도 무장/스킬이 여전히 빈 페이지는 시도 시각을 남겨 24h 재시도 방지.
    //     채워진 것은 기록을 지운다(다음에 또 바뀌면 즉시 재시도되도록).
    const weapAfter = (() => { try { return rdJson('data', 'weapons.json'); } catch { return {}; } })();
    const sklAfter = (() => { try { return rdJson('data', 'ms_skills.json'); } catch { return {}; } })();
    const now = Date.now();
    for (const m of [...staleMechs, ...emptyUrlMechs]) {
      const id = pageId(urlOf(m)), b = baseName(m.MS名);
      const empty = !id || !weapAfter[id] || !(weapAfter[id].weapons || []).length || !sklAfter[b];
      if (empty) attempts[id ? 'p:' + id : 'n:' + m.MS名] = now;
      else { if (id) delete attempts['p:' + id]; delete attempts['n:' + m.MS名]; }
    }
    fs.writeFileSync(path.join(ROOT, 'data', 'wiki_attempts.json'), JSON.stringify(attempts) + '\n');

    /* A2: 이번에 받은 페이지를 감시 목록에 올리고, 값이 그대로인 것은 뗀다.
       「두 번 연속 같으면 다 채워진 것으로 본다」 — 끝나는 조건이 있어야 영원히 안 받는다. */
    /* 받은 것 전부가 아니라 **신규·패치 조정분만** 감시에 올린다.
       미러에서 스탯만 바뀐 기체는 안 넣는다 — 그 페이지는 어차피 이번에 한 번 받았고,
       며칠을 더 지켜볼 이유가 없다(대개 패치분과 겹치기도 한다). */
    WW.add(watch, [...watchAdd]);
    // 이번에 받은 것 중 **감시 중인 것만** 값을 견준다(목록 밖은 볼 이유가 없다)
    const { done, moved } = WW.settle(ROOT, watch,
      targetIds.filter(id => watch[id]), weapAfter, sklAfter, baseByPage);
    if (moved.length) console.log(`  · 위키가 아직 채우는 중인 페이지 ${moved.length}개 (값이 바뀌었습니다: ${moved.slice(0, 6).join(', ')})`);
    if (done.length) console.log(`  · 값이 굳어 감시에서 뗀 페이지 ${done.length}개 — 남은 감시 ${Object.keys(watch).length}개`);
  }

  // (d) 이미지 — 새 기체뿐 아니라 새 파츠도 받아야 하므로 둘 중 하나만 바뀌어도 실행한다.
  //     (이미 받은 것은 건너뛰므로 새 항목만 내려받는다)
  if (partsChanged || msChanged) run('fetch_images.js');
  /* 손으로만 돌리던 생성기 둘을 배포에 붙인다(2026-11-17 코드 정리 점검 — 「안 불리는 생성기」).
     · 공식 일러스트 — 공식 사이트가 그림을 기체보다 늦게 올려, 새 기체 때만 돌리면 놓친다(11기가 비어 있었다).
       없는 것만 받으므로 평소엔 목록 한 번 받고 끝난다. 새 그림은 배포의 데이터 커밋이 assets/illust 째 담는다.
     · 파츠 리사이클 티켓 — 위키 표를 다시 읽는다(9-10 이후 멈춰 새 파츠 2개가 비어 있었다).
       깨진 페이지면 생성기 스스로 기존 표를 지킨다.
     둘 다 실패해도 배포는 계속한다 — 그림·티켓이 없다고 계산이 틀리지는 않는다. */
  if (runSoft('fetch_illust.js') !== 0) console.log('  ⚠ 공식 일러스트 받기 실패 — 있는 그림으로 계속합니다');
  if (runSoft('build_parts_recycle.js') !== 0) console.log('  ⚠ 리사이클 티켓 표 갱신 실패 — 기존 표로 계속합니다');

  // (e) 신규 기체·파츠를 온라인 번역으로 자동 한글화(실패 시 음차 폴백) 후 재빌드
  run('auto_translate.js');
  /* 무장명 사전을 **한 번 더** 짠다. 무장명은 기체명을 부품으로 쓰는데(「<기체명>用 …」),
     그 기체명이 방금 auto_translate 에서 생겼다. 위에서 한 번 짠 것은 새 기체를 모르는
     사전으로 짠 것이라, 새 기체 무장이 음역으로 남는다(「캐논간 다무용 B·R」).
     다시 짜는 값은 싸다 — 규칙만 돌리고 네트워크를 안 쓴다. */
  run('build_weapon_i18n.js');
  run('translate_skills.js');   // 신규 스킬 효과·설명 온라인 번역(캐시 증분)
  run('translate_notes.js');    // 신규 무장 備考 온라인 번역(캐시 증분)
  // 공식 한글 사이트의 새 공지(10일치)로 우리 이름이 공식과 어긋나지 않는지 본다.
  // 공식 표기가 위키·커뮤니티 자료보다 우선이다 — 게임 안에서 보이는 이름이다.
  run('extract_official_kr.js');
  run('build.js');

  // (f) 번들(계산 로직)이 바뀌었으면 원본 계산과 대조해, 아직 이식 안 된 새 규칙이 있는지 본다.
  //     (이번 ハロ（V） 처럼 gbo2.jp 가 파츠 특수 계산을 추가하면 여기서 불일치로 드러난다)
  if (partsChanged) {
    const code = runSoft('verify_against_original.js', ['5000']);
    if (code !== 0) {
      console.log('\n⚠ 원본 계산과 불일치가 있습니다 — gbo2.jp 가 계산 로직을 바꿨을 수 있습니다.');
      console.log('  위 "불일치 사례"를 보고 src/core.js 에 새 규칙을 반영해야 할 수 있습니다.');
    }
  }

  /* 반영한 밸런스 패치 날짜를 기록해, 다음 실행 때 같은 패치를 다시 받지 않게 한다.
     **조정된 기체 이름도 함께 남긴다.** 예전에는 날짜만 적었는데, 그러면
     「이번에 누가 조정됐는가」가 실행이 끝나는 순간 사라졌다. 추천 영상이 이 목록을
     보험으로 쓴다 — 갓 조정된 기체는 새 영상이 아직 조회수를 못 모았는데, 조회수만
     보면 그 영상이 영영 안 올라온다. 조정된 기체는 최신 영상 자리를 더 준다. */
  /* 보험은 밸런스 패치만이 아니다(사용자 요청). **새 영상이 조회수를 못 모은 기체**가
     대상인데, 그런 일이 생기는 자리가 셋이다:
       ① 밸런스 패치로 조정됨 — 오래된 인기 영상이 새 영상을 덮는다
       ② LV 이 새로 붙음 — 예: 샤아 즈고크 LV2~4. 기체는 몇 해 묵어 인기 영상이
          쌓여 있는데 새 LV 영상은 갓 올라와서, 조회수로는 절대 못 이긴다. ①과 같은 병이다
       ③ 기체가 아예 새로 나옴 — 사실 이쪽은 보험이 거의 필요 없다. 영상이 전부 새것이라
          조회수 순으로 뽑아도 어차피 다 최신이다. 그래도 넣어 둔다(해롭지 않다)
     ①은 패치마다 통째로 갈리고, ②③은 날짜와 함께 쌓아 두었다가 오래된 것을 버린다. */
  {
    let pj = {}; try { pj = rdJson('data', 'patch.json') || {}; } catch { /* 처음일 수 있다 */ }

    if (patchNew && patch.date) {
      const byId = new Map();
      for (const m of local) {
        const id = (String(m.wiki_url || '').match(/pages\/(\d+)/) || [])[1];
        if (id) byId.set(id, String(m.MS名).replace(/_LV\d+$/, ''));
      }
      pj.mechs = [...new Set((patch.ids || []).map(id => byId.get(id)).filter(Boolean))].sort();
      pj.applied = patch.date;
      pj.date = patch.date;
      console.log(`  밸런스 패치 기체 ${pj.mechs.length}기를 기록했습니다 (추천 영상 보험용)`);
    }

    /* ②③ — 이번에 새로 들어온 항목을 가른다.
       added 는 **_LV 가 붙은 항목 단위**다. 그 기체의 다른 LV 이 이미 있었으면
       「LV 추가」, 하나도 없었으면 「신규 기체」다. */
    const baseOf = n => String(n).replace(/_LV\d+$/, '');
    const hadBase = new Set(local.map(m => baseOf(m.MS名)));
    const today = new Date().toISOString().slice(0, 10);
    const events = Array.isArray(pj.events) ? pj.events : [];
    const seen = new Set(events.map(e => e && e.ms));
    let nNew = 0, nLv = 0;
    for (const b of [...new Set(added.map(m => baseOf(m.MS名)))]) {
      const why = hadBase.has(b) ? 'newLv' : 'new';
      why === 'new' ? nNew++ : nLv++;
      // 같은 기체가 또 걸리면 날짜만 새로 쓴다 — 보험은 「언제 바뀌었나」가 전부다
      if (seen.has(b)) { const e = events.find(x => x.ms === b); e.why = why; e.at = today; }
      else { events.push({ ms: b, why, at: today }); seen.add(b); }
    }
    /* 90일 지난 것은 버린다. 보험은 「최근 2달 영상」에만 효과가 있어 저절로 식지만,
       안 지우면 목록이 끝없이 길어진다. */
    const cut = Date.now() - 90 * 86400e3;
    pj.events = events
      .filter(e => e && e.ms && Date.parse(e.at) >= cut)
      .sort((a, b) => String(a.ms).localeCompare(String(b.ms)));

    fs.writeFileSync(PATCH_FILE, JSON.stringify(pj, null, 1) + '\n');
    if (nNew || nLv) {
      console.log(`  보험 기록: 신규 기체 ${nNew}기 · LV 추가 ${nLv}기 (추천 영상용)`);
    }

    /* 방금 적은 patch.json 을 서버(Cloudflare 함수)가 읽는 꼴로 옮긴다.
       **이걸 부르는 곳이 여태 없었다.** patch.json 은 꼬박꼬박 갱신됐는데
       functions/lib/dict.js 는 손으로 돌릴 때만 갱신돼서, 서버가 쓰는 보험 목록이
       조용히 낡았다 — 목록에만 적힌 기체는 보험을 한 푼도 못 받는다.
       겉으로는 영상이 나오니 아무도 모른다. videos_check 가 둘을 대조해 잡았다. */
    run('build_worker_dict.js');
    /* 게임 패치노트(밸런스 조정·추가 기체)를 공식 한국어 공지에서 모아 쌓는다.
       **patch.json 을 쓴 뒤에** 돌려야 추가 기체가 이번 주기에 담긴다.
       공식은 공지를 3~5개월치만 남긴다 — 여기서 합쳐 두지 않으면 과거 패치가 사라진다.
       받기가 실패해도 갱신 전체를 멈추지는 않는다(화면 하나가 비는 것뿐이다). */
    if (runSoft('extract_patchnotes.js') !== 0)
      console.log('  ⚠ 패치노트를 받지 못했습니다 — 기존 data/patchnotes.json 을 그대로 씁니다.');
    /* 오프라인판(폰 OTA 로 나가는 파일)을 **다시** 빈다. 위의 build.js 는 패치노트 · 기체별 참조 데이터(ms_refs.json)를
       받기 **전**이라, 그대로 두면 새 공지 · 「조정 후」 줄이 폰에는 한 배포 늦게 들어갔다(사이트판은 게시 직전에 다시 빌드해 괜찮았다).
       patch.json 을 쓴 뒤에 받아야 하므로 수집을 앞으로 옮길 수는 없다(2026-11-16 코드 리뷰). */
    run('build.js');

  }

  // 5) 마무리 리포트 — 새 기체 한글명은 사람이 확인해야 한다
  const msDict = rdJson('data', 'i18n', 'ms.json');
  let msAuto = {}; try { msAuto = rdJson('data', 'i18n', 'ms.auto.json'); } catch { /* 없을 수 있음 */ }
  const base = n => n.replace(/_LV\d+$/, '');
  const newMs = [...new Set(added.map(m => base(m.MS名)))].filter(n => !msDict[n]);
  // 자동 음차로 한자 등이 남은 것만 사람이 다듬으면 된다 (나머지는 자동 한글화됨).
  const needKo = newMs.filter(n => !msAuto[n] || /[぀-ヿ一-鿿]/.test(msAuto[n]));
  console.log('\n✔ 반영 완료.');
  if (newMs.length) console.log(`\n새 기체 ${newMs.length}종은 한글명이 자동 음차되었습니다(data/i18n/ms.auto.json).`);
  if (needKo.length) {
    console.log(`\n※ 그중 ${needKo.length}종은 한자 등이 남아 음차만으론 부족합니다 — ms.json 에 넣어 다듬어 주세요:`);
    needKo.forEach(n => console.log(`     "${n}": "",   // 자동: ${msAuto[n] || '(음차 실패)'}`));
  }
  // 새 파츠도 한글 사전에 없으면 알려준다 (파츠명은 자동 번역이 없다).
  const partDict = rdJson('data', 'i18n', 'parts.json');
  const partNeed = Object.values(rdJson('data', 'parts.json')).flat()
    .map(p => p.name).filter(n => !partDict[n]);
  if (partNeed.length) {
    console.log(`\n※ 새 파츠 ${partNeed.length}종은 한글 사전(data/i18n/parts.json)에 없습니다`);
    console.log('   (자동 번역이 성공했으면 그 값으로, 실패했으면 일본어로 표시됩니다):');
    partNeed.forEach(n => console.log(`     "${n}": { "n": "", "d": "" },`));
  }
  // 공식 한글 사이트와 어긋난 이름 — 파이프라인 한가운데 로그는 그냥 흘러가 버려서
  // (「긴급 수복 모듈」 을 정확히 짚어 줬는데도 못 보고 배포가 나갔다) 마지막에 다시 띄운다.
  // 사용자가 일부러 공식과 다르게 정한 이름도 있으므로 중단시키지는 않는다 — 눈에 띄게만 한다.
  try {
    const off = rdJson('data', 'official_kr.json');
    const bad = off && off.불일치;
    if (bad && bad.length) {
      console.log(`\n※ 공식 한글 표기와 다른 이름 ${bad.length}건 — 공식이 우선입니다. 사전을 확인하세요:`);
      bad.forEach(x => console.log(`     공식 「${x.공식}」   (${x.출처})`));
    }
  } catch { /* 파일이 없으면 넘어간다 */ }
})().catch(e => { console.error('\n✗ 업데이트 실패:', e.message); process.exit(1); });
