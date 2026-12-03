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
const KEY_AHEAD = '(?=\\s*(?:\\||\\n|$|[,;]?\\s*(?:urgency|priority|due(?:\\s*date)?|category|cat|company|client)\\s*[:=]))';
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function parseDue(raw) {
  const v = raw.toLowerCase().replace(/[.,;]+$/, '').trim();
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

  take(/(^|[\s|,;(-])(?:urgency|priority|urg)\s*[:=]\s*(critical|urgent|high|normal|medium|low)\b/gi,
    (m, pre, w) => { out.urgency = URG_WORDS[w.toLowerCase()]; return pre; });

  take(new RegExp('(^|[\\s|,;(-])due(?:\\s*date)?\\s*[:=]\\s*([^|\\n]+?)' + KEY_AHEAD, 'gi'),
    (m, pre, v) => { const d = parseDue(v); if (d === undefined) return null; out.due = d; return pre; });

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
  view: Store.load('ui.view', 'today'),
  filter: 'all',
  sort: Store.load('ui.sort', 'smart'),
};
const persistTasks = () => Store.save('tasks.v1', state.tasks);
const persistCategories = () => Store.save('categories.v1', state.categories);

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

function newTask(fields) {
  const now = new Date().toISOString();
  return {
    id: uid(), title: '', notes: '', category: state.categories[0] || 'Personal', company: '',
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

function taskRow(t) {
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
        <div class="t-title">${esc(t.title)}</div>
        <div class="t-meta">${meta.join('')}</div>
      </div>${star}
    </div>
  </li>`;
}

const section = (title, items) => items.length
  ? `${title ? `<div class="section-title">${title}</div>` : ''}<ul class="rows">${items.map(taskRow).join('')}</ul>` : '';

const EMPTY = {
  today: ['Nothing for today', 'Tasks due today, overdue tasks and your Top 3 show here.'],
  upcoming: ['Nothing upcoming', 'Tasks with a future due date show here.'],
  overdue: ['All caught up', 'No overdue tasks.'],
  all: ['No tasks yet', 'Tap + to add your first task.'],
  done: ['Nothing completed yet', 'Swipe a task right to mark it done.'],
};

function render() {
  $('#viewTitle').textContent = VIEW_TITLES[state.view];
  $('#sortSelect').value = state.sort;
  $('#sortLabel').textContent = $('#sortSelect').selectedOptions[0].text.replace(' sort', '');
  $('#sortSelect').parentElement.hidden = state.view === 'done';
  renderChips();
  renderTabs();

  const list = tasksForView(state.view);
  let html;
  if (!list.length) {
    const [h, p] = EMPTY[state.view];
    html = `<div class="empty"><b>${h}</b>${p}</div>`;
  } else if (state.view === 'today') {
    const top = list.filter(t => t.top3);
    const rest = list.filter(t => !t.top3);
    html = section('★ Top 3', top) + section('Due today & overdue', rest);
  } else {
    html = section('', list);
  }
  $('#list').innerHTML = html;
  $('#list').querySelectorAll('.row').forEach(attachSwipe);
}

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
               : newTask({ category: state.filter !== 'all' ? state.filter : (state.categories[0] || 'Personal') });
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

  if (editingId) updateTask(editingId, fields);
  else { state.tasks.push(newTask(fields)); persistTasks(); }
  closeOverlay($('#editor'));
  render();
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
$('#settingsBtn').addEventListener('click', () => { renderCategories(); openOverlay($('#settings')); });
$('#catList').addEventListener('click', e => {
  const b = e.target.closest('[data-remove]');
  if (!b) return;
  const c = state.categories[Number(b.dataset.remove)];
  if (state.categories.length === 1) { toast('Keep at least one category'); return; }
  const n = state.tasks.filter(t => t.category === c && t.status === 'open').length;
  if (n && !confirm(`${n} open task(s) use “${c}”. They keep the label. Remove anyway?`)) return;
  state.categories = state.categories.filter(x => x !== c);
  if (state.filter === c) state.filter = 'all';
  persistCategories(); renderCategories(); render();
});
$('#catAdd').addEventListener('submit', e => {
  e.preventDefault();
  const v = $('#catInput').value.trim();
  if (!v) return;
  if (state.categories.some(c => c.toLowerCase() === v.toLowerCase())) { toast('Already exists'); return; }
  state.categories.push(v);
  $('#catInput').value = '';
  persistCategories(); renderCategories(); render();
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
  render();
  window.scrollTo(0, 0);
});
$('#sortSelect').addEventListener('change', e => {
  state.sort = e.target.value;
  Store.save('ui.sort', state.sort);
  render();
});
$('#list').addEventListener('click', e => {
  const s = e.target.closest('[data-star]');
  if (s) toggleTop3(s.dataset.star);
});
$('#addBtn').addEventListener('click', () => openEditor(null));

/* Re-render when the app comes back to the foreground (dates may have changed). */
document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });

/* Ask the browser to keep our data (helps against iOS clearing storage). */
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

render();
