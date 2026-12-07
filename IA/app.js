"use strict";
/* IB Workload Manager - application logic (vanilla JavaScript)
   Sections: 1 Storage, 2 Helpers, 3 Priority, 4 Status & sorting, 5 Study planner,
             6 Rendering, 7 Event handling, 8 Start-up */

/* ============ 1. LOCAL STORAGE ============ */
const STORAGE_KEYS = { tasks: "iwm.tasks", settings: "iwm.settings", availability: "iwm.availability" };
const SUBJECTS = ["Computer Science", "Geography", "English Language and Literature", "Mathematics AI", "Russian", "Theatre"];
const TASK_TYPES = ["Homework", "Assignment", "Test", "Assessment"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Monday first in the availability editor
const PLAN_DAYS = 7;

const DEFAULT_SETTINGS = { studentName: "....", sessionLength: 45, warningDays: 3, warningsOn: true };
const DEFAULT_AVAILABILITY = [1, 2, 3, 4, 5].map(day => ({ day, start: "16:30", end: "20:00", breakStart: "18:00", breakEnd: "18:30" }))
  .concat([
    { day: 6, start: "10:00", end: "16:00", breakStart: "12:30", breakEnd: "13:30" },
    { day: 0, start: "11:00", end: "17:00", breakStart: "13:00", breakEnd: "14:00" }
  ]);

/* Read a value from Local Storage. Returns the fallback if nothing is saved or the data is damaged. */
function readStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch (error) {
    console.warn("Could not read " + key, error);
    return fallback;
  }
}

/* Save a value to Local Storage as JSON text. */
function writeStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    console.warn("Could not save " + key, error);
  }
}

const state = {
  tasks: readStorage(STORAGE_KEYS.tasks, null),
  settings: Object.assign({}, DEFAULT_SETTINGS, readStorage(STORAGE_KEYS.settings, {})),
  availability: readStorage(STORAGE_KEYS.availability, null)
};
// First visit only: load sample data. After "Clear task data" the saved empty list is respected.
if (state.tasks === null) { state.tasks = createSampleTasks(); saveTasks(); }
if (state.availability === null) { state.availability = JSON.parse(JSON.stringify(DEFAULT_AVAILABILITY)); saveAvailability(); }

function saveTasks() { writeStorage(STORAGE_KEYS.tasks, state.tasks); }
function saveSettings() { writeStorage(STORAGE_KEYS.settings, state.settings); }
function saveAvailability() { writeStorage(STORAGE_KEYS.availability, state.availability); }

/* ============ 2. HELPERS ============ */
const $ = selector => document.querySelector(selector);
function pad(number) { return String(number).padStart(2, "0"); }

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}
function toDateTimeLocal(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
function dateTimeFromNow(dayOffset, time) {
  const date = new Date();
  date.setDate(date.getDate() + dayOffset);
  const [hours, minutes] = time.split(":");
  date.setHours(Number(hours), Number(minutes), 0, 0);
  return toDateTimeLocal(date);
}
function parseDeadline(task) { return new Date(task.deadline); }
function timeToMinutes(time) { const [h, m] = time.split(":").map(Number); return h * 60 + m; }
function minutesToTime(total) { return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`; }
function formatDuration(minutes) {
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}
function formatDeadline(task) {
  const date = parseDeadline(task);
  return date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) + ", " + pad(date.getHours()) + ":" + pad(date.getMinutes());
}
function startOfDay(date) { return new Date(date.getFullYear(), date.getMonth(), date.getDate()); }
function calendarDaysUntil(task) { return Math.round((startOfDay(parseDeadline(task)) - startOfDay(new Date())) / 86400000); }
function describeTimeLeft(task) {
  const days = calendarDaysUntil(task);
  if (getTaskStatus(task) === "Overdue") return days === 0 ? "Overdue today" : `Overdue by ${Math.abs(days)} day${Math.abs(days) === 1 ? "" : "s"}`;
  if (days === 0) return "Due today";
  return days === 1 ? "Due tomorrow" : `${days} days left`;
}
function newTaskId() { return "t" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

/* ============ 3. PRIORITY CALCULATION ============
   Priority Score = (Deadline Urgency x 0.40) + (Importance x 0.35) + (Workload x 0.25)
   Every factor is scored from 1 to 5. This is kept separate from the study planner. */
const PRIORITY_WEIGHTS = { urgency: 0.40, importance: 0.35, workload: 0.25 };

/* Deadline urgency: the closer the deadline, the higher the score. Overdue tasks score 5. */
function getUrgencyScore(task) {
  const hoursLeft = (parseDeadline(task) - new Date()) / 3600000;
  if (hoursLeft <= 24) return 5;   // due within a day (or overdue)
  if (hoursLeft <= 72) return 4;   // within 3 days
  if (hoursLeft <= 168) return 3;  // within a week
  if (hoursLeft <= 336) return 2;  // within two weeks
  return 1;
}
/* Estimated workload: longer tasks need earlier attention, so they score higher. */
function getWorkloadScore(minutes) {
  if (minutes >= 240) return 5;
  if (minutes >= 150) return 4;
  if (minutes >= 90) return 3;
  if (minutes >= 45) return 2;
  return 1;
}
/* Returns the three factor scores, the weighted total (out of 5) and a High / Medium / Low label. */
function calculatePriority(task) {
  const urgency = getUrgencyScore(task);
  const importance = Number(task.importance);
  const workload = getWorkloadScore(task.durationMinutes);
  const score = urgency * PRIORITY_WEIGHTS.urgency + importance * PRIORITY_WEIGHTS.importance + workload * PRIORITY_WEIGHTS.workload;
  const rounded = Math.round(score * 100) / 100;
  const label = rounded >= 3.8 ? "High" : rounded >= 2.8 ? "Medium" : "Low";
  return { urgency, importance, workload, score: rounded, label };
}

/* ============ 4. STATUS AND SORTING ============ */
/* Status is worked out each time from the data, so it updates automatically when a deadline passes. */
function getTaskStatus(task) {
  if (task.completed) return "Completed";
  return parseDeadline(task) < new Date() ? "Overdue" : "Pending";
}
/* Highest score first; if scores are equal, the earlier deadline comes first. */
function compareByPriority(a, b) {
  const difference = calculatePriority(b).score - calculatePriority(a).score;
  return difference !== 0 ? difference : parseDeadline(a) - parseDeadline(b);
}
function compareByDeadline(a, b) { return parseDeadline(a) - parseDeadline(b); }
function getUnfinishedTasks() { return state.tasks.filter(task => !task.completed); }
function getTasksDueSoon() {
  const limit = state.settings.warningDays * 24 * 3600000;
  return getUnfinishedTasks().filter(task => parseDeadline(task) - new Date() <= limit).sort(compareByDeadline);
}

/* ============ 5. STUDY PLANNER ============
   Greedy scheduler: walks through free time in date order and, for each gap, gives the time to the
   highest-priority task that still needs work and whose deadline has not passed. Long tasks are
   automatically split into sessions of the preferred length. */

/* Free intervals (in minutes from midnight) for one date: availability minus breaks, merged so none overlap. */
function getFreeIntervals(date, now) {
  const intervals = [];
  state.availability.filter(period => period.day === date.getDay() && timeToMinutes(period.end) > timeToMinutes(period.start)).forEach(period => {
    const start = timeToMinutes(period.start), end = timeToMinutes(period.end);
    const hasBreak = period.breakStart && period.breakEnd && timeToMinutes(period.breakEnd) > timeToMinutes(period.breakStart);
    if (hasBreak) {
      intervals.push([start, Math.min(end, timeToMinutes(period.breakStart))]);
      intervals.push([Math.max(start, timeToMinutes(period.breakEnd)), end]);
    } else intervals.push([start, end]);
  });
  const isToday = startOfDay(date).getTime() === startOfDay(now).getTime();
  const earliest = isToday ? Math.ceil((now.getHours() * 60 + now.getMinutes()) / 15) * 15 : 0; // nothing in the past
  const sorted = intervals.map(([s, e]) => [Math.max(s, earliest), e]).filter(([s, e]) => e > s).sort((a, b) => a[0] - b[0]);
  const merged = [];
  sorted.forEach(interval => {
    const last = merged[merged.length - 1];
    if (last && interval[0] <= last[1]) last[1] = Math.max(last[1], interval[1]);
    else merged.push(interval.slice());
  });
  return merged;
}

function generateStudyPlan() {
  const now = new Date();
  const sessionLength = Number(state.settings.sessionLength);
  const queue = getUnfinishedTasks().map(task => ({ task, remaining: task.durationMinutes, deadline: parseDeadline(task), score: calculatePriority(task).score }));
  const days = [];
  for (let i = 0; i < PLAN_DAYS; i++) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    const intervals = getFreeIntervals(date, now);
    const freeMinutes = intervals.reduce((sum, [s, e]) => sum + (e - s), 0);
    const sessions = [];
    intervals.forEach(([intervalStart, intervalEnd]) => {
      let cursor = intervalStart;
      while (intervalEnd - cursor >= 15) {
        const slotStart = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, cursor);
        // Candidate tasks: still need time and have at least 15 minutes left before their deadline.
        const candidates = queue.filter(item => item.remaining > 0 && item.deadline - slotStart >= 15 * 60000);
        if (candidates.length === 0) break;
        // Tasks due within 72 hours of this slot go first (earliest deadline first) so they are not starved;
        // everything else is ordered by priority score, then earlier deadline.
        const isNear = item => item.deadline - slotStart <= 72 * 3600000;
        candidates.sort((a, b) => {
          if (isNear(a) !== isNear(b)) return isNear(a) ? -1 : 1;
          if (isNear(a)) return a.deadline - b.deadline || b.score - a.score;
          return b.score - a.score || a.deadline - b.deadline;
        });
        const chosen = candidates[0];
        const minutesBeforeDeadline = Math.floor((chosen.deadline - slotStart) / 60000);
        const length = Math.min(sessionLength, chosen.remaining, intervalEnd - cursor, minutesBeforeDeadline);
        sessions.push({ taskId: chosen.task.id, title: chosen.task.title, subject: chosen.task.subject, start: cursor, end: cursor + length });
        chosen.remaining -= length;
        cursor += length;
      }
    });
    days.push({ date, freeMinutes, sessions, plannedMinutes: sessions.reduce((sum, s) => sum + (s.end - s.start), 0) });
  }
  const horizonEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + PLAN_DAYS);
  const unscheduled = queue.filter(item => item.remaining > 0 && item.deadline < horizonEnd).map(item => ({
    task: item.task, missing: item.remaining,
    reason: item.deadline < now ? "its deadline has already passed" : "there is not enough free time before its deadline"
  }));
  return { days, unscheduled };
}

/* ============ 6. RENDERING ============ */
function priorityBadge(priority) { return `<span class="badge ${priority.label}">${priority.label}</span>`; }

function renderDashboard() {
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  $("#greeting").textContent = `${greeting}, ${state.settings.studentName || "there"}`;
  $("#today-date").textContent = new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

  const total = state.tasks.length;
  const completed = state.tasks.filter(t => t.completed).length;
  const overdue = state.tasks.filter(t => getTaskStatus(t) === "Overdue").length;
  const pending = state.tasks.filter(t => getTaskStatus(t) === "Pending").length;
  const percent = total === 0 ? 0 : Math.round((completed / total) * 100);
  const unfinishedMinutes = getUnfinishedTasks().reduce((sum, t) => sum + t.durationMinutes, 0);
  const soon = getTasksDueSoon().length;

  $("#workload-overview").textContent = total === 0
    ? "You have no tasks yet. Add one to start planning your week."
    : `You have ${formatDuration(unfinishedMinutes)} of work left across ${pending + overdue} unfinished task${pending + overdue === 1 ? "" : "s"}` +
      (soon > 0 ? `, and ${soon} ${soon === 1 ? "is" : "are"} due within ${state.settings.warningDays} days.` : ".");

  const stats = [["Total tasks", total, ""], ["Completed", completed, ""], ["Pending", pending, ""], ["Overdue", overdue, overdue > 0 ? "alert" : ""], ["Completion", percent + "%", ""]];
  $("#stat-strip").innerHTML = stats.map(([label, value, css]) => `<div class="stat"><div class="stat-value ${css}">${value}</div><div class="stat-label">${label}</div></div>`).join("");

  const priorityTasks = getUnfinishedTasks().sort(compareByPriority).slice(0, 5);
  $("#priority-list").innerHTML = priorityTasks.length === 0 ? `<p class="empty">No unfinished tasks. Add a task to see priorities here.</p>` :
    priorityTasks.map(task => {
      const priority = calculatePriority(task);
      return `<div class="list-row"><div><div class="row-title">${escapeHtml(task.title)}</div><div class="row-sub">${escapeHtml(task.subject)}, ${formatDuration(task.durationMinutes)}</div></div>
        <div class="row-right">${priorityBadge(priority)}<span>${describeTimeLeft(task)}</span></div></div>`;
    }).join("");

  const assessments = getUnfinishedTasks().filter(t => t.type === "Test" || t.type === "Assessment").sort(compareByDeadline).slice(0, 4);
  $("#assessment-list").innerHTML = assessments.length === 0 ? `<p class="empty">No upcoming tests or assessments.</p>` :
    assessments.map(task => `<div class="list-row"><div><div class="row-title">${escapeHtml(task.title)}</div><div class="row-sub">${escapeHtml(task.subject)}</div></div>
      <div class="row-right"><strong>${formatDeadline(task)}</strong><span>${describeTimeLeft(task)}</span></div></div>`).join("");

  const plan = generateStudyPlan();
  $("#week-overview").innerHTML = plan.days.map(day => {
    const width = day.freeMinutes === 0 ? 0 : Math.round((day.plannedMinutes / day.freeMinutes) * 100);
    return `<div class="week-row"><span>${day.date.toLocaleDateString("en-GB", { weekday: "short" })}</span><div class="week-bar"><span style="width:${width}%"></span></div><span>${formatDuration(day.plannedMinutes)}</span></div>`;
  }).join("");

  const warning = buildWarningHtml();
  $("#dashboard-warning").innerHTML = warning;
}

/* Deadline warning box shown on the Dashboard and the Deadlines page (if warnings are switched on). */
function buildWarningHtml() {
  if (!state.settings.warningsOn) return "";
  const due = getTasksDueSoon();
  if (due.length === 0) return "";
  const hasOverdue = due.some(t => getTaskStatus(t) === "Overdue");
  return `<div class="notice ${hasOverdue ? "danger" : ""}"><strong>${due.length} task${due.length === 1 ? "" : "s"} need${due.length === 1 ? "s" : ""} attention</strong>
    <ul>${due.slice(0, 4).map(t => `<li>${escapeHtml(t.title)}: ${describeTimeLeft(t).toLowerCase()}</li>`).join("")}</ul></div>`;
}

function renderTaskFilters() {
  const subjectSelect = $("#filter-subject");
  const current = subjectSelect.value || "all";
  subjectSelect.innerHTML = `<option value="all">All subjects</option>` + SUBJECTS.map(s => `<option>${escapeHtml(s)}</option>`).join("");
  subjectSelect.value = current;
}

function renderTasks() {
  const subject = $("#filter-subject").value, status = $("#filter-status").value, sortMode = $("#sort-tasks").value;
  let tasks = state.tasks.filter(t => (subject === "all" || t.subject === subject) && (status === "all" || getTaskStatus(t) === status));
  // Unfinished tasks come first; completed tasks always sit at the bottom.
  const comparer = sortMode === "deadline" ? compareByDeadline : compareByPriority;
  tasks.sort((a, b) => (a.completed - b.completed) || comparer(a, b));
  $("#task-list").innerHTML = tasks.length === 0 ? `<p class="empty">No tasks match these filters. Try a different subject or status, or add a new task.</p>` :
    tasks.map(task => {
      const priority = calculatePriority(task), taskStatus = getTaskStatus(task);
      const detail = `Deadline ${priority.urgency}/5, importance ${priority.importance}/5, workload ${priority.workload}/5`;
      return `<div class="task-row ${task.completed ? "is-done" : ""}" data-id="${task.id}">
        <input type="checkbox" class="task-check" aria-label="Mark ${escapeHtml(task.title)} as completed" ${task.completed ? "checked" : ""}>
        <div><div class="task-title row-title">${escapeHtml(task.title)}</div>
          <div class="task-meta"><span>${escapeHtml(task.subject)}</span><span>${escapeHtml(task.type)}</span></div>
          ${task.description ? `<div class="task-desc">${escapeHtml(task.description)}</div>` : ""}</div>
        <div class="task-meta"><div>${formatDeadline(task)}</div><div>${formatDuration(task.durationMinutes)}</div></div>
        <div><span class="status ${taskStatus}">${taskStatus}</span></div>
        <div class="task-score" title="${detail}">${task.completed ? "" : `<span class="score-num">${priority.score.toFixed(2)}</span>${priorityBadge(priority)}`}</div>
        <div class="task-actions"><button class="button small" data-action="edit">Edit</button><button class="button small danger" data-action="delete">Delete</button></div>
      </div>`;
    }).join("");
}

function renderDeadlines() {
  const tasks = getUnfinishedTasks().sort(compareByDeadline);
  $("#deadline-warning").innerHTML = buildWarningHtml();
  $("#deadline-list").innerHTML = tasks.length === 0 ? `<p class="empty">Nothing due. Completed tasks are hidden from this page.</p>` :
    tasks.map(task => {
      const hoursLeft = (parseDeadline(task) - new Date()) / 3600000;
      const urgency = hoursLeft <= 24 ? "urgent" : hoursLeft <= state.settings.warningDays * 24 ? "soon" : "";
      return `<div class="list-row deadline-row ${urgency}"><div><div class="row-title">${escapeHtml(task.title)}</div><div class="row-sub">${escapeHtml(task.subject)}, ${escapeHtml(task.type)}</div></div>
        <div class="row-right"><span class="days-left">${describeTimeLeft(task)}</span><span>${formatDeadline(task)}</span></div>
        <div>${priorityBadge(calculatePriority(task))}</div></div>`;
    }).join("");
  const badge = $("#deadline-badge"), count = state.settings.warningsOn ? getTasksDueSoon().length : 0;
  badge.hidden = count === 0; badge.textContent = count;
}

function renderAvailabilityEditor() {
  const rows = state.availability.map((period, index) => {
    const invalid = timeToMinutes(period.end) <= timeToMinutes(period.start);
    const dayOptions = DAY_ORDER.map(d => `<option value="${d}" ${d === period.day ? "selected" : ""}>${DAY_NAMES[d]}</option>`).join("");
    const field = (label, name) => `<label>${label}<input type="time" data-index="${index}" data-field="${name}" value="${period[name] || ""}"></label>`;
    return `<div class="availability-row ${invalid ? "invalid" : ""}"><label>Day<select data-index="${index}" data-field="day">${dayOptions}</select></label>
      ${field("Start", "start")}${field("End", "end")}${field("Break from", "breakStart")}${field("Break to", "breakEnd")}
      <button class="button small danger" data-remove="${index}">Remove</button></div>`;
  }).join("");
  $("#availability-editor").innerHTML = rows || `<p class="empty">No study periods yet. Add a period so the planner has time to use.</p>`;
}

function renderTimetable() {
  const plan = generateStudyPlan();
  $("#plan-warnings").innerHTML = plan.unscheduled.length === 0 ? "" :
    `<div class="notice danger"><strong>Could not fully schedule ${plan.unscheduled.length} task${plan.unscheduled.length === 1 ? "" : "s"}</strong><ul>` +
    plan.unscheduled.map(item => `<li>${escapeHtml(item.task.title)}: ${formatDuration(item.missing)} unplaced because ${item.reason}.</li>`).join("") + `</ul></div>`;
  $("#timetable").innerHTML = plan.days.map(day => `<div class="tt-day"><div class="tt-head"><strong>${day.date.toLocaleDateString("en-GB", { weekday: "long" })}</strong>
      <span>${day.date.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${formatDuration(day.plannedMinutes)} planned</span></div>` +
    (day.sessions.length === 0 ? `<p class="tt-empty">No sessions</p>` : day.sessions.map(s =>
      `<div class="session"><time>${minutesToTime(s.start)} to ${minutesToTime(s.end)}</time><span class="s-title">${escapeHtml(s.title)}</span><span class="s-sub">${escapeHtml(s.subject)}</span></div>`).join("")) + `</div>`).join("");
}

function renderSettings() {
  $("#setting-name").value = state.settings.studentName;
  $("#setting-session").value = String(state.settings.sessionLength);
  $("#setting-warning-days").value = String(state.settings.warningDays);
  $("#setting-warnings-on").checked = state.settings.warningsOn;
}

/* Re-draw every page that depends on task data. The availability editor is drawn separately so typing is not interrupted. */
function renderAll() { renderDashboard(); renderTasks(); renderDeadlines(); renderTimetable(); }

/* ============ 7. EVENTS ============ */
const PAGES = ["dashboard", "tasks", "planner", "deadlines", "settings"];
function showPage() {
  const requested = location.hash.slice(1);
  const page = PAGES.includes(requested) ? requested : "dashboard";
  PAGES.forEach(name => { $("#page-" + name).hidden = name !== page; });
  document.querySelectorAll(".nav a").forEach(link => link.classList.toggle("active", link.dataset.page === page));
  $("#sidebar").classList.remove("open");
  window.scrollTo(0, 0);
  renderAll();
}

/* Task dialog: open for a new task (no id) or to edit an existing one. */
function openTaskDialog(task) {
  $("#dialog-title").textContent = task ? "Edit task" : "Add task";
  $("#task-id").value = task ? task.id : "";
  $("#task-title").value = task ? task.title : "";
  $("#task-subject").value = task ? task.subject : SUBJECTS[0];
  $("#task-type").value = task ? task.type : "Homework";
  $("#task-description").value = task ? task.description : "";
  $("#task-deadline").value = task ? task.deadline : dateTimeFromNow(3, "17:00");
  $("#task-importance").value = task ? task.importance : 3;
  const useHours = task && task.durationMinutes % 60 === 0 && task.durationMinutes >= 60;
  $("#task-duration-unit").value = useHours ? "hours" : "minutes";
  $("#task-duration").value = task ? (useHours ? task.durationMinutes / 60 : task.durationMinutes) : 60;
  updatePriorityPreview();
  $("#task-dialog").showModal();
}
function readTaskForm() {
  const amount = Number($("#task-duration").value);
  return {
    title: $("#task-title").value.trim(), subject: $("#task-subject").value, type: $("#task-type").value,
    description: $("#task-description").value.trim(), deadline: $("#task-deadline").value,
    importance: Number($("#task-importance").value),
    durationMinutes: Math.round($("#task-duration-unit").value === "hours" ? amount * 60 : amount)
  };
}
/* Live preview so the priority formula can be tested while filling in the form. */
function updatePriorityPreview() {
  const draft = readTaskForm();
  if (!draft.deadline || !(draft.durationMinutes > 0)) { $("#priority-preview").textContent = "Enter a deadline and time estimate to preview the priority."; return; }
  const p = calculatePriority(draft);
  $("#priority-preview").textContent = `Priority ${p.score.toFixed(2)} (${p.label}): deadline ${p.urgency}, importance ${p.importance}, workload ${p.workload}.`;
}

function handleTaskSubmit(event) {
  event.preventDefault();
  const data = readTaskForm(), id = $("#task-id").value;
  if (id) Object.assign(state.tasks.find(t => t.id === id), data);
  else state.tasks.push(Object.assign({ id: newTaskId(), completed: false }, data));
  saveTasks();
  $("#task-dialog").close();
  renderAll();
}

function handleClicks(event) {
  const button = event.target.closest("button");
  if (!button) return;
  const row = button.closest(".task-row");
  const taskId = row ? row.dataset.id : null;
  if (button.dataset.action === "new-task") openTaskDialog(null);
  else if (button.dataset.action === "edit") openTaskDialog(state.tasks.find(t => t.id === taskId));
  else if (button.dataset.action === "delete") {
    if (confirm("Delete this task? This cannot be undone.")) { state.tasks = state.tasks.filter(t => t.id !== taskId); saveTasks(); renderAll(); }
  } else if (button.dataset.remove !== undefined) {
    state.availability.splice(Number(button.dataset.remove), 1); saveAvailability(); renderAvailabilityEditor(); renderAll();
  }
}

function handleAvailabilityChange(event) {
  const input = event.target;
  if (input.dataset.index === undefined) return;
  const period = state.availability[Number(input.dataset.index)];
  period[input.dataset.field] = input.dataset.field === "day" ? Number(input.value) : input.value;
  saveAvailability();
  input.closest(".availability-row").classList.toggle("invalid", timeToMinutes(period.end) <= timeToMinutes(period.start));
  renderAll();
}

function setupEvents() {
  document.addEventListener("click", handleClicks);
  $("#task-list").addEventListener("change", event => {
    if (!event.target.classList.contains("task-check")) return;
    const task = state.tasks.find(t => t.id === event.target.closest(".task-row").dataset.id);
    task.completed = event.target.checked; saveTasks(); renderAll();
  });
  ["#filter-subject", "#filter-status", "#sort-tasks"].forEach(sel => $(sel).addEventListener("change", renderTasks));
  $("#task-form").addEventListener("submit", handleTaskSubmit);
  $("#task-form").addEventListener("input", updatePriorityPreview);
  $("#cancel-task").addEventListener("click", () => $("#task-dialog").close());
  $("#menu-toggle").addEventListener("click", () => $("#sidebar").classList.toggle("open"));
  window.addEventListener("hashchange", showPage);

  $("#availability-editor").addEventListener("change", handleAvailabilityChange);
  $("#add-availability").addEventListener("click", () => {
    state.availability.push({ day: 1, start: "16:30", end: "19:00", breakStart: "", breakEnd: "" });
    saveAvailability(); renderAvailabilityEditor(); renderAll();
  });
  $("#regenerate-plan").addEventListener("click", renderTimetable);

  $("#setting-name").addEventListener("input", e => { state.settings.studentName = e.target.value; saveSettings(); renderDashboard(); });
  $("#setting-session").addEventListener("change", e => { state.settings.sessionLength = Number(e.target.value); saveSettings(); renderAll(); });
  $("#setting-warning-days").addEventListener("change", e => { state.settings.warningDays = Number(e.target.value); saveSettings(); renderAll(); });
  $("#setting-warnings-on").addEventListener("change", e => { state.settings.warningsOn = e.target.checked; saveSettings(); renderAll(); });
  $("#reset-availability").addEventListener("click", () => {
    state.availability = JSON.parse(JSON.stringify(DEFAULT_AVAILABILITY)); saveAvailability(); renderAvailabilityEditor(); renderAll();
    alert("Study availability has been reset to the default weekly pattern.");
  });
  $("#restore-samples").addEventListener("click", () => { state.tasks = createSampleTasks(); saveTasks(); renderAll(); alert("Sample tasks restored."); });
  $("#clear-data").addEventListener("click", () => {
    if (confirm("Clear all saved tasks? Your settings and availability will be kept. This cannot be undone.")) {
      state.tasks = []; saveTasks(); renderAll(); alert("All tasks have been cleared.");
    }
  });
}

/* ============ 8. SAMPLE DATA AND START-UP ============
   Deadlines are set relative to today so the demo always shows realistic urgency. */
function createSampleTasks() {
  const make = (title, subject, type, description, day, time, minutes, importance, completed) =>
    ({ id: newTaskId(), title, subject, type, description, deadline: dateTimeFromNow(day, time), durationMinutes: minutes, importance, completed: !!completed });
  return [
    make("Internal Assessment: Criterion C development draft", "Computer Science", "Assignment", "Write up the development section with annotated code screenshots and testing evidence.", 4, "17:00", 300, 5),
    make("Fieldwork data analysis and graphs", "Geography", "Assignment", "Process the river survey data and draw the required graphs for the internal assessment.", 6, "16:00", 240, 5),
    make("Statistics unit test", "Mathematics AI", "Test", "Chi-squared, regression and hypothesis testing. Revise past paper questions.", 2, "08:30", 120, 5),
    make("Paper 1 textual analysis practice", "English Language and Literature", "Homework", "Annotate the unseen extract and write a guided analysis.", 1, "08:00", 60, 3),
    make("Oral presentation preparation", "Russian", "Assessment", "Prepare notes and rehearse the individual oral on the cultural topic.", 9, "10:00", 90, 4),
    make("Geography Paper 2 mock", "Geography", "Assessment", "Revise global interactions case studies before the in-class mock.", 7, "09:00", 180, 5),
    make("Director's notebook research", "Theatre", "Assignment", "Collect practitioner research and rehearsal photographs for the notebook.", 12, "17:00", 180, 3),
    make("Case study reading notes", "Geography", "Homework", "Summarise the assigned reading on urban change.", 10, "12:00", 45, 2),
    make("Trace table worksheet", "Computer Science", "Homework", "Complete the recursion and loop trace tables.", 3, "08:00", 30, 2),
    make("Vocabulary quiz", "Russian", "Test", "Learn the unit vocabulary list.", 5, "10:30", 40, 3),
    make("Rehearsal log reflection", "Theatre", "Homework", "Write a reflection on this week's ensemble rehearsal.", 20, "17:00", 60, 2),
    make("Practitioner research summary", "Theatre", "Homework", "One page on Stanislavski and Brecht.", -1, "17:00", 90, 3),
    make("Reading journal entries", "English Language and Literature", "Homework", "Three journal entries on the class novel.", -2, "17:00", 60, 2, true),
    make("Probability problem set", "Mathematics AI", "Homework", "Textbook exercises on conditional probability.", -4, "17:00", 60, 2, true)
  ];
}

function initialise() {
  $("#task-subject").innerHTML = SUBJECTS.map(s => `<option>${escapeHtml(s)}</option>`).join("");
  $("#task-type").innerHTML = TASK_TYPES.map(t => `<option>${t}</option>`).join("");
  renderTaskFilters();
  renderSettings();
  renderAvailabilityEditor();
  setupEvents();
  showPage();
  // Re-check statuses every minute so tasks become Overdue automatically when a deadline passes.
  setInterval(() => { renderDashboard(); renderTasks(); renderDeadlines(); }, 60000);
}
initialise();