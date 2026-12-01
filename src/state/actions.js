// Editing commands over the store: what menus, keys, toolbar and grid all call.

import { store, set, commit, tryCommit, emit } from './store.js';
import * as agendaModule from '../model/agenda.js';
import { BLOCK_CHOICES, GAP_CHOICES, CAP_CHOICES, LOAD_CHOICES, DEFAULT_AGENDA, FOCUS_CHOICES } from '../model/calendar.js';
import { cleanFocus } from '../model/focus.js';
import { hosted } from '../host.js';
import { insertTask as insertTaskRaw, removeTasks, indentTasks, outdentTasks, moveTask, linkChain, unlinkAll, link, unlink, taskIndex, descendants, setTaskField, setFinish, isSummary, getTask, addResource, personResource, removeResource, setResourceField, assign, unassign, setStage, addStage, renameStage, removeStage, moveStage, setStageDone, addTimesheet, removeTimesheet, setTimesheetField, breakIntoSubtasks, isSummary as isSummaryAt, addFeed, removeFeed, setFeedField, setFeedEvents, feeds, getFeed, setPhaseField, removePhase, movePhase, getPhase, phases, cleanField, fieldsOf, getField, removeField, setFieldValue, getResource, setPin, removePin, clearPins, phaseOf, pinsOf, stopWork, saveEvent, removeEvent, addComment, spawnRoutines, takeTasks, putTasks, moduleFromSummary, addModuleTasks, setSummaryStage } from '../model/model.js';
import { workspaceNow } from './sync.js';
import * as docsModel from '../model/docs.js';
import { today as localToday } from '../model/calendar.js';
import { taskDefaults } from '../ui/taskdefaults.js';
import { addStagesFrom } from '../model/templates.js';
import { setProjectField, commentOnProject, extendStage, fixTaskToStage, completeStage, cancelStage, reopenStage, setCurrentStage, autoAdvance, insertStage } from '../model/stages.js';

export const hint = (text) => set({ hint: text });
/** Run an undoable edit; true when it applied, false when it threw (the message is shown as the hint). */
function attempt(label, fn) { try { commit(label, fn); return true; } catch { return false; } }

export const activeId = () => store.ui.selection[store.ui.selection.length - 1] || null;
export const activeTask = () => getTask(store.project, activeId());

// ---------------------------------------------------------------- selection

export function selectTask(id, { extend = false, range = false } = {}) {
  const { ui, project } = store;
  if (!id) { set({ selection: [] }); return; }
  if (range && ui.selection.length) {
    const a = taskIndex(project, activeId()), b = taskIndex(project, id);
    const [lo, hi] = a < b ? [a, b] : [b, a];
    const ids = project.tasks.slice(lo, hi + 1).map((t) => t.id).filter((x) => visibleIds().has(x));
    set({ selection: id === project.tasks[lo].id ? ids.reverse() : ids });
  } else if (extend) {
    set({ selection: ui.selection.includes(id) ? ui.selection.filter((x) => x !== id) : [...ui.selection, id] });
  } else set({ selection: [id] });
}
export function selectAll() { set({ selection: store.project.tasks.map((t) => t.id) }); }

/** Tasks shown in the grid: everything not hidden under a collapsed summary. */
export function visibleTasks() {
  const { project, ui } = store;
  const out = [];
  let hideBelow = Infinity;
  project.tasks.forEach((t, i) => {
    if (t.level > hideBelow) return;
    hideBelow = Infinity;
    out.push(t);
    if (ui.collapsed[t.id] && isSummary(project, i)) hideBelow = t.level;
  });
  return out;
}
export const visibleIds = () => new Set(visibleTasks().map((t) => t.id));

export function toggleCollapse(id) {
  const collapsed = { ...store.ui.collapsed };
  if (collapsed[id]) delete collapsed[id]; else collapsed[id] = true;
  set({ collapsed });
}
export function collapseAll(on) {
  const { project } = store;
  const collapsed = {};
  if (on) project.tasks.forEach((t, i) => { if (isSummary(project, i)) collapsed[t.id] = true; });
  set({ collapsed });
}
export function revealTask(id) {
  const { project, ui } = store;
  const i = taskIndex(project, id);
  if (i < 0) return;
  const collapsed = { ...ui.collapsed };
  let lvl = project.tasks[i].level;
  for (let j = i - 1; j >= 0; j--) if (project.tasks[j].level < lvl) { delete collapsed[project.tasks[j].id]; lvl = project.tasks[j].level; }
  set({ collapsed });
}

/** Move the active row up or down among the visible rows. */
export function moveCursor(delta, { extend = false } = {}) {
  const rows = visibleTasks();
  if (!rows.length) return;
  const cur = rows.findIndex((t) => t.id === activeId());
  const next = rows[Math.max(0, Math.min(rows.length - 1, (cur < 0 ? (delta > 0 ? -1 : rows.length) : cur) + delta))];
  selectTask(next.id, { range: extend });
}

/**
 * Who a new task goes to when nobody is named: the workspace's default
 * assignee (Workspace settings), else the one in Task defaults. They join the
 * plan as a resource if they are not on it yet.
 */
export function defaultAssigneeFor(p) {
  const w = workspaceNow(p.workspaceId);
  if (w?.defaultAssignee?.name) return w.defaultAssignee;
  const d = taskDefaults();
  return d.assigneeName ? { personId: d.assigneeId || null, name: d.assigneeName } : null;
}
export function applyDefaultAssignee(p, t) {
  if (!t || t.assignments.length || t.milestone) return;
  const who = defaultAssigneeFor(p);
  if (!who) return;
  assign(p, t.id, personResource(p, who).id, 1);
}
/** A task inserted by the planner: as the model makes it, then given its default assignee. */
function insertTask(p, at, props = {}) {
  const t = insertTaskRaw(p, at, props);
  applyDefaultAssignee(p, t);
  return t;
}

// ---------------------------------------------------------------- tasks

export function newTaskBelow() {
  const { project } = store;
  const id = activeId();
  const at = id ? taskIndex(project, id) + 1 + descendants(project, taskIndex(project, id)).length : project.tasks.length;
  const t = commit('Insert task', (p) => insertTask(p, at, id ? { level: getTask(p, id).level } : {}));
  set({ selection: [t.id], activeCol: 'name', editing: { kind: 'task', id: t.id, col: 'name' } });
  return t;
}
/** A new task at the end of a summary's tasks, one level in. */
export function newSubtask(summaryId) {
  const { project } = store;
  const i = taskIndex(project, summaryId);
  if (i < 0) return null;
  const at = i + 1 + descendants(project, i).length;
  const t = commit('Insert task', (p) => insertTask(p, at, { level: getTask(p, summaryId).level + 1 }));
  if (store.ui.collapsed[summaryId]) toggleCollapse(summaryId);
  set({ selection: [t.id], activeCol: 'name', editing: { kind: 'task', id: t.id, col: 'name' } });
  return t;
}
export function newTaskAbove() {
  const { project } = store;
  const id = activeId();
  const at = id ? taskIndex(project, id) : 0;
  const t = commit('Insert task', (p) => insertTask(p, at, id ? { level: getTask(p, id).level } : {}));
  set({ selection: [t.id], activeCol: 'name', editing: { kind: 'task', id: t.id, col: 'name' } });
  return t;
}
export function newMilestone() {
  const t = newTaskBelow();
  tryCommit('Milestone', (p) => setTaskField(p, t.id, 'milestone', true));
}
export function deleteSelection() {
  const ids = store.ui.selection;
  if (!ids.length) { hint('Select a task first.'); return; }
  const { project } = store;
  const first = Math.min(...ids.map((id) => taskIndex(project, id)));
  commit(`Delete ${ids.length > 1 ? `${ids.length} tasks` : 'task'}`, (p) => removeTasks(p, ids));
  const next = store.project.tasks[Math.min(first, store.project.tasks.length - 1)];
  set({ selection: next ? [next.id] : [] });
}
export function indentSelection() {
  const ids = store.ui.selection;
  if (!ids.length) return;
  const n = tryCommit('Indent', (p) => indentTasks(p, ids));
  if (n === 0) hint('The first task in a group cannot be indented further.');
}
export function outdentSelection() {
  const ids = store.ui.selection;
  if (!ids.length) return;
  const n = tryCommit('Outdent', (p) => outdentTasks(p, ids));
  if (n === 0) hint('The task is already at the top level.');
}
export function moveSelection(dir) {
  const id = activeId();
  if (!id) return;
  const ok = tryCommit(dir < 0 ? 'Move up' : 'Move down', (p) => moveTask(p, id, dir));
  if (!ok) hint('There is no sibling to move past.');
}
export function linkSelection() {
  const ids = store.ui.selection;
  if (ids.length < 2) { hint('Select two or more tasks (⇧-click or ⌘-click), then link them in order.'); return; }
  const idx = ids.map((id) => taskIndex(store.project, id)).sort((a, b) => a - b);
  const missing = idx.slice(1).some((i, k) => !store.project.tasks[i].predecessors.some((l) => l.id === store.project.tasks[idx[k]].id));
  if (!missing) { hint('Those tasks are already linked in that order.'); return; }
  const n = tryCommit('Link tasks', (p) => linkChain(p, ids));
  if (n === 0) hint('Those tasks cannot be linked (a summary and its own subtask, or a circular chain).');
}
export function unlinkSelection() {
  const ids = store.ui.selection;
  if (!ids.length) return;
  const n = tryCommit('Unlink tasks', (p) => unlinkAll(p, ids));
  if (n === 0) hint('Nothing was linked.');
}
export function linkTasks(fromId, toId, type = 'FS', lag = 0) {
  return attempt('Link tasks', (p) => link(p, fromId, toId, type, lag));
}
export function unlinkTasks(fromId, toId) { tryCommit('Unlink', (p) => unlink(p, fromId, toId)); }

/** A summary is a heading over tasks: it is not done, or a milestone, on its own. */
const summaryNo = (id, what) => {
  const i = taskIndex(store.project, id);
  if (i >= 0 && isSummary(store.project, i)) { hint(`A summary is not a task — ${what}`); return true; }
  return false;
};
export function toggleMilestone() {
  const t = activeTask();
  if (!t) return;
  if (summaryNo(t.id, 'make one of its tasks a milestone instead.')) return;
  tryCommit(t.milestone ? 'Not a milestone' : 'Milestone', (p) => setTaskField(p, t.id, 'milestone', !t.milestone));
}

/** Set a task field from user input; errors surface as the status hint. Returns true on success. */
export function editTask(id, field, value) {
  const label = { name: 'Rename', duration: 'Duration', start: 'Start', finish: 'Finish', percent: 'Progress', predecessors: 'Links', resources: 'Assignments' }[field] || `Edit ${field}`;
  if (field === 'finish') {
    const info = store.schedule.tasks[id];
    return attempt(label, (p) => setFinish(p, id, info.startIso, value));
  }
  // Every edit to a task may finish its stage; the project then moves on.
  const ok = attempt(label, (p) => { setTaskField(p, id, field, value); autoAdvance(p); });
  // Typing "Ana, Ben" into Resource Names invents resources; each one that is
  // new to the shelf joins the directory, so the next plan can pick them.
  if (ok && field === 'resources') void linkNewResources();
  return ok;
}

/** Any resource here that is not yet a person in the directory becomes one. */
async function linkNewResources() {
  for (const r of [...store.project.resources]) if (!r.personId) await rememberResource(r.id);
}
export function setPercent(id, percent) { if (summaryNo(id, 'its progress comes from its tasks.')) return false; return editTask(id, 'percent', percent); }
/** Drag a bar: pin the task to a new start with a Start No Earlier Than constraint. */
export function pinStart(id, iso) {
  return attempt('Move task', (p) => { const t = getTask(p, id); t.constraint = { type: t.constraint.type === 'MSO' ? 'MSO' : 'SNET', date: iso }; });
}
export function setDuration(id, days) { return editTask(id, 'duration', days); }

// ---------------------------------------------------------------- resources

/**
 * Add someone to this plan. People already known to the shelf are offered
 * first, because a person is not a per-project thing: bringing Uma into a
 * second plan should be picking her, not typing her in again.
 */
export async function newResource() {
  const { listPeople, rememberPerson } = await import('./sync.js');
  const known = (await listPeople()).filter((person) => !store.project.resources.some((r) => r.personId === person.id));
  if (known.length) {
    const { formDialog } = await import('../ui/dialog.js');
    const answer = await formDialog('Add someone', [
      { key: 'who', label: 'Who', type: 'select', value: known[0].id,
        options: [...known.map((p) => ({ value: p.id, label: `${p.name}${p.group ? ` · ${p.group}` : ''}` })), { value: '__new', label: '＋ Someone new…' }] },
      { key: 'name', label: 'Their name (for someone new)', type: 'text', value: '' },
    ], 'Add');
    if (!answer) return null;
    if (answer.who !== '__new') {
      const person = known.find((p) => p.id === answer.who);
      const r = commit('Add someone', (p) => addResource(p, {
        personId: person.id, name: person.name, initials: person.initials || '',
        type: person.resourceType || 'work', rate: person.rate || 0, group: person.group || '',
      }));
      set({ resourceId: r.id });
      return r;
    }
    const name = String(answer.name || '').trim() || 'New resource';
    const person = await rememberPerson({ name });
    const r = commit('Add someone', (p) => addResource(p, { personId: person?.id || null, name }));
    set({ resourceId: r.id, editing: { kind: 'resource', id: r.id, col: 'name' } });
    return r;
  }
  const r = commit('New resource', (p) => addResource(p, {}));
  set({ resourceId: r.id, editing: { kind: 'resource', id: r.id, col: 'name' } });
  return r;
}

/** Keep the directory in step when a resource is named or re-rated here. */
export async function rememberResource(id) {
  const r = store.project.resources.find((x) => x.id === id);
  if (!r || r.personId) return;
  const { rememberPerson } = await import('./sync.js');
  const person = await rememberPerson({ name: r.name, initials: r.initials, type: r.type, rate: r.rate, group: r.group });
  if (person) tryCommit('Link to the directory', (p) => setResourceField(p, id, 'personId', person.id));
}
export function deleteResource(id = store.ui.resourceId) {
  if (!id) { hint('Select a resource first.'); return; }
  commit('Delete resource', (p) => removeResource(p, id));
  set({ resourceId: null });
}
export function editResource(id, field, value) {
  const ok = attempt('Edit resource', (p) => setResourceField(p, id, field, value));
  // A resource that has just been given a real name becomes a person the other
  // plans can pick, rather than one more copy of the same human being.
  if (ok && field === 'name') void rememberResource(id);
  return ok;
}
export function assignResource(taskId, resourceId, units = 1) { return attempt('Assign', (p) => assign(p, taskId, resourceId, units)); }
export function unassignResource(taskId, resourceId) { tryCommit('Unassign', (p) => unassign(p, taskId, resourceId)); }

// ---------------------------------------------------------------- calendars

/** What the sync server said, as an Error worth showing. */
async function serverError(res, what) {
  let code = '';
  try { code = (await res.json()).error || ''; } catch { /* not JSON */ }
  if (code === 'reconnect') return new Error(`${what}: Google needs you to connect this account again (Settings ▸ Calendars ▸ Google accounts).`);
  if (res.status === 401) return new Error(`${what}: sign in to your sync server first.`);
  return new Error(`${what} could not be read${code ? ` — ${code}` : ` (${res.status})`}.`);
}

/**
 * Read a calendar's ICS. A page cannot fetch one directly — Google and
 * Outlook serve those addresses without CORS headers — so it goes through a
 * server: `./serve.sh` when the page is served locally by it, otherwise the
 * sync server (`/calendar/ics`), which is also what lets the Mac app do it.
 */
async function fetchIcs(url) {
  const local = !hosted && typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  if (local) {
    try {
      const res = await fetch(`/api/ics?url=${encodeURIComponent(url)}`);
      if (res.ok) return res.text();
    } catch { /* not serve.sh: try the sync server */ }
  }
  const { serverFetch } = await import('./sync.js');
  const res = await serverFetch(`/calendar/ics?url=${encodeURIComponent(url)}`);
  if (!res.ok) throw await serverError(res, 'The calendar');
  return res.text();
}

/** A signed-in Google calendar's events, from four weeks ago to four months ahead, as the planner keeps them. */
async function fetchGoogleEvents(feed) {
  const { serverFetch } = await import('./sync.js');
  const from = new Date(Date.now() - 28 * 86_400_000).toISOString();
  const to = new Date(Date.now() + 120 * 86_400_000).toISOString();
  const q = new URLSearchParams({ account: feed.google.account, calendar: feed.google.calendarId, from, to });
  const res = await serverFetch(`/calendar/google/events?${q}`);
  if (!res.ok) throw await serverError(res, feed.name);
  const { events } = await res.json();
  // An all-day event is a local day, midnight to midnight; a timed one is an instant.
  const at = (v, allDay) => (allDay ? (([y, m, d]) => new Date(y, m - 1, d).getTime())(String(v).split('-').map(Number)) : Date.parse(v));
  return (events || []).map((e) => ({ ...e, start: at(e.start, e.allDay), end: at(e.end, e.allDay) }));
}

/** Ask for an address, and say where each provider keeps theirs. */
export async function connectCalendarDialog() {
  const { formDialog } = await import('../ui/dialog.js');
  const answer = await formDialog('Connect a calendar', [
    { key: 'provider', label: 'Where it comes from', type: 'select', value: 'google',
      options: [{ value: 'google', label: 'Google Calendar' }, { value: 'outlook', label: 'Outlook' }, { value: 'ics', label: 'Other (iCalendar)' }] },
    { key: 'url', label: 'Private iCalendar address', type: 'text', placeholder: 'https://…',
      hint: 'Google: Settings ▸ Settings for my calendars ▸ Integrate calendar ▸ Secret address in iCal format. Outlook: Settings ▸ Calendar ▸ Shared calendars ▸ Publish a calendar ▸ ICS.' },
    { key: 'name', label: 'Called', type: 'text', value: 'My calendar' },
    { key: 'resourceId', label: 'Whose hours these are', type: 'select', value: '',
      options: [{ value: '', label: 'Me / unassigned' }, ...store.project.resources.map((r) => ({ value: r.id, label: r.name }))] },
  ], 'Connect');
  if (!answer) return null;
  return connectCalendar(answer);
}

export function connectCalendar({ name, url, provider, resourceId }) {
  const feed = tryCommit('Connect a calendar', (p) => addFeed(p, { name, url, provider, resourceId }));
  if (feed) void refreshCalendar(feed.id);
  return feed;
}

export async function refreshCalendar(id) {
  const feed = getFeed(store.project, id);
  if (!feed) return false;
  set({ hint: `Reading ${feed.name}…` });
  try {
    let events;
    let name = null;
    if (feed.google) events = await fetchGoogleEvents(feed);
    else {
      const { parseIcs } = await import('../io/ics.js');
      ({ events, name } = parseIcs(await fetchIcs(feed.url)));
    }
    const kept = tryCommit('Read a calendar', (p) => {
      const n = setFeedEvents(p, id, events);
      if (name && getFeed(p, id).name === 'My calendar') setFeedField(p, id, 'name', name);
      return n;
    });
    set({ hint: kept === undefined ? store.ui.hint : `${feed.name}: ${kept} busy event${kept === 1 ? '' : 's'}.` });
    return kept !== undefined;
  } catch (err) {
    set({ hint: err.message });
    return false;
  }
}

/** Calendars last read more than half an hour ago, read again — quietly, as the calendar opens. */
let refreshingStale = false;
export async function refreshStaleCalendars(maxAgeMs = 30 * 60_000) {
  if (refreshingStale) return;
  refreshingStale = true;
  try {
    for (const f of feeds(store.project)) {
      if (!f.fetchedAt || Date.now() - f.fetchedAt > maxAgeMs) await refreshCalendar(f.id);
    }
  } finally { refreshingStale = false; }
}

/** Add a signed-in Google account's calendar, and read it. */
export function connectGoogleCalendar({ account, calendarId, name, resourceId = null }) {
  const feed = tryCommit('Connect a calendar', (p) => addFeed(p, { name, provider: 'google', resourceId, google: { account, calendarId } }));
  if (feed) void refreshCalendar(feed.id);
  return feed;
}
export function editCalendar(id, field, value) { return attempt('Edit calendar', (p) => setFeedField(p, id, field, value)); }
export function disconnectCalendar(id) { return attempt('Disconnect a calendar', (p) => removeFeed(p, id)); }

// ---------------------------------------------------------------- phases

/** Say which phase the plan is in; '' means every phase at once. */
export function setCurrentPhase(id) {
  return attempt('Current stage', (p) => { p.currentPhaseId = id || null; });
}

// ---------------------------------------------------------------- time blocks

// Time blocks are hours in a week, not properties of a project, so these go to
// the shared set and are written back into every plan (state/sync.js).
/**
 * Pin a block where it was dragged. `index` moves a pin that is already there;
 * without it a computed block becomes a new pin. Either way it is one undoable
 * step, and the rest of the week re-lays around it on the next draw.
 */
export function pinBlock(taskId, pin, index = null) {
  return attempt(index === null ? 'Pin a block' : 'Move a pinned block', (p) => { setPin(p, taskId, pin, index); });
}
/**
 * Start a task now: a block from this minute, as long as asked, fixed there.
 * It comes out of the task's hours, so the time it was planned for later is
 * freed; anything laid where it now sits moves, because a fixed block is
 * booked first. A block that was itself fixed moves rather than doubling.
 * When the task has less left than asked for, it is given the time — someone
 * sitting down to it for an hour means it takes at least that.
 */
export function startTaskNow(taskId, minutes, { pinIndex = null } = {}) {
  const d = new Date();
  const two = (n) => String(n).padStart(2, '0');
  const day = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  const start = d.getHours() * 60 + d.getMinutes();
  const length = Math.max(5, Math.min(Math.round(minutes), 24 * 60 - start));
  const ok = attempt('Start now', (p) => {
    const t = getTask(p, taskId);
    if (!t) throw new Error('No such task.');
    if (!t.calendar?.show) setTaskField(p, t.id, 'calendarShow', true);
    const info = store.schedule.tasks[t.id];
    if (info && info.percent < 100) {
      const left = agendaModule.hoursLeft(p, info, t);
      const want = length / 60;
      if (left + 1e-6 < want) {
        const expected = agendaModule.expectedHours(p, info, t);
        const hours = Math.max(expected - left + want, want / (1 - info.percent / 100));
        setTaskField(p, t.id, 'work', String(Math.ceil(hours * 100) / 100));
      }
    }
    // One running block a task: starting again moves the one already running.
    const running = pinsOf(t).findIndex((x) => x.live);
    setPin(p, t.id, { day, start, minutes: length, live: true }, pinIndex ?? (running >= 0 ? running : null));
  });
  if (ok && length < minutes) hint(`Only ${length} minutes are left in today; the block stops at midnight.`);
  return ok;
}

/** An event made on the calendar: busy time the work is laid around. */
export function saveOwnEvent(ev) { return attempt(ev.id ? 'Edit the event' : 'New event', (p) => saveEvent(p, ev)); }
export function deleteOwnEvent(id) { return attempt('Delete the event', (p) => removeEvent(p, id)); }

// ---------------------------------------------------------------- the project and its stages

export const editProject = (field, value) => attempt(`Project ${field}`, (p) => setProjectField(p, field, value));
export const commentProject = (text) => attempt('Comment', (p) => commentOnProject(p, text));
export const extendStageTo = (id, iso) => attempt('Extend the stage', (p) => extendStage(p, id, iso));
export const fixStageTasks = (id, taskIds) => attempt('Fix tasks past the stage', (p) => { for (const t of taskIds) fixTaskToStage(p, t, id); });
export const completeStageNow = (id) => attempt('Complete the stage', (p) => completeStage(p, id));
export const cancelStageNow = (id) => attempt('Cancel the stage', (p) => cancelStage(p, id));
export const reopenStageNow = (id) => attempt('Reopen the stage', (p) => reopenStage(p, id));
export const goToStage = (id) => attempt('Change stage', (p) => setCurrentStage(p, id));
export const createStage = (opts) => attempt('Create a stage', (p) => { insertStage(p, opts); });
export function quickTaskInStage(stageId, name) {
  let made = null;
  const ok = attempt('New task', (p) => {
    // At the end of the stage's tasks in the outline, or the end of the plan.
    const idxs = p.tasks.map((t, i) => (phaseOf(p, t.id) === stageId ? i : -1)).filter((i) => i >= 0);
    const at = idxs.length ? idxs[idxs.length - 1] + 1 : p.tasks.length;
    const t = insertTask(p, at, { name, duration: 1, level: idxs.length ? p.tasks[idxs[idxs.length - 1]].level : 1 });
    if (stageId) t.phaseId = stageId;
    setTaskField(p, t.id, 'work', '0.5');
    const who = p.resources.find((r) => r.type === 'work');
    if (who) assign(p, t.id, who.id, 1);
    const ph = getPhase(p, stageId);
    if (ph?.deadline) setTaskField(p, t.id, 'deadline', ph.deadline);
    t.activity = (t.activity || []).slice(0, 1);
    made = t;
  });
  return ok ? made : null;
}

/** A comment in a task's activity. */
export function commentOnTask(taskId, text) { return attempt('Comment', (p) => addComment(p, taskId, text)); }

/**
 * Add time to a task: that much more is left. Its duration grows by it, and a
 * progress figure is brought in line — 50% of an hour is not 50% of an hour
 * and a half, and left as it was it would hide half the time just added.
 */
export function addTimeToTask(taskId, minutes, currentHours) {
  return attempt('Add time to task', (p) => {
    const t = getTask(p, taskId);
    if (!t) throw new Error('That task is gone.');
    const work = Math.round((currentHours + minutes / 60) * 100) / 100;
    setTaskField(p, taskId, 'work', String(work));
    const pct = +t.percent || 0;
    if (pct > 0 && pct < 100) {
      const done = (currentHours * pct) / 100;
      setTaskField(p, taskId, 'percent', Math.min(99, Math.floor((done / work) * 100)));
    }
  });
}

/**
 * Make a task a routine, change how often, or stop it repeating. Its due
 * occurrences are made at once; stopping it takes away the ones still ahead
 * that nobody has touched (started, logged or ticked), and keeps the rest.
 */
export function setRepeat(taskId, repeat) {
  const today = localToday();
  return attempt(repeat && repeat.freq !== 'none' ? 'Repeat task' : 'Stop repeating', (p) => {
    // The ones still ahead that nobody has touched (started, logged, ticked, or moved from the routine's own time).
    const r0 = getTask(p, taskId)?.repeat;
    const own = (x, pin) => r0?.at && pin.day === x.occurrence && `${String(Math.floor(pin.start / 60)).padStart(2, '0')}:${String(pin.start % 60).padStart(2, '0')}` === r0.at;
    const untouched = p.tasks.filter((x) => x.repeatOf === taskId && x.occurrence >= today && !(+x.percent)
      && !(p.timesheets || []).some((s) => s.taskId === x.id) && pinsOf(x).every((pin) => !pin.live && own(x, pin))).map((x) => x.id);
    if (untouched.length) removeTasks(p, untouched);
    setTaskField(p, taskId, 'repeat', repeat);
    if (!repeat || repeat.freq === 'none') return;
    // Changed: remade from what is left, the new way — how often, which days, what time.
    const t = getTask(p, taskId);
    const kept = p.tasks.filter((x) => x.repeatOf === taskId).map((x) => x.occurrence).sort();
    t.repeat = { ...t.repeat };
    if (kept.length) t.repeat.made = kept.at(-1); else delete t.repeat.made;
    spawnRoutines(p, today);
  });
}

/**
 * Move tasks from the open plan to another — entered in the wrong project.
 * They are put there first (with their subtasks, logged time and people) and
 * only then taken out of here, so a failure leaves them where they were.
 * Returns how many tasks moved.
 */
export async function moveTasksToPlan(ids, targetId) {
  const source = store.project;
  if (!targetId || targetId === source.id) return 0;
  const moved = takeTasks(source, ids);
  if (!moved.tasks.length) return 0;
  const { patchPlan } = await import('./sync.js');
  const ok = await patchPlan(targetId, (q) => { putTasks(q, moved); }, 'Move tasks in');
  if (!ok) { set({ hint: 'That project could not be opened; nothing was moved.' }); return 0; }
  attempt('Move to another project', (p) => removeTasks(p, moved.ids));
  return moved.tasks.length;
}

// ---------------------------------------------------------------- processes

/** A summary as one of the project's stages (a standard stage), or not (null). */
export function makeSummaryStage(summaryId, stage) {
  return attempt(stage ? `Stage: ${stage.name}` : 'Not a stage', (p) => { setSummaryStage(p, summaryId, stage); });
}

/** A summary and its subtasks, kept as a process module for other projects. */
export async function saveAsModule(summaryId, name = null) {
  const { getStageSet, saveModule } = await import('./sync.js');
  let m;
  try { m = moduleFromSummary(store.project, summaryId, await getStageSet()); } catch (err) { set({ hint: err.message }); return null; }
  if (name && String(name).trim()) m.name = String(name).trim();
  const saved = await saveModule(m);
  // This project covers the process it was made from.
  if (saved) attempt('Covers a process', (p) => setProjectField(p, 'processes', [...(p.processes || []), saved.id]));
  return saved;
}

/** The processes the open project covers. */
export function setProcesses(ids) { return attempt('Processes', (p) => setProjectField(p, 'processes', ids)); }

/** Add picked module tasks into a stage of the open project. Returns how many. */
export function addFromModules(picks, phaseId) {
  let made = [];
  attempt('Quick add', (p) => { made = addModuleTasks(p, picks, { phaseId }); });
  return made.length;
}

/** One task typed into quick add, into a stage (under its summary when it has one). */
export function quickAddTask(name, minutes, phaseId) {
  const clean = String(name || '').trim();
  if (!clean) return null;
  let made = null;
  attempt('Quick add', (p) => {
    [made] = addModuleTasks(p, [{ module: { id: '_', name: '' }, task: { key: '_', name: clean, work: minutes ? minutes / 60 : null, after: [], level: 1 } }], { phaseId });
    delete made.fromModule;
  });
  return made;
}

/** Picked stages of a template, with their picked tasks, into the open project (model/templates.js). */
export function addStages(template, picks, stageSet) {
  let result = null;
  const ok = attempt('Add stages from a template', (p) => { result = addStagesFrom(p, template, picks, stageSet); });
  return ok ? result : null;
}

/** Stop a started task: log what was worked, and say what it still needs. */
export function stopTask(taskId, { worked, more }) {
  const d = new Date();
  return attempt(more > 0 ? 'Stop the task' : 'Stop and complete', (p) => {
    // Stopped today: the time worked ends now. A run left going from another day keeps its start.
    const live = pinsOf(getTask(p, taskId) || {}).find((x) => x.live);
    const end = live?.day === localToday() ? d.getHours() * 60 + d.getMinutes() : null;
    stopWork(p, taskId, { worked, more, end });
    autoAdvance(p);
  });
}

/**
 * A calendar event made into project work: a task of the event's length,
 * fixed at its hour, in the open plan. The meeting stays in its calendar; the
 * task is what makes its time count toward the project and toward the day.
 */
export function newTaskFromEvent({ name, day, start, minutes, notes = '' }) {
  let made = null;
  const ok = attempt('Add an event to the project', (p) => {
    const t = insertTask(p, p.tasks.length, { name, duration: 1, level: 1 });
    const who = p.resources.find((r) => r.type === 'work');
    if (who) assign(p, t.id, who.id, 1);
    setTaskField(p, t.id, 'work', String(Math.round((minutes / 60) * 100) / 100));
    setTaskField(p, t.id, 'start', day);
    setTaskField(p, t.id, 'calendarShow', true);
    if (notes) setTaskField(p, t.id, 'notes', notes);
    setPin(p, t.id, { day, start, minutes });
    // Set up as it was made: its history starts at "created", not with each setting.
    t.activity = (t.activity || []).slice(0, 1);
    made = t;
  });
  return ok ? made : null;
}

/**
 * A task from the new-task panel, in the open plan: everything the panel
 * asked, set in one step so Undo takes it all back. `fixed` holds it at an
 * hour; without it the calendar places it (auto-scheduled).
 */
export function createTask(spec) {
  let made = null;
  const ok = attempt('New task', (p) => {
    // Named someone, or said nobody (''): exactly that. Said nothing: the default assignee.
    const named = spec.resourceId !== undefined;
    const t = named ? insertTaskRaw(p, p.tasks.length, { name: spec.name, duration: 1, level: 1 })
      : insertTask(p, p.tasks.length, { name: spec.name, duration: 1, level: 1 });
    if (spec.resourceId && getResource(p, spec.resourceId)) assign(p, t.id, spec.resourceId, 1);
    setTaskField(p, t.id, 'work', String(Math.round((spec.minutes / 60) * 100) / 100));
    if (spec.startDay) setTaskField(p, t.id, 'start', spec.startDay);
    if (spec.deadline) setTaskField(p, t.id, 'deadline', spec.deadline);
    if (spec.urgency) setTaskField(p, t.id, 'urgency', spec.urgency);
    if (spec.notes) setTaskField(p, t.id, 'notes', spec.notes);
    setTaskField(p, t.id, 'calendarShow', true);
    if (spec.blockHours) setTaskField(p, t.id, 'blockHours', spec.blockHours);
    if (spec.timeBlockId) setTaskField(p, t.id, 'timeBlock', spec.timeBlockId);
    if (spec.stageId) setStage(p, t.id, spec.stageId);
    if (spec.phaseId && getPhase(p, spec.phaseId)) t.phaseId = spec.phaseId;
    if (spec.hardDeadline) setTaskField(p, t.id, 'hardDeadline', true);
    if (spec.labels?.length) setTaskField(p, t.id, 'labels', spec.labels);
    if (spec.whole) setTaskField(p, t.id, 'wholeBlock', true);
    for (const [fieldId, value] of Object.entries(spec.fields || {})) setFieldValue(p, t.id, fieldId, value);
    if (spec.fixed) setPin(p, t.id, spec.fixed);
    // A routine: the task is the pattern, and its occurrences are made now.
    if (spec.repeat) { setTaskField(p, t.id, 'repeat', spec.repeat); spawnRoutines(p, localToday()); }
    // Set up as it was made: its history starts at "created", not with each setting.
    t.activity = (t.activity || []).slice(0, 1);
    made = t;
  });
  return ok ? made : null;
}

/**
 * A block's circle ticked: the task is done. Only time someone clocked —
 * Start task now, then Stop or Done — is kept on the calendar as a record; a
 * task simply ticked off leaves none. A running task's Done is its Stop:
 * the clock stops now, the time from its start is logged, and its duration
 * becomes the time spent.
 */
export function completeFromBlock(taskId) {
  const d = new Date();
  const nowMin = d.getHours() * 60 + d.getMinutes();
  const todayIso = localToday();
  return attempt('Complete task', (p) => {
    const t = getTask(p, taskId);
    if (!t) throw new Error('That task is gone.');
    const live = pinsOf(t).find((x) => x.live);
    if (live) {
      const ran = live.day === todayIso ? Math.max(1, nowMin - live.start) : live.minutes;
      stopWork(p, taskId, { worked: ran, more: 0 });
      autoAdvance(p);
      return;
    }
    setTaskField(p, taskId, 'percent', 100);
  });
}

/**
 * A block that went by, resolved as worked: its hours are logged where the
 * block was — so it stays on the calendar as a record — and the task is
 * complete, or (`complete` false) keeps what is left and is laid on from now.
 */
export function logBlockWorked(taskId, { date, start, minutes, complete }) {
  return attempt(complete ? 'Done then' : 'Log the time', (p) => {
    const t = getTask(p, taskId);
    if (!t) throw new Error('That task is gone.');
    const m = Math.max(1, Math.round(minutes));
    addTimesheet(p, { taskId, resourceId: t.assignments[0]?.resourceId || null, date, start, hours: m / 60, note: 'Worked' });
    if (complete) {
      setTaskField(p, taskId, 'percent', 100);
      const end = start + m;
      t.doneAt = `${date}T${String(Math.floor(end / 60) % 24).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
    }
    autoAdvance(p);
  });
}

/**
 * A task that already happened: made on time that has gone, it is work done
 * then — logged at that hour, drawn there ticked, and complete as of its end.
 */
export function newTaskDoneAt({ name, day, start, minutes, notes = '' }) {
  let made = null;
  const ok = attempt('Log a task that happened', (p) => {
    const t = insertTask(p, p.tasks.length, { name, duration: 1, level: 1 });
    const who = p.resources.find((r) => r.type === 'work');
    if (who) assign(p, t.id, who.id, 1);
    setTaskField(p, t.id, 'work', String(Math.round((minutes / 60) * 100) / 100));
    setTaskField(p, t.id, 'start', day);
    setTaskField(p, t.id, 'calendarShow', true);
    if (notes) setTaskField(p, t.id, 'notes', notes);
    addTimesheet(p, { taskId: t.id, resourceId: who?.id || null, date: day, start, hours: minutes / 60, note: 'Worked' });
    setTaskField(p, t.id, 'percent', 100);
    const end = start + minutes;
    t.doneAt = `${day}T${String(Math.floor(end / 60) % 24).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`;
    // Set up as it was made: its history starts at "created", not with each setting.
    t.activity = (t.activity || []).slice(0, 1);
    made = t;
  });
  return ok ? made : null;
}

/** A copy of a task, just below it: same hours, links and people, no progress and no pins. */
export function duplicateTask(taskId) {
  let copy = null;
  attempt('Duplicate the task', (p) => {
    const i = taskIndex(p, taskId);
    if (i < 0) throw new Error('No such task.');
    const t = p.tasks[i];
    const props = structuredClone(t);
    delete props.id;                      // a copy gets an id of its own
    const made = insertTask(p, i + 1, { ...props, level: t.level, name: `${t.name} (copy)` });
    made.percent = 0;
    made.calendar = { ...(t.calendar || {}), pins: [] };
    made.archived = false;
    copy = made;
  });
  if (copy) selectTask(copy.id);
  return copy;
}

/**
 * A new task at the end of a phase — after the last task already in it, at the
 * same outline level — so "+ Task" under a week in the list lands in that week.
 */
export function newTaskInPhase(phaseId) {
  let made = null;
  attempt('New task', (p) => {
    let at = p.tasks.length;
    let level = 1;
    if (phaseId) {
      const inIt = p.tasks.map((t, i) => ({ t, i })).filter(({ t }) => phaseOf(p, t.id) === phaseId);
      if (inIt.length) { const last = inIt[inIt.length - 1]; at = last.i + 1; level = last.t.level; }
    }
    made = insertTask(p, at, { name: 'New task', level });
    made.phaseId = phaseId || null;
  });
  if (made) selectTask(made.id);
  return made;
}

export function unpinBlock(taskId, index) { return attempt('Unpin a block', (p) => removePin(p, taskId, index)); }
export function unpinAll(taskId) { return attempt('Unpin every block', (p) => clearPins(p, taskId)); }

export function editPhase(id, name) { return attempt('Rename the stage', (p) => setPhaseField(p, id, 'name', name)); }
export function setPhaseDeadline(id, iso) { return attempt('Stage deadline', (p) => setPhaseField(p, id, 'deadline', iso || null)); }
export function deletePhase(id) { return attempt('Delete the stage', (p) => removePhase(p, id)); }
export function movePhaseBy(id, dir) { return attempt('Reorder the stages', (p) => { if (!movePhase(p, id, dir)) throw new Error('It is already at the end.'); }); }
/** Put a task in a phase. Everything under it inherits, unless it says otherwise. */
/** Replace the plan's custom fields; values for a field taken out go with it. */
export function setCustomFields(list) {
  return attempt('Custom fields', (p) => {
    const next = list.map(cleanField).filter(Boolean);
    const ids = new Set(next.map((f) => f.id));
    for (const f of fieldsOf(p)) if (!ids.has(f.id)) removeField(p, f.id);
    p.fields = next;
    // A value for an option that is no longer offered means nothing now.
    for (const t of p.tasks) for (const f of next) if (t.fields && f.id in t.fields) setFieldValue(p, t.id, f.id, t.fields[f.id]);
  });
}
export function setTaskFieldValue(taskId, fieldId, value) {
  return attempt(`Edit ${getField(store.project, fieldId)?.name || 'field'}`, (p) => setFieldValue(p, taskId, fieldId, value));
}

export function setTaskPhase(taskId, phaseId) {
  return attempt('Stage', (p) => {
    const t = getTask(p, taskId);
    if (!t) throw new Error('No such task.');
    if (phaseId && !getPhase(p, phaseId)) throw new Error('No such stage.');
    t.phaseId = phaseId || null;
  });
}

export async function deleteTimeBlock(id) {
  const { removeTimeBlockEverywhere } = await import('./sync.js');
  const ok = await removeTimeBlockEverywhere(id);
  if (!ok) hint('There has to be one time block left.');
  set({});
  return ok;
}

export function setTaskTimeBlock(taskId, blockId) { return editTask(taskId, 'timeBlock', blockId); }

// ---------------------------------------------------------------- calendar

/** Put every unfinished leaf task on the calendar, for a plan starting out. */
export function showAllInCalendar() {
  return attempt('Show in calendar', (p) => {
    p.tasks.forEach((t, i) => {
      if (isSummaryAt(p, i) || t.milestone || (t.percent ?? 0) === 100) return;
      t.calendar = { ...t.calendar, show: true };
    });
  });
}

/** Cut a task into parts. Asks how many, then names them after it. */
export async function breakUpDialog(taskId) {
  const t = getTask(store.project, taskId);
  if (!t) return;
  const { formDialog, showText } = await import('../ui/dialog.js');
  const answer = await formDialog('Break into subtasks', [
    { key: 'parts', label: 'How many parts', type: 'text', value: '3', hint: `“${t.name}” is ${t.duration} days; the parts divide that between them and run one after another.` },
    { key: 'names', label: 'Names (one per line, optional)', type: 'textarea', rows: 4, value: '' },
  ], 'Break up');
  if (!answer) return;
  const parts = parseInt(answer.parts, 10);
  if (!Number.isFinite(parts) || parts < 2) { hint('Two parts or more.'); return; }
  const names = String(answer.names || '').split('\n').map((x) => x.trim()).filter(Boolean);
  const made = tryCommit('Break into subtasks', (p) => breakIntoSubtasks(p, taskId, parts, names));
  if (made) { set({ selection: [made[0].id] }); revealTask(made[0].id); }
  else showText('That task could not be broken up', store.ui.hint || 'Unknown reason.');
}

// ---------------------------------------------------------------- timesheets

export function logTime({ taskId, resourceId, date, hours, note }) {
  return attempt('Log time', (p) => addTimesheet(p, { taskId, resourceId, date, hours, note }));
}
export function editTimeLine(id, field, value) { return attempt('Edit timesheet', (p) => setTimesheetField(p, id, field, value)); }
export function deleteTimeLine(id) { return attempt('Delete timesheet line', (p) => removeTimesheet(p, id)); }

// ---------------------------------------------------------------- stages

export function setTaskStage(taskId, stageId) { return attempt('Move task', (p) => { setStage(p, taskId, stageId); autoAdvance(p); }); }
export function newStageColumn(name) { return commit('New status', (p) => addStage(p, name)); }
export function renameStageColumn(id, name) { return attempt('Rename status', (p) => renameStage(p, id, name)); }
export function deleteStageColumn(id) { return attempt('Delete status', (p) => removeStage(p, id)); }
export function moveStageColumn(id, dir) { return attempt('Move status', (p) => { if (!moveStage(p, id, dir)) throw new Error('There is no column that way.'); }); }
export function setStageIsDone(id, done) { return attempt('Status means finished', (p) => setStageDone(p, id, done)); }

// ---------------------------------------------------------------- project

export function setProjectInfo(patch) {
  tryCommit('Project information', (p) => {
    if (patch.name !== undefined) p.name = String(patch.name).trim() || 'Untitled project';
    if (patch.start !== undefined) p.start = patch.start;
    if (patch.statusDate !== undefined) p.statusDate = patch.statusDate || null;
    if (patch.currency !== undefined) p.currency = patch.currency || '$';
    if (patch.colour !== undefined) p.colour = patch.colour === null ? null : ((Math.round(+patch.colour) % 360) + 360) % 360;
    // The plan's Google calendar (state/gcal.js): { account, calendarId, calendarName }, or null to match by name again.
    if (patch.gcal !== undefined) {
      const g = patch.gcal;
      if (g && typeof g === 'object' && typeof g.calendarId === 'string' && g.calendarId) p.gcal = { account: String(g.account || ''), calendarId: g.calendarId, calendarName: String(g.calendarName || '') };
      else delete p.gcal;
    }
  });
}
export function setAgenda(patch) {
  return attempt('Working hours', (p) => {
    const next = { blockHours: 1, ...(p.agenda || {}), ...patch };
    // BLOCK_CHOICES, GAP_CHOICES, LOAD_CHOICES, CAP_CHOICES, DEFAULT_AGENDA all imported from calendar.js
    if (!BLOCK_CHOICES.includes(+next.blockHours)) throw new Error(`A block is one of ${BLOCK_CHOICES.join(', ')} hours.`);
    const gap = +(next.gapMinutes ?? 0);
    if (!GAP_CHOICES.includes(gap)) throw new Error(`A gap is one of ${GAP_CHOICES.join(', ')} minutes.`);
    const load = +(next.assumedLoad ?? DEFAULT_AGENDA.assumedLoad);
    if (!LOAD_CHOICES.includes(load)) throw new Error(`An assumed load is one of ${LOAD_CHOICES.join(', ')} per cent.`);
    const cap = +(next.dailyCap ?? DEFAULT_AGENDA.dailyCap);
    if (!CAP_CHOICES.includes(cap)) throw new Error(`A day's limit is one of ${CAP_CHOICES.join(', ')} hours.`);
    // The daily focus: how many tasks a day holds, in which buckets (model/focus.js).
    const focusRaw = next.focus ?? null;
    if (focusRaw !== null && Object.values(focusRaw).some((n) => !FOCUS_CHOICES.includes(+n))) throw new Error(`A day holds 0 to ${FOCUS_CHOICES.at(-1)} tasks of each kind.`);
    const focus = focusRaw === null ? null : cleanFocus(focusRaw);
    const capSet = 'dailyCap' in patch || p.agenda?.capSet === true;
    const scheduleChosen = patch.scheduleChosen === true || p.agenda?.scheduleChosen === true;
    p.agenda = { blockHours: +next.blockHours, timeBlockId: next.timeBlockId || null, gapMinutes: gap, assumedLoad: load, dailyCap: cap, ...(focus ? { focus } : {}), ...(capSet ? { capSet: true } : {}), ...(scheduleChosen ? { scheduleChosen: true } : {}) };
  });
}

export function setCalendar(cal) {
  tryCommit('Working time', (p) => { p.calendar = { ...p.calendar, ...cal }; });
}
export { emit };

// ---------------------------------------------------------------- docs and sheets

export function createDoc(kind = 'doc') {
  let made = null;
  attempt(kind === 'sheet' ? 'New sheet' : 'New doc', (p) => { made = docsModel.addDoc(p, kind); });
  return made;
}
export const editDoc = (id, patch) => attempt('Edit doc', (p) => docsModel.updateDoc(p, id, patch));
export const deleteDoc = (id) => attempt('Delete doc', (p) => docsModel.removeDoc(p, id));
export const sheetAddColumn = (id) => attempt('Add column', (p) => docsModel.addColumn(p, id, `Column ${docsModel.getDoc(p, id).columns.length + 1}`));
export const sheetRenameColumn = (id, colId, name) => attempt('Rename column', (p) => docsModel.renameColumn(p, id, colId, name));
export const sheetRemoveColumn = (id, colId) => attempt('Remove column', (p) => docsModel.removeColumn(p, id, colId));
export const sheetAddRow = (id) => attempt('Add row', (p) => docsModel.addRow(p, id));
export const sheetRemoveRow = (id, rowId) => attempt('Remove row', (p) => docsModel.removeRow(p, id, rowId));
export const sheetSetCell = (id, rowId, colId, value) => attempt('Edit cell', (p) => docsModel.setCell(p, id, rowId, colId, value));
