/**
 * MarkTasks — Google Sheet connector
 * Paste this whole file into Extensions → Apps Script of your MarkTasks Google Sheet,
 * then Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone).
 *
 * Your tasks live only in this Sheet. The app can read or change them only
 * after your PIN is entered. Forgot your PIN? In the Apps Script editor pick
 * the function "resetPin" from the toolbar and press Run, then set a new PIN in the app.
 */

const TASK_COLS = ['id', 'title', 'notes', 'category', 'company', 'urgency', 'input_date', 'due_date',
  'status', 'completed_at', 'repeat_rule', 'top3', 'subtasks', 'attachments', 'updated_at'];
const HEADERS = ['ID', 'Title', 'Notes', 'Category', 'Company', 'Urgency', 'Input date', 'Due date',
  'Status', 'Completed at', 'Repeat', 'Top 3', 'Subtasks', 'Attachments', 'Updated at'];
const URG_LABELS = { 1: 'Critical', 2: 'High', 3: 'Normal', 4: 'Low' };
const DEFAULT_CATEGORIES = ['Personal', 'Clients', 'Family', 'Work', 'Home', 'Health'];
const TOKEN_HOURS = 12;
const MAX_FAILS = 5;
const LOCKOUT_MINUTES = 15;

/* ---------------- Web entry points ---------------- */

function doGet() {
  return json({ ok: true, app: 'MarkTasks', ready: !!props().getProperty('PIN_HASH') });
}

function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return json({ ok: false, error: 'bad_request' }); }
  try {
    if (req.action === 'setup') return json(setup(req.pin));
    if (req.action === 'login') return json(login(req.pin));
    if (!validToken(req.token)) return json({ ok: false, error: 'locked' });

    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      if (req.action === 'sync') return json(sync(req.ops || []));
      return json({ ok: false, error: 'unknown_action' });
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return json({ ok: false, error: String(err && err.message || err) });
  }
}

/* ---------------- PIN + sessions ---------------- */

function setup(pin) {
  if (props().getProperty('PIN_HASH')) return login(pin);          // already set up: just log in
  if (!/^\d{4,8}$/.test(String(pin || ''))) return { ok: false, error: 'pin_format' };
  const salt = Utilities.getUuid();
  props().setProperties({ PIN_SALT: salt, PIN_HASH: hash(salt, pin), FAILS: '0', LOCK_UNTIL: '0' });
  ensureSheets();
  return { ok: true, token: newToken(), sheetUrl: SpreadsheetApp.getActiveSpreadsheet().getUrl() };
}

function login(pin) {
  const p = props();
  if (!p.getProperty('PIN_HASH')) return { ok: false, error: 'not_setup' };
  const lockUntil = Number(p.getProperty('LOCK_UNTIL') || 0);
  if (Date.now() < lockUntil) return { ok: false, error: 'too_many', retryMinutes: Math.ceil((lockUntil - Date.now()) / 60000) };

  if (hash(p.getProperty('PIN_SALT'), pin) !== p.getProperty('PIN_HASH')) {
    const fails = Number(p.getProperty('FAILS') || 0) + 1;
    if (fails >= MAX_FAILS) {
      p.setProperties({ FAILS: '0', LOCK_UNTIL: String(Date.now() + LOCKOUT_MINUTES * 60000) });
      return { ok: false, error: 'too_many', retryMinutes: LOCKOUT_MINUTES };
    }
    p.setProperty('FAILS', String(fails));
    return { ok: false, error: 'wrong_pin', triesLeft: MAX_FAILS - fails };
  }
  p.setProperty('FAILS', '0');
  ensureSheets();
  return { ok: true, token: newToken(), sheetUrl: SpreadsheetApp.getActiveSpreadsheet().getUrl() };
}

function newToken() {
  const tokens = liveTokens();
  const t = Utilities.getUuid() + Utilities.getUuid();
  tokens[t] = Date.now() + TOKEN_HOURS * 3600000;
  props().setProperty('TOKENS', JSON.stringify(tokens));
  return t;
}

function liveTokens() {
  let tokens = {};
  try { tokens = JSON.parse(props().getProperty('TOKENS') || '{}'); } catch (e) {}
  const now = Date.now();
  Object.keys(tokens).forEach(k => { if (tokens[k] < now) delete tokens[k]; });
  return tokens;
}

function validToken(t) {
  if (!t) return false;
  const exp = liveTokens()[t];
  return !!exp && exp > Date.now();
}

function hash(salt, pin) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + String(pin));
  return bytes.map(b => ('0' + (b & 0xff).toString(16)).slice(-2)).join('');
}

/** Run this from the Apps Script editor if you forget your PIN. */
function resetPin() {
  ['PIN_HASH', 'PIN_SALT', 'TOKENS', 'FAILS', 'LOCK_UNTIL'].forEach(k => props().deleteProperty(k));
  Logger.log('PIN cleared. Open the app and set a new PIN.');
}

/* ---------------- Data ---------------- */

function sync(ops) {
  const { tasksSheet, catSheet } = ensureSheets();
  let tasks = readTasks(tasksSheet);
  let categories = readCategories(catSheet);
  let tasksChanged = tasks.some(t => t._newId), catsChanged = false;   // rows typed by hand get an ID saved
  tasks.forEach(t => { delete t._newId; });

  const index = {};
  tasks.forEach((t, i) => { index[t.id] = i; });

  ops.forEach(op => {
    if (op.type === 'upsert' && op.task && op.task.id) {
      const i = index[op.task.id];
      if (i === undefined) {
        index[op.task.id] = tasks.length;
        tasks.push(op.task);
      } else if (String(tasks[i].updated_at || '') <= String(op.task.updated_at || '')) {
        tasks[i] = op.task;                                    // newest change wins
      }
      tasksChanged = true;
    } else if (op.type === 'delete' && op.id) {
      tasks = tasks.filter(t => t.id !== op.id);
      Object.keys(index).forEach(k => delete index[k]);
      tasks.forEach((t, j) => { index[t.id] = j; });
      tasksChanged = true;
    } else if (op.type === 'categories' && Array.isArray(op.list) && op.list.length) {
      categories = op.list.map(String);
      catsChanged = true;
    }
  });

  if (tasksChanged) writeTasks(tasksSheet, tasks);
  if (catsChanged) writeCategories(catSheet, categories);
  return { ok: true, tasks, categories, sheetUrl: SpreadsheetApp.getActiveSpreadsheet().getUrl() };
}

function ensureSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let tasksSheet = ss.getSheetByName('Tasks');
  if (!tasksSheet) {
    tasksSheet = ss.insertSheet('Tasks', 0);
    tasksSheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
    tasksSheet.setFrozenRows(1);
    tasksSheet.getRange(1, 1, tasksSheet.getMaxRows(), HEADERS.length).setNumberFormat('@'); // keep dates as plain text
    tasksSheet.setColumnWidth(2, 320);
    tasksSheet.setColumnWidth(3, 320);
    tasksSheet.hideColumns(1);                                   // the ID column is for the app only
  }
  let catSheet = ss.getSheetByName('Categories');
  if (!catSheet) {
    catSheet = ss.insertSheet('Categories');
    catSheet.getRange(1, 1).setValue('Category').setFontWeight('bold');
    catSheet.setFrozenRows(1);
    catSheet.getRange(2, 1, DEFAULT_CATEGORIES.length, 1).setValues(DEFAULT_CATEGORIES.map(c => [c]));
  }
  const blank = ss.getSheetByName('Sheet1');
  if (blank && blank.getLastRow() === 0 && ss.getSheets().length > 2) ss.deleteSheet(blank);
  return { tasksSheet, catSheet };
}

function readTasks(sheet) {
  const last = sheet.getLastRow();
  if (last < 2) return [];
  const tz = Session.getScriptTimeZone();
  const rows = sheet.getRange(2, 1, last - 1, TASK_COLS.length).getValues();
  return rows.filter(r => r[0] || r[1]).map(r => {
    const t = {};
    TASK_COLS.forEach((c, i) => {
      let v = r[i];
      if (v instanceof Date) v = Utilities.formatDate(v, tz, c.endsWith('_at') ? "yyyy-MM-dd'T'HH:mm:ss'Z'" : 'yyyy-MM-dd');
      t[c] = v === null || v === undefined ? '' : String(v);
    });
    const u = Object.keys(URG_LABELS).find(k => URG_LABELS[k].toLowerCase() === t.urgency.toLowerCase());
    t.urgency = Number(u || t.urgency) || 3;
    t.top3 = t.top3.toUpperCase() === 'TRUE';
    t.status = t.status.toLowerCase() === 'done' ? 'done' : 'open';
    t.subtasks = parseList(t.subtasks);
    t.attachments = parseList(t.attachments);
    if (!t.id) { t.id = 'sheet' + Utilities.getUuid().slice(0, 8); t._newId = true; }   // row added by hand in the Sheet
    if (!t.input_date) t.input_date = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
    if (!t.category) t.category = 'Personal';
    return t;
  });
}

function writeTasks(sheet, tasks) {
  const last = sheet.getLastRow();
  if (last > 1) sheet.getRange(2, 1, last - 1, TASK_COLS.length).clearContent();
  if (!tasks.length) return;
  const rows = tasks.map(t => TASK_COLS.map(c => {
    const v = t[c];
    if (c === 'urgency') return URG_LABELS[v] || 'Normal';
    if (c === 'top3') return v ? 'TRUE' : 'FALSE';
    if (c === 'status') return v === 'done' ? 'done' : 'open';
    if (c === 'subtasks' || c === 'attachments') return Array.isArray(v) && v.length ? JSON.stringify(v) : '';
    return v === null || v === undefined ? '' : String(v);
  }));
  const range = sheet.getRange(2, 1, rows.length, TASK_COLS.length);
  range.setNumberFormat('@');
  range.setValues(rows);
}

function readCategories(sheet) {
  const last = sheet.getLastRow();
  if (last < 2) return DEFAULT_CATEGORIES.slice();
  const list = sheet.getRange(2, 1, last - 1, 1).getValues().map(r => String(r[0]).trim()).filter(Boolean);
  return list.length ? list : DEFAULT_CATEGORIES.slice();
}

function writeCategories(sheet, list) {
  const last = sheet.getLastRow();
  if (last > 1) sheet.getRange(2, 1, last - 1, 1).clearContent();
  sheet.getRange(2, 1, list.length, 1).setValues(list.map(c => [c]));
}

/* ---------------- Helpers ---------------- */

function parseList(s) {
  if (!s) return [];
  try { const v = JSON.parse(s); return Array.isArray(v) ? v : []; } catch (e) { return []; }
}
function props() { return PropertiesService.getScriptProperties(); }
function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
