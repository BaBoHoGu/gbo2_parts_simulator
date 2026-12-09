// 위키에서 새로 뽑은 무장·스킬을 지금 데이터와 견줘 사람이 읽을 줄로 만든다.
// update.js --check 가 쓴다 — 「업데이트 확인」 은 gbo2.jp 만이 아니라 위키 값까지 봐야 한다
// (밸런스 조정은 무장 수치만 바뀌어 기체 스탯 비교로는 안 잡힌다).

// 무장 하나를 「경로 → 값」 으로 편다. levels.N.power · levels.N.raw.射程 · info.備考 · mods.x · melee …
function flat(v, pre, out) {
  if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) flat(x, pre ? pre + '.' + k : k, out);
    if (!Object.keys(v).length && pre) out[pre] = Array.isArray(v) ? '[]' : '{}';
  } else if (pre) out[pre] = v;
  return out;
}

// levels.3.power → LV3 power, levels.2.raw.射程 → LV2 射程, info.備考 → 備考
function label(p) {
  return p.replace(/^levels\.(\w+)\.(?:raw\.)?/, 'LV$1 ').replace(/^(?:info|raw)\./, '');
}

const short = v => {
  const s = v === undefined ? '(없음)' : String(v);
  return s.length > 60 ? s.slice(0, 57) + '…' : s;
};

// 긴 문구(備考 등)는 같은 앞뒤를 덜어 **달라진 조각**만 보인다 — 앞 60자만 자르면 바뀐 곳이 안 보였다
function change(a, b) {
  if (a === undefined || b === undefined) return `${short(a)}→${short(b)}`;
  a = String(a); b = String(b);
  if (a.length <= 40 && b.length <= 40) return `${a}→${b}`;
  let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
  let j = 0; while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  // 「 / 」 로 나뉜 조각 단위로 넓혀 읽기 좋게 한다
  const s = Math.max(0, a.lastIndexOf(' / ', i) >= 0 ? a.lastIndexOf(' / ', i) + 3 : 0);
  const cut = (x, end) => { const k = x.indexOf(' / ', end); return k < 0 ? x.length : k; };
  const ea = cut(a, a.length - j), eb = cut(b, b.length - j);
  const pre = s > 0 ? '…' : '';
  return `${pre}${short(a.slice(s, ea) || '(없음)')}→${pre}${short(b.slice(s, eb) || '(없음)')}`;
}

function diffWeapons(oldList, newList) {
  const lines = [];
  const key = w => (w.section || '') + '|' + w.name;
  const om = new Map((oldList || []).map(w => [key(w), w]));
  const nm = new Map((newList || []).map(w => [key(w), w]));
  for (const [k, w] of nm) if (!om.has(k)) lines.push(`+ 무장 ${w.name}`);
  for (const [k, w] of om) if (!nm.has(k)) lines.push(`- 무장 ${w.name}`);
  for (const [k, nw] of nm) {
    const ow = om.get(k); if (!ow) continue;
    const a = flat(ow, '', {}), b = flat(nw, '', {});
    const ch = [];
    for (const p of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (String(a[p]) === String(b[p])) continue;
      ch.push(`${label(p)} ${change(a[p], b[p])}`);
    }
    if (ch.length) lines.push(`~ ${nw.name}: ${ch.slice(0, 4).join(', ')}${ch.length > 4 ? ` 외 ${ch.length - 4}` : ''}`);
  }
  return lines;
}

function diffSkills(oldModes, newModes) {
  const lines = [];
  const rows = modes => {
    const m = new Map();
    for (const md of modes || []) for (const s of md.skills || []) {
      m.set([md.mode, s.cat, s.name, s.lv].join('|'), s);
    }
    return m;
  };
  const om = rows(oldModes), nm = rows(newModes);
  const nameOf = (k, s) => `${s.name} ${s.lv || ''}`.trim() + (k.split('|')[0] ? ` <${k.split('|')[0]}>` : '');
  for (const [k, s] of nm) if (!om.has(k)) lines.push(`+ 스킬 ${nameOf(k, s)}`);
  for (const [k, s] of om) if (!nm.has(k)) lines.push(`- 스킬 ${nameOf(k, s)}`);
  for (const [k, s] of nm) {
    const o = om.get(k); if (!o) continue;
    const f = ['msLv', 'eff', 'desc'].filter(x => String(o[x] || '') !== String(s[x] || ''));
    if (f.length) lines.push(`~ 스킬 ${nameOf(k, s)}: ${f.map(x => x === 'msLv' ? `기체 ${o.msLv}→${s.msLv}` : x === 'eff' ? '효과 문구' : '설명 문구').join(', ')}`);
  }
  return lines;
}

module.exports = { diffWeapons, diffSkills };
