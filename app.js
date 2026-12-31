'use strict';

/* ============================================================
   Tasks — personal home-screen web app
   Phase 1: data saved on this device (localStorage).
   Phase 2 will swap Store for the Google Sheets connection.
   ============================================================ */

const URG = {
  1: { label: 'Critical', weight: 40 },
  2: { label: 'High',     weight: 25 },
  3: { label: 'Normal',   weight: 10 },
  4: { label: 'Low',      weight: 0  },
};
const DEFAULT_CATEGORIES = ['Personal', 'Clients', 'Family', 'Work', 'Home', 'Health'];
const CLIENT_CATEGORY = 'Clients';
const TOP3_MAX = 3;
const VIEW_TITLES = { today: 'Today', upcoming: 'Upcoming', overdue: 'Overdue', all: 'All Tasks', done: 'Done' };

/* ---------- Dates (local, YYYY-MM-DD) ---------- */
const iso = d => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const parseDay = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const todayStr = () => iso(new Date());
const addDays = (s, n) => { const d = parseDay(s); d.setDate(d.getDate() + n); return iso(d); };
const daysBetween = (a, b) => Math.round((parseDay(a) - parseDay(b)) / 86400000); // a - b

function dueLabel(due) {
  if (!due) return null;
  const d = daysBetween(due, todayStr());
  if (d < 0) return { text: d === -1 ? 'Overdue 1 day' : `Overdue ${-d} days`, cls: 'overdue' };
  if (d === 0) return { text: 'Due today', cls: 'today' };
  if (d === 1) return { text: 'Due tomorrow', cls: '' };
  const date = parseDay(due);
  if (d < 7) return { text: 'Due ' + date.toLocaleDateString(undefined, { weekday: 'long' }), cls: '' };
  return { text: 'Due ' + date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), cls: '' };
}

/* ---------- Quick add: turn one typed message into task fields ----------
   Free, on-device word rules (no AI). Recognises, anywhere in the text:
     urgency: critical|urgent|high|normal|medium|low   (also "priority:")
     due: today|tomorrow|no date|friday|next week|in 3 days|12/15|Dec 15
     <category name>:   e.g. "work:"   (or "category: Work", or "#work")
     company: Acme      (also "client:")
   Text before the category word becomes the title; the rest becomes notes. */
const URG_WORDS = { critical: 1, urgent: 1, high: 2, normal: 3, medium: 3, low: 4 };
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const KEY_AHEAD = '(?=\\s*(?:\\||\\n|$|[,;]?\\s*(?:urgency|priority|due(?:\\s*date)?|category|cat|company|client)\\s*[:=]|[,;]?\\s+(?:urgency|priority)\\b|[,;]?\\s+(?:critical|urgent|high|normal|medium|low)[\\s-]+priority\\b))';
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function parseDue(raw) {
  const v = raw.toLowerCase().replace(/[.,;]+$/, '').trim()
    .replace(/^(?:this coming|coming|this|on|by|for)\s+(?=\S)/, '').replace(/^the\s+/, '');
  const today = todayStr();
  if (/^(no|none|n\/a|-|no ?date|no due( date)?|someday)$/.test(v)) return '';
  if (v === 'today' || v === 'tonight') return today;
  if (v === 'tomorrow' || v === 'tmrw' || v === 'tmr') return addDays(today, 1);
  if (v === 'next week') return addDays(today, 7);
  let m;
  if ((m = v.match(/^in (\d{1,3}) days?$/))) return addDays(today, Number(m[1]));
  if ((m = v.match(/^in (\d{1,2}) weeks?$/))) return addDays(today, Number(m[1]) * 7);
  if ((m = v.match(/^(?:next |this )?(sun|mon|tue|wed|thu|fri|sat)[a-z]*$/))) {
    const target = WEEKDAYS.indexOf(m[1]);
    const now = parseDay(today).getDay();
    return addDays(today, ((target - now + 7) % 7) || 7);
  }
  if ((m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/))) return v;
  if ((m = v.match(/^(\d{1,2})(?:st|nd|rd|th)$/))) {            // "the 15th" -> next 15th
    const d = parseDay(today); let s = iso(new Date(d.getFullYear(), d.getMonth(), Number(m[1])));
    if (s < today) s = iso(new Date(d.getFullYear(), d.getMonth() + 1, Number(m[1])));
    return Number(m[1]) <= 31 ? s : undefined;
  }
  const build = (y, mo, d) => {
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return undefined;
    let year = y ? (y < 100 ? 2000 + y : y) : parseDay(today).getFullYear();
    let s = iso(new Date(year, mo - 1, d));
    if (!y && s < today) s = iso(new Date(year + 1, mo - 1, d));   // "12/1" already passed -> next year
    return s;
  };
  if ((m = v.match(/^(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?$/))) return build(m[3] && Number(m[3]), Number(m[1]), Number(m[2]));
  if ((m = v.match(/^([a-z]{3})[a-z]*\.? (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?$/)) && MONTHS.includes(m[1]))
    return build(m[3] && Number(m[3]), MONTHS.indexOf(m[1]) + 1, Number(m[2]));
  if ((m = v.match(/^(\d{1,2})(?:st|nd|rd|th)? ([a-z]{3})[a-z]*\.?(?:,? (\d{4}))?$/)) && MONTHS.includes(m[2]))
    return build(m[3] && Number(m[3]), MONTHS.indexOf(m[2]) + 1, Number(m[1]));
  return undefined;
}

function parseQuick(raw) {
  let text = raw.replace(/\r/g, '');
  const out = { found: false };
  const take = (re, fn) => { text = text.replace(re, (...a) => { const r = fn(...a); if (r === null) return a[0]; out.found = true; return r; }); };

  // "urgency: high", "priority high", "priority would be high", "high priority"
  const LINK = '(?:\\s*[:=]\\s*|\\s+(?:(?:would|should|will|to) be\\s+|is\\s+|of\\s+|level\\s+)?)';
  take(new RegExp('(^|[\\s|,;(-])(?:urgency|priority|urg)' + LINK + '(critical|urgent|high|normal|medium|low)\\b', 'gi'),
    (m, pre, w) => { out.urgency = URG_WORDS[w.toLowerCase()]; return pre; });
  if (!out.urgency) take(/(^|[\s|,;(-])(critical|urgent|high|normal|medium|low)[\s-]+(?:priority|urgency)\b/gi,
    (m, pre, w) => { out.urgency = URG_WORDS[w.toLowerCase()]; return pre; });

  // "due: friday", "due friday", "due date would be this coming Saturday", "due by 12/20"
  const DUE_LINK = '(?:\\s*[:=]\\s*|\\s+(?:(?:would|should|will) be\\s+|is\\s+|on\\s+|by\\s+)?)';
  take(new RegExp('(^|[\\s|,;(-])due(?:\\s*date)?' + DUE_LINK + '([^|\\n]+?)' + KEY_AHEAD, 'gi'),
    (m, pre, v) => {
      const words = v.trim().split(/\s+/);
      for (let k = Math.min(words.length, 5); k >= 1; k--) {     // longest date phrase wins, rest stays in the text
        const d = parseDue(words.slice(0, k).join(' '));
        if (d !== undefined) { out.due = d; return pre + words.slice(k).join(' ') + (k < words.length ? ' ' : ''); }
      }
      return null;
    });

  take(new RegExp('(^|[\\s|,;(-])(?:company|client)\\s*[:=]\\s*([^|\\n,;]+?)' + KEY_AHEAD, 'gi'),
    (m, pre, v) => { out.company = v.trim(); return pre; });

  const catNames = state.categories.slice().sort((a, b) => b.length - a.length);
  const findCat = name => state.categories.find(c => c.toLowerCase() === name.trim().toLowerCase());
  take(new RegExp('(^|[\\s|,;(-])(?:category|cat)\\s*[:=]\\s*([^|\\n,;]+?)' + KEY_AHEAD, 'gi'),
    (m, pre, v) => { const c = findCat(v); if (!c) return null; out.category = c; return pre; });
  if (!out.category && catNames.length) {
    const alt = catNames.map(escRe).join('|');
    take(new RegExp('(^|[\\s,;(])(?:(' + alt + ')\\s*:|#(' + alt + ')\\b)', 'i'),
      (m, pre, a, b) => { out.category = findCat(a || b); return pre + '\u0000'; });
  }

  // Tidy leftovers: "|" separators, bullet dashes, empty lines.
  const lines = text.split('\n')
    .map(l => l.replace(/\s*\|\s*/g, ' ').trim().replace(/^[-•*–]+\s*/, '').trim())
    .filter(l => l && !/^[-–•*|,;\s]+$/.test(l));
  text = lines.join('\n');

  const cut = text.indexOf('\u0000');
  let title, notes;
  if (cut > 0) {
    title = text.slice(0, cut); notes = text.slice(cut + 1);
  } else {
    text = text.replace('\u0000', '');
    const nl = text.indexOf('\n');
    title = nl >= 0 ? text.slice(0, nl) : text;
    notes = nl >= 0 ? text.slice(nl + 1) : '';
    if (title.length > 100) {                         // one long line: first sentence is the title
      const s = title.search(/[.!?]\s/);
      if (s > 10) { notes = (title.slice(s + 1) + '\n' + notes).trim(); title = title.slice(0, s + 1); }
    }
    if (nl >= 0) out.found = true;
  }
  out.title = title.replace(/[\s,;:–-]+$/, '').trim();
  out.notes = notes.replace(/^[\s,;:–-]+/, '').trim();
  return out;
}

const URL_RE = /https?:\/\/[^\s<>"')]+/g;
function linksIn(text) { return (text.match(URL_RE) || []).map(u => u.replace(/[.,;:!?]+$/, '')); }

/* ---------- Storage ---------- */
const Store = {
  load(key, fallback) {
    try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; }
    catch { return fallback; }
  },
  save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { toast('Could not save on this device'); }
  },
};

const state = {
  tasks: Store.load('tasks.v1', []),
  categories: Store.load('categories.v1', DEFAULT_CATEGORIES.slice()),
  view: ['today', 'upcoming', 'all', 'done'].includes(Store.load('ui.view', 'today')) ? Store.load('ui.view', 'today') : 'today',
  filter: 'all',
  query: '',
  sort: Store.load('ui.sort', 'smart'),
};
const persistTasks = () => Store.save('tasks.v1', state.tasks);
const persistCategories = () => Store.save('categories.v1', state.categories);

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

const DEFAULT_CATEGORY = 'Work';
function defaultCategory() {
  return state.categories.includes(DEFAULT_CATEGORY) ? DEFAULT_CATEGORY : (state.categories[0] || 'Personal');
}

function newTask(fields) {
  const now = new Date().toISOString();
  return {
    id: uid(), title: '', notes: '', category: defaultCategory(), company: '',
    urgency: 3, input_date: todayStr(), due_date: '', status: 'open', completed_at: '',
    repeat_rule: '', top3: false, subtasks: [], attachments: [], updated_at: now,
    ...fields,
  };
}
function updateTask(id, changes) {
  const t = state.tasks.find(x => x.id === id);
  if (!t) return;
  Object.assign(t, changes, { updated_at: new Date().toISOString() });
  persistTasks();
  queueOp({ type: 'upsert', task: { ...t } });
}

/* ---------- Sorting ---------- */
function smartScore(t) {
  let s = URG[t.urgency].weight;
  if (t.due_date) {
    const d = daysBetween(t.due_date, todayStr());
    if (d < 0) s += 100 + Math.min(-d, 30);   // overdue always first
    else if (d === 0) s += 30;
    else if (d === 1) s += 20;
    else if (d <= 3) s += 15;
    else if (d <= 7) s += 8;
    else s += 2;
  }
  if (t.top3) s += 50;                         // then Top 3
  return s;
}
const byDue = (a, b) => (a.due_date || '9999') .localeCompare(b.due_date || '9999');
const SORTS = {
  smart:    (a, b) => smartScore(b) - smartScore(a) || byDue(a, b) || a.input_date.localeCompare(b.input_date),
  due:      (a, b) => byDue(a, b) || a.urgency - b.urgency,
  urgency:  (a, b) => a.urgency - b.urgency || byDue(a, b),
  category: (a, b) => a.category.localeCompare(b.category) || SORTS.smart(a, b),
};

/* ---------- Filtering ---------- */
function isOverdue(t) { return t.status === 'open' && t.due_date && t.due_date < todayStr(); }

function tasksForView(view) {
  const today = todayStr();
  let list = state.tasks.filter(t => (view === 'done' ? t.status === 'done' : t.status === 'open'));
  if (state.filter !== 'all') list = list.filter(t => t.category === state.filter);
  switch (view) {
    case 'today':    list = list.filter(t => t.top3 || (t.due_date && t.due_date <= today)); break;
    case 'upcoming': list = list.filter(t => t.due_date && t.due_date > today); break;
    case 'overdue':  list = list.filter(isOverdue); break;
  }
  if (view === 'done') return list.sort((a, b) => b.completed_at.localeCompare(a.completed_at));
  return list.sort(SORTS[state.sort]);
}

/* ---------- Rendering ---------- */
const $ = sel => document.querySelector(sel);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function renderChips() {
  const cats = ['all', ...state.categories];
  $('#chips').innerHTML = cats.map(c =>
    `<button class="chip ${state.filter === c ? 'active' : ''}" data-cat="${esc(c)}">${c === 'all' ? 'All' : esc(c)}</button>`
  ).join('');
}

function renderTabs() {
  const overdueCount = state.tasks.filter(isOverdue).length;
  document.querySelectorAll('#tabs button').forEach(b => {
    b.classList.toggle('active', b.dataset.view === state.view);
    if (b.dataset.view === 'overdue') {
      b.innerHTML = 'Overdue' + (overdueCount ? `<span class="badge">${overdueCount}</span>` : '');
    }
  });
}

/* ---------- Search ---------- */
const fold = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const queryWords = () => fold(state.query).split(/\s+/).filter(Boolean);
function matchesQuery(t, words) {
  const hay = fold([t.title, t.notes, t.company, t.category, (t.subtasks || []).map(s => s.text || s).join(' ')].join(' \n '));
  return words.every(w => hay.includes(w));
}
function searchTasks() {
  const words = queryWords();
  return state.tasks.filter(t => matchesQuery(t, words));
}
// Wrap the matching words in <mark>, escaping everything else.
function highlight(text, words) {
  if (!words.length || !text) return esc(text);
  const src = String(text);
  const f = fold(src);
  if (f.length !== src.length) return esc(src);              // unusual characters: skip highlighting
  const hits = [];
  words.forEach(w => { let i = f.indexOf(w); while (i >= 0) { hits.push([i, i + w.length]); i = f.indexOf(w, i + w.length); } });
  if (!hits.length) return esc(src);
  hits.sort((a, b) => a[0] - b[0]);
  let out = '', pos = 0;
  hits.forEach(([s, e]) => { if (s < pos) return; out += esc(src.slice(pos, s)) + '<mark>' + esc(src.slice(s, e)) + '</mark>'; pos = e; });
  return out + esc(src.slice(pos));
}
// When the match is only in the notes, show the bit of notes around it.
function noteSnippet(t, words) {
  if (!words.length || !t.notes) return '';
  const ft = fold(t.title);
  if (words.every(w => ft.includes(w))) return '';
  const fn = fold(t.notes);
  const w = words.find(x => fn.includes(x));
  if (!w) return '';
  const i = fn.indexOf(w);
  const start = Math.max(0, i - 40), end = Math.min(t.notes.length, i + w.length + 60);
  const piece = (start ? '…' : '') + t.notes.slice(start, end).replace(/\s+/g, ' ') + (end < t.notes.length ? '…' : '');
  return `<div class="t-snippet">${highlight(piece, words)}</div>`;
}

function taskRow(t) {
  const words = state.query ? queryWords() : [];
  const due = t.status === 'open' ? dueLabel(t.due_date) : null;
  const meta = [];
  if (t.urgency <= 2) meta.push(`<span class="urg-tag u${t.urgency}">${URG[t.urgency].label}</span>`);
  meta.push(`<span>${esc(t.category)}</span>`);
  if (t.company) meta.push(`<span>${esc(t.company)}</span>`);
  if (due) meta.push(`<span class="${due.cls}">${due.text}</span>`);
  const nLinks = linksIn(t.notes).length;
  if (nLinks) meta.push(`<span>🔗 ${nLinks}</span>`);
  if (t.status === 'done' && t.completed_at) {
    meta.push(`<span>Done ${new Date(t.completed_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>`);
  }
  const cls = [`u${t.urgency}`, isOverdue(t) ? 'is-overdue' : '', t.status === 'done' ? 'is-done' : ''].join(' ');
  const star = t.status === 'open'
    ? `<button class="star ${t.top3 ? 'on' : ''}" data-star="${t.id}" aria-label="Top 3">${t.top3 ? '★' : '☆'}</button>` : '';
  return `<li class="row" data-id="${t.id}">
    <div class="swipe-bg"><span class="bg-done">✓ Done</span><span class="bg-snooze">Snooze ⏰</span></div>
    <div class="card ${cls}">
      <div class="card-main">
        <div class="t-title">${highlight(t.title, words)}</div>
        ${noteSnippet(t, words)}<div class="t-meta">${meta.join('')}</div>
      </div>${star}
    </div>
  </li>`;
}

const section = (title, items) => items.length
  ? `${title ? `<div class="section-title">${title}</div>` : ''}<ul class="rows">${items.map(taskRow).join('')}</ul>` : '';

const EMPTY = {
  today: ['Nothing for today', 'Tasks due today and your Top 3 show here. Unfinished tasks move to today by themselves.'],
  upcoming: ['Nothing upcoming', 'Tasks with a future due date show here.'],
  overdue: ['All caught up', 'No overdue tasks.'],
  all: ['No tasks yet', 'Tap + to add your first task.'],
  done: ['Nothing completed yet', 'Swipe a task right to mark it done.'],
};

function render() {
  const searching = !!state.query.trim();
  $('#viewTitle').textContent = searching ? 'Search' : VIEW_TITLES[state.view];
  $('#chips').hidden = searching;
  $('#searchClear').hidden = !state.query;
  $('#sortSelect').value = state.sort;
  $('#sortLabel').textContent = $('#sortSelect').selectedOptions[0].text.replace(' sort', '');
  $('#sortSelect').parentElement.hidden = state.view === 'done';
  renderChips();
  renderTabs();

  if (searching) {
    const found = searchTasks().sort(SORTS[state.sort]);
    const open = found.filter(t => t.status === 'open');
    const done = found.filter(t => t.status === 'done')
      .sort((a, b) => String(b.completed_at).localeCompare(String(a.completed_at)));
    $('#viewCount').textContent = found.length;
    $('#list').innerHTML = found.length
      ? section(`${open.length} open`, open) + section(`${done.length} done`, done)
      : `<div class="empty"><b>No tasks match “${esc(state.query.trim())}”</b>Searched titles, notes, companies and categories of all ${state.tasks.length} tasks.</div>`;
    $('#list').querySelectorAll('.row').forEach(attachSwipe);
    return;
  }

  const list = tasksForView(state.view);
  $('#viewCount').textContent = list.length || '';
  let html;
  if (!list.length) {
    const [h, p] = EMPTY[state.view];
    const open = state.tasks.filter(t => t.status === 'open' && (state.filter === 'all' || t.category === state.filter)).length;
    const more = state.view !== 'all' && state.view !== 'done' && open
      ? `<button class="btn more-btn" data-goto="all">See all ${open} open task${open === 1 ? '' : 's'}</button>` : '';
    html = `<div class="empty"><b>${h}</b>${p}${more}</div>`;
  } else if (state.view === 'today') {
    const top = list.filter(t => t.top3);
    const rest = list.filter(t => !t.top3);
    html = section('★ Top 3', top) + section('Due today', rest);
  } else {
    html = section('', list);
  }
  $('#list').innerHTML = html;
  $('#list').querySelectorAll('.row').forEach(attachSwipe);
}

/* ---------- Unfinished tasks move to today ---------- */
let rolledDay = '';
function rollOverdue(silent) {
  const today = todayStr();
  const late = state.tasks.filter(t => t.status === 'open' && t.due_date && t.due_date < today);
  late.forEach(t => updateTask(t.id, { due_date: today }));
  rolledDay = today;
  if (late.length && !silent) toast(`${late.length} unfinished task${late.length === 1 ? '' : 's'} moved to today`);
  return late.length;
}
setInterval(() => {                          // app left open past midnight
  if (rolledDay && rolledDay !== todayStr() && (Cloud.mode !== 'cloud' || Cloud.token)) { rollOverdue(); render(); }
}, 60000);

/* ---------- Toast ---------- */
let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 2200);
}

/* ---------- Actions ---------- */
function completeTask(id) {
  const t = state.tasks.find(x => x.id === id);
  updateTask(id, { status: 'done', completed_at: new Date().toISOString(), top3: false });
  toast(`Done: ${t.title}`);
  render();
}
function reopenTask(id) {
  updateTask(id, { status: 'open', completed_at: '' });
  toast('Moved back to open');
  render();
}
function toggleTop3(id) {
  const t = state.tasks.find(x => x.id === id);
  if (!t.top3 && state.tasks.filter(x => x.top3 && x.status === 'open').length >= TOP3_MAX) {
    toast('Top 3 is full — remove one first');
    return;
  }
  updateTask(id, { top3: !t.top3 });
  render();
}

/* ---------- Swipe ---------- */
const SWIPE_TRIGGER = 90;
function attachSwipe(row) {
  const card = row.querySelector('.card');
  const id = row.dataset.id;
  const task = state.tasks.find(x => x.id === id);
  let startX = 0, dx = 0, active = false, moved = false;

  card.addEventListener('pointerdown', e => {
    if (e.target.closest('.star') || task.status === 'done') return; // done tasks: tap to reopen, no swipe
    active = true; moved = false; dx = 0; startX = e.clientX;
    card.style.transition = 'none';
  });
  card.addEventListener('pointermove', e => {
    if (!active) return;
    dx = e.clientX - startX;
    if (Math.abs(dx) > 8 && !moved) { moved = true; card.setPointerCapture(e.pointerId); }
    if (!moved) return;
    row.dataset.dir = dx > 0 ? 'right' : 'left';
    card.style.transform = `translateX(${dx}px)`;
  });
  const end = () => {
    if (!active) return;
    active = false;
    card.style.transition = 'transform .2s ease';
    if (moved && dx > SWIPE_TRIGGER) {
      card.style.transform = 'translateX(110%)';
      setTimeout(() => completeTask(id), 180);
      return;
    }
    if (moved && dx < -SWIPE_TRIGGER) openSnooze(id);
    card.style.transform = '';
  };
  card.addEventListener('pointerup', end);
  card.addEventListener('pointercancel', () => { moved = false; end(); });
  card.addEventListener('click', e => {
    if (moved || e.target.closest('.star')) return;
    openEditor(id);
  });
}

/* ---------- Overlays ---------- */
function openOverlay(el) { el.hidden = false; }
function closeOverlay(el) { el.hidden = true; }
document.querySelectorAll('.overlay').forEach(ov => {
  ov.addEventListener('click', e => {
    if (e.target === ov || e.target.closest('[data-close]')) closeOverlay(ov);
  });
});

/* Snooze */
let snoozeId = null;
function openSnooze(id) {
  snoozeId = id;
  $('#snoozeCaption').textContent = 'Snooze “' + state.tasks.find(t => t.id === id).title + '” until…';
  openOverlay($('#snooze'));
}
document.querySelectorAll('[data-snooze]').forEach(b => b.addEventListener('click', () => {
  const days = Number(b.dataset.snooze);
  const newDue = addDays(todayStr(), days);
  updateTask(snoozeId, { due_date: newDue, top3: false });
  closeOverlay($('#snooze'));
  toast(days === 1 ? 'Snoozed to tomorrow' : 'Snoozed one week');
  render();
}));

/* Editor */
let editingId = null;
let draft = null;
const form = {
  title: $('#fTitle'), notes: $('#fNotes'), category: $('#fCategory'), company: $('#fCompany'),
  due: $('#fDue'), input: $('#fInput'), top3: $('#fTop3'),
};

function setUrgencyUI(u) {
  draft.urgency = u;
  document.querySelectorAll('#fUrgency button').forEach(b => b.classList.toggle('sel', Number(b.dataset.u) === u));
}
function setTop3UI(on) {
  draft.top3 = on;
  form.top3.setAttribute('aria-pressed', String(on));
  form.top3.textContent = on ? '★ In Top 3' : '☆ Add to Top 3';
}
function syncCompanyVisibility() {
  $('#companyWrap').hidden = form.category.value !== CLIENT_CATEGORY;
}

function openEditor(id) {
  editingId = id || null;
  const t = id ? state.tasks.find(x => x.id === id)
               : newTask({ category: state.filter !== 'all' ? state.filter : defaultCategory() });
  draft = { urgency: t.urgency, top3: t.top3 };

  const cats = state.categories.includes(t.category) ? state.categories : [...state.categories, t.category];
  form.category.innerHTML = cats.map(c => `<option>${esc(c)}</option>`).join('');
  form.title.value = t.title;
  form.notes.value = t.notes;
  form.category.value = t.category;
  form.company.value = t.company;
  form.due.value = t.due_date;
  form.input.value = t.input_date;
  setUrgencyUI(t.urgency);
  setTop3UI(t.top3);
  syncCompanyVisibility();
  lastParse = {};
  $('#parsePreview').hidden = true;
  $('#parseHint').hidden = !!id;
  renderLinks();

  $('#editorTitle').textContent = id ? 'Edit Task' : 'New Task';
  $('#editorActions').hidden = !id;
  $('#doneToggleBtn').textContent = t.status === 'done' ? 'Reopen' : 'Mark done';
  form.top3.disabled = t.status === 'done';

  openOverlay($('#editor'));
  if (!id) setTimeout(() => form.title.focus(), 50);
}

function saveEditor() {
  applyQuickParse();
  const p = parseQuick(form.title.value);
  let title = form.title.value.trim();
  let notes = form.notes.value.trim();
  if (p.found) {
    title = p.title || title;
    if (p.notes) notes = notes ? p.notes + '\n\n' + notes : p.notes;
  }
  if (!title) { form.title.focus(); toast('Add a title first'); return; }
  const category = form.category.value;
  const fields = {
    title,
    notes,
    category,
    company: category === CLIENT_CATEGORY ? form.company.value.trim() : '',
    urgency: draft.urgency,
    due_date: form.due.value,
    input_date: form.input.value || todayStr(),
    top3: draft.top3,
  };
  const top3Count = state.tasks.filter(x => x.top3 && x.status === 'open' && x.id !== editingId).length;
  if (fields.top3 && top3Count >= TOP3_MAX) { toast('Top 3 is full — remove one first'); return; }

  const wasNew = !editingId;
  if (editingId) updateTask(editingId, fields);
  else {
    const nt = newTask(fields);
    state.tasks.push(nt); persistTasks();
    queueOp({ type: 'upsert', task: { ...nt } });
  }
  closeOverlay($('#editor'));
  render();
  if (wasNew) {
    const saved = state.tasks[state.tasks.length - 1];
    if (!tasksForView(state.view).includes(saved)) {
      const where = saved.due_date && saved.due_date > todayStr() ? 'Upcoming' : 'All';
      toast(`Saved — find it under ${where}`);
    }
  }
}

$('#fUrgency').addEventListener('click', e => {
  const b = e.target.closest('button[data-u]');
  if (b) setUrgencyUI(Number(b.dataset.u));
});
form.top3.addEventListener('click', () => setTop3UI(!draft.top3));

/* Quick add: fill fields live while typing. Only touches a field when its
   keyword changes, so anything you set by hand afterwards is kept. */
let lastParse = {};
let parseTimer;
function applyQuickParse() {
  const p = parseQuick(form.title.value);
  if (p.urgency && p.urgency !== lastParse.urgency) setUrgencyUI(p.urgency);
  if (p.category && p.category !== lastParse.category) { form.category.value = p.category; syncCompanyVisibility(); }
  if (p.due !== undefined && p.due !== lastParse.due) form.due.value = p.due;
  if (p.company && p.company !== lastParse.company) {
    form.company.value = p.company;
    if (!p.category && form.category.value !== CLIENT_CATEGORY && state.categories.includes(CLIENT_CATEGORY)) {
      form.category.value = CLIENT_CATEGORY;
    }
    syncCompanyVisibility();
  }
  lastParse = p;
  renderLinks();

  const prev = $('#parsePreview');
  if (!p.found || !p.title) { prev.hidden = true; return; }
  const tags = [];
  if (p.category) tags.push(p.category);
  if (p.urgency) tags.push(URG[p.urgency].label);
  if (p.due !== undefined) tags.push(p.due ? 'Due ' + parseDay(p.due).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) : 'No due date');
  if (p.company) tags.push(p.company);
  if (p.notes) tags.push('Rest → Notes');
  prev.innerHTML = `Will save as: <b>${esc(p.title)}</b><br>${tags.map(x => `<span class="tag">${esc(x)}</span>`).join('')}`;
  prev.hidden = false;
}
form.title.addEventListener('input', () => { clearTimeout(parseTimer); parseTimer = setTimeout(applyQuickParse, 200); });

function renderLinks() {
  const links = [...new Set(linksIn(form.notes.value + '\n' + (lastParse.notes || '')))];
  const box = $('#notesLinks');
  box.innerHTML = links.map(u => {
    let label = u;
    try { const x = new URL(u); label = x.hostname.replace(/^www\./, '') + (x.pathname.length > 1 ? x.pathname : ''); } catch {}
    return `<a href="${esc(u)}" target="_blank" rel="noopener">🔗 ${esc(label)}</a>`;
  }).join('');
  box.hidden = !links.length;
}
form.notes.addEventListener('input', renderLinks);
form.category.addEventListener('change', syncCompanyVisibility);
$('#saveBtn').addEventListener('click', saveEditor);
$('#taskForm').addEventListener('submit', e => { e.preventDefault(); saveEditor(); });
$('#doneToggleBtn').addEventListener('click', () => {
  const t = state.tasks.find(x => x.id === editingId);
  closeOverlay($('#editor'));
  t.status === 'done' ? reopenTask(t.id) : completeTask(t.id);
});
$('#deleteBtn').addEventListener('click', () => {
  if (!confirm('Delete this task?')) return;
  state.tasks = state.tasks.filter(t => t.id !== editingId);
  persistTasks();
  queueOp({ type: 'delete', id: editingId });
  closeOverlay($('#editor'));
  toast('Task deleted');
  render();
});

/* Settings: categories */
function renderCategories() {
  $('#catList').innerHTML = state.categories.map((c, i) => {
    const n = state.tasks.filter(t => t.category === c && t.status === 'open').length;
    return `<li><span>${esc(c)}<span class="count">${n ? n + ' open' : ''}</span></span>
      <button class="remove" data-remove="${i}">Remove</button></li>`;
  }).join('');
}
$('#settingsBtn').addEventListener('click', () => { renderCategories(); renderCloudSettings(); openOverlay($('#settings')); });
$('#catList').addEventListener('click', e => {
  const b = e.target.closest('[data-remove]');
  if (!b) return;
  const c = state.categories[Number(b.dataset.remove)];
  if (state.categories.length === 1) { toast('Keep at least one category'); return; }
  const n = state.tasks.filter(t => t.category === c && t.status === 'open').length;
  if (n && !confirm(`${n} open task(s) use “${c}”. They keep the label. Remove anyway?`)) return;
  state.categories = state.categories.filter(x => x !== c);
  if (state.filter === c) state.filter = 'all';
  persistCategories(); queueOp({ type: 'categories', list: state.categories.slice() }); renderCategories(); render();
});
$('#catAdd').addEventListener('submit', e => {
  e.preventDefault();
  const v = $('#catInput').value.trim();
  if (!v) return;
  if (state.categories.some(c => c.toLowerCase() === v.toLowerCase())) { toast('Already exists'); return; }
  state.categories.push(v);
  $('#catInput').value = '';
  persistCategories(); queueOp({ type: 'categories', list: state.categories.slice() }); renderCategories(); render();
});

/* ---------- Header / tabs ---------- */
$('#chips').addEventListener('click', e => {
  const b = e.target.closest('[data-cat]');
  if (!b) return;
  state.filter = b.dataset.cat;
  render();
});
$('#tabs').addEventListener('click', e => {
  const b = e.target.closest('[data-view]');
  if (!b) return;
  state.view = b.dataset.view;
  Store.save('ui.view', state.view);
  state.query = ''; $('#searchInput').value = '';
  render();
  window.scrollTo(0, 0);
});
$('#sortSelect').addEventListener('change', e => {
  state.sort = e.target.value;
  Store.save('ui.sort', state.sort);
  render();
});
$('#list').addEventListener('click', e => {
  const g = e.target.closest('[data-goto]');
  if (g) { state.view = g.dataset.goto; Store.save('ui.view', state.view); render(); return; }
  const s = e.target.closest('[data-star]');
  if (s) toggleTop3(s.dataset.star);
});
$('#addBtn').addEventListener('click', () => openEditor(null));

let searchTimer;
$('#searchInput').addEventListener('input', e => {
  state.query = e.target.value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { render(); window.scrollTo(0, 0); }, 120);
});
$('#searchInput').addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });   // hide keyboard
$('#searchClear').addEventListener('click', () => {
  state.query = ''; $('#searchInput').value = ''; render();
});



/* Ask the browser to keep our data (helps against iOS clearing storage). */
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}


/* ============================================================
   Google Sheet sync + PIN lock  (Phase 2)
   ============================================================ */
const Cloud = {
  mode: Store.load('cfg.mode', ''),       // 'cloud' | 'local' | '' (not chosen yet)
  url: Store.load('cfg.url', ''),
  sheetUrl: Store.load('cfg.sheetUrl', ''),
  pinLen: Store.load('cfg.pinLen', 0),
  pin: Store.load('cfg.pin', ''),          // remembered so you never have to type it again on this device
  queue: Store.load('sync.queue', []),
  token: null, inflight: false, timer: null, hiddenAt: 0, lastSync: null,
};
const saveQueue = () => Store.save('sync.queue', Cloud.queue);

async function api(body) {
  const res = await fetch(Cloud.url, {
    method: 'POST', redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },   // "simple" request: no CORS preflight
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error('http ' + res.status);
  return res.json();
}

function queueOp(op) {
  if (Cloud.mode !== 'cloud') return;
  if (op.type === 'upsert') Cloud.queue = Cloud.queue.filter(o => !(o.type === 'upsert' && o.task.id === op.task.id));
  if (op.type === 'delete') Cloud.queue = Cloud.queue.filter(o => !(o.type === 'upsert' && o.task.id === op.id));
  if (op.type === 'categories') Cloud.queue = Cloud.queue.filter(o => o.type !== 'categories');
  Cloud.queue.push(op);
  saveQueue();
  setSyncStatus('saving');
  scheduleSync(600);
}
function scheduleSync(ms) { clearTimeout(Cloud.timer); Cloud.timer = setTimeout(syncNow, ms); }

function applyOps(ops) {
  ops.forEach(op => {
    if (op.type === 'upsert') {
      const i = state.tasks.findIndex(t => t.id === op.task.id);
      if (i >= 0) state.tasks[i] = { ...op.task }; else state.tasks.push({ ...op.task });
    } else if (op.type === 'delete') {
      state.tasks = state.tasks.filter(t => t.id !== op.id);
    } else if (op.type === 'categories') {
      state.categories = op.list.slice();
    }
  });
}

async function syncNow() {
  if (Cloud.mode !== 'cloud' || !Cloud.token) return;
  if (Cloud.inflight) { scheduleSync(800); return; }
  Cloud.inflight = true;
  const sending = Cloud.queue.slice();
  if (sending.length) setSyncStatus('saving');
  try {
    const r = await api({ action: 'sync', token: Cloud.token, ops: sending });
    if (!r.ok) {
      if (r.error === 'locked') { Cloud.token = null; Cloud.inflight = false; if (await silentLogin()) scheduleSync(100); return; }
      throw new Error(r.error);
    }
    Cloud.queue = Cloud.queue.filter(o => !sending.includes(o));
    saveQueue();
    state.tasks = r.tasks;
    state.categories = r.categories;
    applyOps(Cloud.queue);                 // keep changes made while this sync was running
    persistTasks(); persistCategories();
    rollOverdue();                         // tasks another device left behind
    if (r.sheetUrl) { Cloud.sheetUrl = r.sheetUrl; Store.save('cfg.sheetUrl', r.sheetUrl); }
    Cloud.lastSync = new Date();
    if (state.filter !== 'all' && !state.categories.includes(state.filter)) state.filter = 'all';
    if ($('#editor').hidden && $('#snooze').hidden) render();
    setSyncStatus(Cloud.queue.length ? 'saving' : 'saved');
    if (Cloud.queue.length) scheduleSync(300);
  } catch (e) {
    setSyncStatus('offline');
    scheduleSync(15000);
  } finally {
    Cloud.inflight = false;
  }
}

let syncDotTimer;
function setSyncStatus(s) {
  const el = $('#syncDot');
  el.hidden = Cloud.mode !== 'cloud';
  el.classList.toggle('offline', s === 'offline');
  el.textContent = { saving: 'Saving…', saved: '✓ Saved', offline: 'Offline · will retry' }[s] || '';
  clearTimeout(syncDotTimer);
  if (s === 'saved') syncDotTimer = setTimeout(() => (el.textContent = ''), 2500);
}

/* ---------- Quiet sign-in with the remembered PIN ---------- */
let signingIn = null;
function silentLogin() {
  if (!Cloud.pin) { lockApp(); return Promise.resolve(false); }
  if (signingIn) return signingIn;
  signingIn = (async () => {
    try {
      const r = await api({ action: 'login', pin: Cloud.pin });
      if (r.ok) { Cloud.token = r.token; return true; }
      if (r.error === 'wrong_pin' || r.error === 'not_setup') {      // PIN was changed or reset in the Sheet
        Cloud.pin = ''; Store.save('cfg.pin', '');
        lockApp(r.error === 'not_setup' ? 'Your PIN was reset — create it again in ⚙︎ → Disconnect, then connect.' : 'Your PIN changed — enter it once');
      } else {
        setSyncStatus('offline'); scheduleRetryLogin();
      }
      return false;
    } catch (e) {
      setSyncStatus('offline'); scheduleRetryLogin();
      return false;
    } finally {
      signingIn = null;
    }
  })();
  return signingIn;
}
let retryLoginTimer;
function scheduleRetryLogin() {
  clearTimeout(retryLoginTimer);
  retryLoginTimer = setTimeout(async () => { if (!Cloud.token && await silentLogin()) syncNow(); }, 15000);
}

/* ---------- PIN screen (only when this device doesn't know the PIN yet) ---------- */
function lockApp(msg) {
  Cloud.token = null;
  clearTimeout(Cloud.timer);
  document.querySelectorAll('.overlay').forEach(o => (o.hidden = true));
  $('#list').innerHTML = '';
  $('#lockMsg').textContent = msg || 'Enter your PIN one last time — this device will remember it';
  $('#lockPin').value = '';
  $('#lock').hidden = false;
  setTimeout(() => $('#lockPin').focus(), 100);
}

function shake(el) { el.classList.remove('lock-shake'); void el.offsetWidth; el.classList.add('lock-shake'); }

function loginError(r) {
  if (r.error === 'wrong_pin') return `Wrong PIN — ${r.triesLeft} ${r.triesLeft === 1 ? 'try' : 'tries'} left`;
  if (r.error === 'too_many') return `Too many tries. Wait ${r.retryMinutes} min and try again.`;
  if (r.error === 'pin_format') return 'PIN must be 4–8 numbers.';
  if (r.error === 'not_setup') return 'This Sheet has no PIN yet. Disconnect and connect again.';
  return 'Something went wrong: ' + r.error;
}

let unlocking = false;
async function tryUnlock() {
  const pin = $('#lockPin').value.trim();
  if (!pin || unlocking) return;
  unlocking = true;
  $('#unlockBtn').textContent = 'Checking…';
  try {
    const r = await api({ action: 'login', pin });
    if (r.ok) {
      Cloud.token = r.token;
      if (pin.length !== Cloud.pinLen) { Cloud.pinLen = pin.length; Store.save('cfg.pinLen', pin.length); }
      Cloud.pin = pin; Store.save('cfg.pin', pin);
      $('#lock').hidden = true;
      render();
      syncNow();
    } else {
      $('#lockMsg').textContent = loginError(r);
      $('#lockPin').value = '';
      shake($('#lockPin'));
    }
  } catch (e) {
    $('#lockMsg').textContent = "Can't reach Google — check your internet.";
  } finally {
    unlocking = false;
    $('#unlockBtn').textContent = 'Unlock';
  }
}
$('#lockForm').addEventListener('submit', e => { e.preventDefault(); tryUnlock(); });
$('#lockPin').addEventListener('input', () => {
  if (Cloud.pinLen && $('#lockPin').value.length === Cloud.pinLen) tryUnlock();
});

/* ---------- First-time connect ---------- */
let sheetIsNew = null;   // true when this Sheet has no PIN yet (first device)
function showSetup() {
  document.querySelectorAll('.overlay').forEach(o => (o.hidden = true));
  $('#setupMsg').textContent = '';
  $('#setupUrl').value = Cloud.url || '';
  $('#setupPin').value = $('#setupPin2').value = '';
  $('#setup').hidden = false;
  if (Cloud.url) checkSheet();
}
const validUrl = u => /^https:\/\/script\.google\.com\/(a\/[^/]+\/)?macros\/s\/[\w-]+\/exec\/?$/.test(u);

async function checkSheet() {
  const url = $('#setupUrl').value.trim();
  sheetIsNew = null;
  $('#setupPin2Wrap').hidden = false;
  $('#setupPinLabel').textContent = 'Create a PIN (4–8 numbers)';
  if (!validUrl(url)) return;
  try {
    const res = await fetch(url, { redirect: 'follow' });
    const r = await res.json();
    if (r.app !== 'MarkTasks') throw new Error('not ours');
    sheetIsNew = !r.ready;
    if (!sheetIsNew) {
      $('#setupPin2Wrap').hidden = true;
      $('#setupPinLabel').textContent = 'Enter your PIN';
    }
    $('#setupMsg').textContent = '';
  } catch (e) {
    $('#setupMsg').textContent = "Couldn't open that link. Check it was copied fully and the deployment is set to “Anyone”.";
  }
}
$('#setupUrl').addEventListener('change', checkSheet);
$('#setupUrl').addEventListener('paste', () => setTimeout(checkSheet, 50));

$('#setupForm').addEventListener('submit', async e => {
  e.preventDefault();
  const url = $('#setupUrl').value.trim();
  const pin = $('#setupPin').value.trim();
  const msg = $('#setupMsg');
  if (!validUrl(url)) { msg.textContent = 'That link should start with https://script.google.com/macros/s/ and end with /exec'; return; }
  if (!/^\d{4,8}$/.test(pin)) { msg.textContent = 'PIN must be 4–8 numbers.'; return; }
  if (sheetIsNew !== false && pin !== $('#setupPin2').value.trim()) { msg.textContent = "The two PINs don't match."; return; }

  $('#setupBtn').textContent = 'Connecting…';
  Cloud.url = url;
  try {
    const r = await api({ action: 'setup', pin });
    if (!r.ok) { msg.textContent = loginError(r); return; }
    Cloud.mode = 'cloud';
    Cloud.token = r.token;
    Cloud.pinLen = pin.length;
    Cloud.sheetUrl = r.sheetUrl || '';
    Store.save('cfg.mode', 'cloud'); Store.save('cfg.url', url);
    Store.save('cfg.pinLen', pin.length); Store.save('cfg.sheetUrl', Cloud.sheetUrl);
    Cloud.pin = pin; Store.save('cfg.pin', pin);

    // Move everything already on this device into the Sheet (newest change wins on the Sheet side).
    Cloud.queue = state.tasks.map(t => ({ type: 'upsert', task: { ...t } }));
    if (sheetIsNew) Cloud.queue.push({ type: 'categories', list: state.categories.slice() });
    saveQueue();

    $('#setup').hidden = true;
    render();
    toast(state.tasks.length ? `Connected — moving ${state.tasks.length} task(s) to your Sheet` : 'Connected to your Google Sheet');
    syncNow();
  } catch (err) {
    msg.textContent = "Can't reach that link. Check your internet and that the deployment is set to “Anyone”.";
  } finally {
    $('#setupBtn').textContent = 'Connect';
  }
});
$('#setupLater').addEventListener('click', () => {
  Cloud.mode = 'local'; Store.save('cfg.mode', 'local');
  $('#setup').hidden = true;
  render();
});

/* ---------- Settings: Google Sheet section ---------- */
function renderCloudSettings() {
  const on = Cloud.mode === 'cloud';
  $('#cloudOn').hidden = !on;
  $('#cloudOff').hidden = on;
  if (on) {
    const when = Cloud.lastSync ? Cloud.lastSync.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '—';
    const pending = Cloud.queue.length ? ` · ${Cloud.queue.length} change(s) waiting` : '';
    $('#cloudStatus').textContent = `Connected · last synced ${when}${pending}`;
    $('#openSheetBtn').href = Cloud.sheetUrl || 'https://docs.google.com/spreadsheets/';
  }
}
$('#syncNowBtn').addEventListener('click', async () => { await syncNow(); renderCloudSettings(); toast('Synced'); });
$('#connectBtn').addEventListener('click', showSetup);
$('#disconnectBtn').addEventListener('click', () => {
  const waiting = Cloud.queue.length ? `\n\n${Cloud.queue.length} change(s) have not reached the Sheet yet and will stay on this device only.` : '';
  if (!confirm('Disconnect this device from your Google Sheet? Your tasks stay safe in the Sheet.' + waiting)) return;
  Cloud.mode = 'local'; Cloud.token = null; Cloud.queue = []; Cloud.pin = '';
  Store.save('cfg.mode', 'local'); Store.save('cfg.pin', ''); saveQueue();
  closeOverlay($('#settings'));
  setSyncStatus('');
  render();
});

/* ---------- App lifecycle ---------- */
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { Cloud.hiddenAt = Date.now(); return; }
  if (Cloud.mode !== 'cloud') { rollOverdue(); render(); return; }
  if (Cloud.token) syncNow();             // pick up changes made on other devices (also moves late tasks)
  else if ($('#lock').hidden) silentLogin().then(ok => ok && syncNow());
  if ($('#lock').hidden) render();        // dates may have changed
});
window.addEventListener('online', () => { if (Cloud.token) syncNow(); });

async function init() {
  if (Cloud.mode === 'cloud') {
    if (!Cloud.pin) { lockApp(); return; }
    render();                              // show the saved copy right away
    setSyncStatus('saving');
    if (await silentLogin()) syncNow();
  } else if (Cloud.mode === 'local') { rollOverdue(); render(); }
  else { render(); showSetup(); }
}
init();
