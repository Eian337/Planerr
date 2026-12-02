// Claude가 짜 준 계획을 Planerr로 가져오기 — 링크·코드를 풀고, 넣기 전에 확인할 수 있게 정리하는 순수 함수
//
// 계획 형식(JSON, 'planerr': 1):
// { planerr: 1, id: '겹치지 않는 문자열', title: '짧은 이름', note: '설명(선택)',
//   tasks:     [{ date: 'YYYY-MM-DD', text, memo?, cue?, due?: 'YYYY-MM-DD', start?: 'HH:MM', end?: 'HH:MM', alarm?: 'HH:MM', area?, steps?: ['단계', …] }],
//   projects:  [{ name, area?, start?: 'YYYY-MM-DD', deadline?: 'YYYY-MM-DD', steps: ['단계' | { text, date? }] }],
//   curricula: [{ markdown: '커리큘럼 글(커리큘럼 템플릿 형식)', name?, area?, pace?, lmin? }],
//   routine:   [{ title, start: 'HH:MM', end: 'HH:MM', days: [1-7 | '월'…'일'], area? }],
//   goals:     [{ text, area?, type: 'wdays'|'wmin'|'dmin'|'daily' (또는 '주 n회'|'주 n시간'|'매일 n분'|'매일 하기'), n? }] }
// area는 영역 id나 이름: '학업', '수학', '자기개발 · 작곡'
//
// 링크: https://…/Planerr/#import=z.<deflate-raw → base64url> 또는 #import=j.<JSON → base64url>. JSON 글을 그대로 붙여 넣어도 됨
import { parseCurriculum } from './curriculum.js';

const b64urlBytes = s => {
  const t = s.replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
  const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
async function inflate(bytes) {
  if (typeof DecompressionStream === 'undefined') throw new Error('이 브라우저는 압축된 링크를 풀 수 없습니다. Claude에게 압축하지 않은 코드(JSON)로 달라고 해 주세요.');
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  return new TextDecoder().decode(await new Response(stream).arrayBuffer());
}

// 링크·'#import=…'·'z.…'·JSON 글 → 계획 객체
export async function decodePlan(input) {
  let s = String(input || '').trim();
  if (!s) throw new Error('붙여 넣은 내용이 비어 있습니다.');
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  if (!s.startsWith('{')) {
    const m = s.match(/#(?:import|plan)=([^\s#]+)/) || s.match(/^((?:[zj])\.[A-Za-z0-9_\-]+)$/);
    if (!m) throw new Error('Planerr 계획 링크나 코드로 보이지 않습니다.');
    let code = m[1];
    try { code = decodeURIComponent(code); } catch { /* 그대로 */ }
    const kind = code[0], body = code.slice(2);
    let bytes;
    try { bytes = b64urlBytes(body); } catch { throw new Error('링크가 중간에 잘린 것 같습니다. 링크 전체를 다시 복사해 주세요.'); }
    if (kind === 'z') {
      try { s = await inflate(bytes); } catch (e) { throw new Error(/브라우저/.test(e.message) ? e.message : '링크가 중간에 잘린 것 같습니다. 링크 전체를 다시 복사해 주세요.'); }
    } else s = new TextDecoder().decode(bytes);
  }
  let plan;
  try { plan = JSON.parse(s); } catch { throw new Error('계획 내용을 읽지 못했습니다. 링크나 코드 전체를 다시 복사해 주세요.'); }
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) throw new Error('계획 형식이 아닙니다.');
  if (!['tasks', 'projects', 'curricula', 'routine', 'goals'].some(k => Array.isArray(plan[k]) && plan[k].length)) throw new Error('넣을 항목이 없습니다.');
  return plan;
}

const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : typeof v === 'number' ? String(v) : '');
const okDate = d => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '')) return false;
  const [y, m, dd] = d.split('-').map(Number), x = new Date(y, m - 1, dd);
  return x.getFullYear() === y && x.getMonth() === m - 1 && x.getDate() === dd;
};
const okTime = t => /^([01]\d|2[0-3]):[0-5]\d$/.test(t || '');
const toMin = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const normTime = t => {
  const m = String(t || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : '';
};
const DOW = { 월: 1, 화: 2, 수: 3, 목: 4, 금: 5, 토: 6, 일: 7, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7 };
const GOAL = {
  wdays: ['wdays', { kind: 'days', period: 'week' }], '주 n회': ['wdays', { kind: 'days', period: 'week' }],
  wmin: ['wmin', { kind: 'min', period: 'week' }], '주 n시간': ['wmin', { kind: 'min', period: 'week' }],
  dmin: ['dmin', { kind: 'min', period: 'day' }], '매일 n분': ['dmin', { kind: 'min', period: 'day' }],
  daily: ['daily', { kind: 'days', period: 'day' }], '매일 하기': ['daily', { kind: 'days', period: 'day' }],
};
const norm = s => String(s || '').toLowerCase().replace(/\s+/g, '');
// 요일: 1(월)…7(일), '토', '토요일', 'Sat', 'saturday', '6'
const dowOf = d => {
  if (typeof d === 'number') return d;
  const s = norm(d);
  if (/^[1-7]$/.test(s)) return Number(s);
  return DOW[/^[a-z]/.test(s) ? s.slice(0, 3) : s.slice(0, 1)] || 0;
};

// 영역 이름·id → { id, label, make?: { key, parent, text } , warn? }
export function resolveArea(ref, list, fallback) {
  const live = list.filter(a => !a.archived), byId = id => live.find(a => a.id === id);
  const label = a => (a.parent ? `${byId(a.parent)?.text || ''} · ${a.text}` : a.text);
  const fb = byId(fallback) || live.find(a => !a.parent) || list[0];
  const r = str(ref, 60);
  if (!r) return { id: fb.id, label: label(fb) };
  if (byId(r)) return { id: r, label: label(byId(r)) };
  const parts = r.split(/\s*[·/>|]\s*|\s+-\s+/).filter(Boolean);
  if (parts.length >= 2) {
    const top = live.find(a => !a.parent && norm(a.text) === norm(parts[0]));
    if (top) {
      const sub = live.find(a => a.parent === top.id && norm(a.text) === norm(parts[1]));
      if (sub) return { id: sub.id, label: label(sub) };
      const text = parts[1].slice(0, 20);
      return { id: top.id, label: top.text, make: { key: `${top.id}|${norm(text)}`, parent: top.id, parentText: top.text, text } };
    }
  }
  const any = live.find(a => a.parent && norm(a.text) === norm(r)) || live.find(a => !a.parent && norm(a.text) === norm(r));
  if (any) return { id: any.id, label: label(any) };
  return { id: fb.id, label: label(fb), warn: `영역 '${r}'을(를) 찾지 못해 '${label(fb)}'(으)로 넣습니다` };
}

// 계획 → 확인 화면용 목록. ctx = { today, areas, defaultArea, tasksOn(date) → [{text}], projects: [{name}], curricula: [{name}], routine: [{title,start,end,days}], goals: [{text}], imported: { at, undone } | null }
export function preparePlan(plan, ctx) {
  const items = [], newAreas = new Map();
  const area = ref => {
    const a = resolveArea(ref, ctx.areas, ctx.defaultArea);
    if (a.make && !newAreas.has(a.make.key)) newAreas.set(a.make.key, { ...a.make, on: false });
    return a;
  };
  const push = (kind, data, label, warns, a, extra = {}) => {
    const w = warns.filter(Boolean);
    if (a?.warn) w.push(a.warn);
    items.push({ kind, data, label, warns: w, area: a ? a.id : '', areaLabel: a ? a.label : '', makeKey: a?.make?.key || '', on: !extra.off, ...extra });
  };
  const T = ctx.today;
  for (const t of (Array.isArray(plan.tasks) ? plan.tasks : []).slice(0, 200)) {
    const text = str(t?.text, 200), date = str(t?.date, 10);
    if (!text) continue;
    const warns = [];
    let off = false;
    if (!okDate(date)) { warns.push(`날짜 '${date || '없음'}'이(가) 올바르지 않아 오늘로 넣습니다`); }
    const d = okDate(date) ? date : T;
    if (d < T) { warns.push('지난 날짜입니다'); off = true; }
    const due = okDate(str(t.due, 10)) ? str(t.due, 10) : '';
    if (t.due && !due) warns.push(`마감일 '${str(t.due, 20)}'을(를) 읽지 못해 뺐습니다`);
    if (due && due < d) warns.push('마감일이 할 날보다 앞섭니다');
    let start = normTime(t.start), end = normTime(t.end);
    if ((t.start && !okTime(start)) || (t.end && !okTime(end))) { warns.push('할 시간을 읽지 못해 뺐습니다'); start = ''; end = ''; }
    if (start && end && toMin(end) <= toMin(start)) { warns.push('끝 시각이 시작보다 빨라 할 시간을 뺐습니다'); start = ''; end = ''; }
    if (!start) end = '';
    const alarm = okTime(normTime(t.alarm)) ? normTime(t.alarm) : '';
    if (ctx.tasksOn(d).some(x => norm(x.text) === norm(text))) { warns.push('이 날 같은 이름의 과제가 이미 있습니다'); off = true; }
    const steps = (Array.isArray(t.steps) ? t.steps : []).map(x => str(typeof x === 'object' ? x?.text : x, 120)).filter(Boolean).slice(0, 30);
    push('task', { date: d, text, memo: str(t.memo, 2000), cue: str(t.cue, 200), due, start, end, alarm, steps }, text, warns, area(t.area), { off });
  }
  for (const p of (Array.isArray(plan.projects) ? plan.projects : []).slice(0, 30)) {
    const name = str(p?.name || p?.title, 80);
    if (!name) continue;
    const warns = [];
    let off = false;
    const start = okDate(str(p.start, 10)) ? str(p.start, 10) : T;
    const deadline = okDate(str(p.deadline, 10)) ? str(p.deadline, 10) : '';
    if (p.deadline && !deadline) warns.push(`마감일 '${str(p.deadline, 20)}'을(를) 읽지 못해 뺐습니다`);
    if (deadline && deadline < T) { warns.push('마감일이 이미 지났습니다'); off = true; }
    if (deadline && deadline < start) warns.push('마감일이 시작일보다 앞섭니다');
    const steps = (Array.isArray(p.steps) ? p.steps : []).map(x => {
      const text = str(typeof x === 'object' ? x?.text || x?.title : x, 120), date = typeof x === 'object' ? str(x?.date || x?.due, 10) : '';
      return text ? { text, date: okDate(date) ? date : '' } : null;
    }).filter(Boolean).slice(0, 40);
    if (steps.some(s => deadline && s.date && s.date > deadline)) warns.push('마감일보다 늦은 단계가 있습니다');
    if (steps.some(s => s.date && s.date < T)) warns.push('지난 날짜의 단계가 있습니다');
    const auto = !!deadline && steps.length > 0 && steps.every(s => !s.date);
    if (ctx.projects.some(x => norm(x.name) === norm(name))) { warns.push('같은 이름의 프로젝트가 이미 있습니다'); off = true; }
    push('project', { name, start, deadline, steps, auto }, name, warns, area(p.area), { off });
  }
  for (const c of (Array.isArray(plan.curricula) ? plan.curricula : []).slice(0, 5)) {
    const parsed = parseCurriculum(str(c?.markdown, 200000));
    const name = str(c?.name, 80) || parsed.name;
    if (!name) continue;
    const warns = [];
    let off = false;
    const nl = parsed.items.filter(x => !x.h).length;
    if (!nl) warns.push('레슨을 찾지 못했습니다');
    if (ctx.curricula.some(x => norm(x.name) === norm(name))) { warns.push('같은 이름의 커리큘럼이 이미 있습니다'); off = true; }
    const pace = Math.max(0, Math.min(14, Math.round(Number(c.pace) || 0)));
    const lmin = Math.max(0, Math.min(600, Math.round(Number(c.lmin) || 0)));
    push('curriculum', { name, pace, lmin, parsed, lessons: nl, sections: parsed.items.length - nl }, name, warns, area(c.area), { off });
  }
  for (const r of (Array.isArray(plan.routine) ? plan.routine : []).slice(0, 30)) {
    const title = str(r?.title || r?.text, 40), start = normTime(r?.start), end = normTime(r?.end);
    const days = [...new Set((Array.isArray(r?.days) ? r.days : []).map(dowOf).filter(d => d >= 1 && d <= 7))].sort();
    if (!title && !r?.area) continue;
    const warns = [];
    if (!okTime(start) || !okTime(end) || toMin(end) <= toMin(start)) { warns.push('시각이 올바르지 않아 넣을 수 없습니다'); }
    if (!days.length) warns.push('요일이 없어 넣을 수 없습니다');
    const bad = warns.length > 0;
    const clash = !bad && ctx.routine.find(b => (b.days || []).some(d => days.includes(d)) && toMin(b.start) < toMin(end) && toMin(start) < toMin(b.end));
    if (clash) warns.push(`이미 있는 '${clash.title || '반복 시간'}'(${clash.start}–${clash.end})과 시간이 겹칩니다`);
    const a = r.area ? area(r.area) : null;
    push('routine', { title, start, end, days }, title || a?.label || '반복 시간', warns, a, { off: bad || !!clash, bad });
  }
  for (const g of (Array.isArray(plan.goals) ? plan.goals : []).slice(0, 20)) {
    const text = str(g?.text, 60), ty = GOAL[str(g?.type, 20)] || GOAL.wdays, n = Number(g?.n);
    if (!text) continue;
    const warns = [];
    const bad = ty[0] !== 'daily' && !(n > 0);
    if (bad) warns.push('횟수나 시간이 없어 넣을 수 없습니다');
    if (ctx.goals.some(x => norm(x.text) === norm(text))) warns.push('같은 이름의 반복 목표가 이미 있습니다');
    const target = ty[0] === 'daily' ? 1 : ty[0] === 'wmin' ? Math.round(n * 60) : Math.round(n);
    push('goal', { text, ...ty[1], target, type: ty[0], n }, text, warns, area(g.area), { off: bad || warns.length > 0, bad });
  }
  // 이미 넣은 계획이면 전부 꺼 둠(다시 넣으면 같은 항목이 하나 더 생김)
  if (ctx.imported && !ctx.imported.undone) items.forEach(x => { x.on = false; });
  return {
    id: str(plan.id, 60), title: str(plan.title, 80) || 'Claude가 짠 계획', note: str(plan.note, 1000),
    items, newAreas: [...newAreas.values()], imported: ctx.imported || null,
  };
}
