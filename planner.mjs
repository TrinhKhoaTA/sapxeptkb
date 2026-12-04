import { days, loadClasses, loadWorkloads } from './solver.mjs';

const $ = (id) => document.getElementById(id);
const dayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const sessionName = (session) => session === 0 ? 'Morning' : 'Afternoon';
let input;
let classes = new Map();
let workloads;
let locks = [];
let scenarios = [];
let scenarioIndex = 0;
let worker;
let edited;
let draft;
let view = 'classes';
let renderedTeacher;

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function finishSearch() {
  worker?.terminate();
  worker = undefined;
  $('generate').disabled = false;
  $('stop').hidden = true;
  $('mode').disabled = false;
}

function clearResults() {
  scenarios = [];
  scenarioIndex = 0;
  $('results').hidden = true;
  $('scenario-nav').hidden = true;
}

function setup(teacherCsv, classCsv) {
  const nextClasses = loadClasses(classCsv);
  const nextWorkloads = loadWorkloads(teacherCsv, nextClasses);
  for (const lock of locks) {
    const classroom = nextClasses.get(lock.class);
    const work = nextWorkloads.find(({ teacher, subject, eligible }) =>
      teacher === lock.teacher && subject === lock.subject && eligible.includes(classroom));
    const slot = classroom?.slots.find(({ key }) => key === lock.key);
    if (!slot || !work) {
      throw new Error(`The CSVs do not match a lock in ${lock.class} for ${lock.teacher} · ${lock.subject}. Edit or remove that lock, or update the CSVs.`);
    }
    const error = lockConflict(locks.filter((other) => other !== lock), lock, work);
    if (error) throw new Error(`${lock.class} · ${lock.teacher} · ${lock.subject}: ${error}`);
  }
  finishSearch();
  clearResults();
  draft = undefined;
  input = { teacherCsv, classCsv };
  classes = nextClasses;
  workloads = nextWorkloads;
  updateClasses();
  $('draft-class').hidden = true;
  $('search-settings').hidden = false;
  $('data-status').textContent = `Loaded ${classes.size} classes and ${new Set(workloads.map(({ teacher }) => teacher)).size} teachers.`;
  $('search-status').textContent = '';
  renderGrid();
}

function updateClasses(preferred = $('class').value) {
  $('class').replaceChildren(...[...classes.keys()].map((name) => new Option(name, name)));
  if (classes.has(preferred)) $('class').value = preferred;
}

function addDraftClass(name) {
  const slots = days.slice(0, 5).flatMap((_, day) => [0, 1].flatMap((session) => {
    const block = day * 2 + session;
    return Array.from({ length: 5 }, (_, index) => ({
      day, session, block, period: index + 1, key: `${block}/${index + 1}`,
    }));
  }));
  classes.set(name, { name, slots });
  updateClasses(name);
  renderGrid();
}

$('draft-class').onsubmit = (event) => {
  event.preventDefault();
  const field = $('draft-name');
  const name = field.value.trim();
  if (!name || classes.has(name)) {
    field.setCustomValidity('Enter a new class name.');
    field.reportValidity();
    return;
  }
  addDraftClass(name);
  field.value = '';
};
$('draft-name').oninput = () => $('draft-name').setCustomValidity('');

async function loadData(loader) {
  $('example').disabled = true;
  $('load').disabled = true;
  try {
    setup(...await loader());
  } catch (error) {
    $('data-status').textContent = error.message;
  } finally {
    $('example').disabled = false;
    $('load').disabled = false;
  }
}

$('example').onclick = () => loadData(() => Promise.all(['teachers.csv', 'classes.csv'].map(async (name) => {
  const response = await fetch(new URL(name, import.meta.url));
  if (!response.ok) throw new Error(`Could not load the example ${name}.`);
  return response.text();
})));
$('load').onclick = () => loadData(() => {
  const files = [$('teachers').files[0], $('classes').files[0]];
  if (files.some((file) => !file)) throw new Error('Choose both CSV files.');
  return Promise.all(files.map((file) => file.text()));
});

function currentScenario() {
  return scenarios[scenarioIndex];
}

function calendar(name, slots, fillCell) {
  const activeDays = [...new Set(slots.map(({ day }) => day))].sort((a, b) => a - b);
  const table = element('table');
  table.setAttribute('aria-label', `Weekly timetable for ${name}`);
  const headings = table.createTHead().insertRow();
  for (const text of ['Period', ...activeDays.map((day) => dayNames[day])]) {
    const header = element('th', text);
    header.scope = 'col';
    headings.append(header);
  }
  const body = table.createTBody();
  for (const session of [0, 1]) {
    const periods = Math.max(0, ...slots.filter((slot) => slot.session === session).map((slot) => slot.period));
    for (let period = 1; period <= periods; period++) {
      const row = body.insertRow();
      if (session === 1 && period === 1) row.className = 'afternoon-start';
      const label = element('th', `${sessionName(session)} ${period}`);
      label.scope = 'row';
      row.append(label);
      for (const day of activeDays) {
        fillCell(row.insertCell(), `${day * 2 + session}/${period}`);
      }
    }
  }
  return table;
}

function renderClassGrid(scenario) {
  const classroom = classes.get($('class').value);
  const preview = scenario ?? draft;
  const lessons = new Map(preview?.entries.filter((entry) => entry.class === classroom.name)
    .map((entry) => [entry.key, entry]));
  const fixed = new Map(locks.filter((lock) => lock.class === classroom.name)
    .map((lock) => [lock.key, lock]));
  const slots = new Map(classroom.slots.map((slot) => [slot.key, slot]));
  $('grid').replaceChildren(calendar(classroom.name, classroom.slots, (cell, key) => {
    const slot = slots.get(key);
    if (!slot) {
      cell.className = 'closed';
      cell.textContent = 'Closed';
      return;
    }
    const lock = fixed.get(key);
    const lesson = lock ?? lessons.get(key);
    const button = element('button');
    button.type = 'button';
    button.className = `slot${lock ? ' locked' : lesson ? '' : ' empty'}`;
    button.textContent = lesson?.subject ?? (preview ? 'Free' : 'Set lesson');
    if (lesson) button.append(element('span', `${lesson.teacher}${lock ? ' · Locked' : ''}`));
    button.onclick = () => editLesson(classroom, slot, lesson, lock);
    cell.append(button);
  }));
}

function renderTeacherGrid(scenario) {
  const select = $('teacher');
  const selected = select.value;
  const names = [...new Set([...(workloads ?? []), ...locks].map(({ teacher }) => teacher))]
    .sort((a, b) => a.localeCompare(b));
  select.replaceChildren(new Option('Choose a teacher', ''),
    ...names.map((name) => new Option(name, name)));
  if (names.includes(selected)) select.value = selected;
  select.disabled = !names.length;
  $('render-teacher').disabled = !select.value;
  if (!names.includes(renderedTeacher)) {
    renderedTeacher = undefined;
    $('teacher-grid').replaceChildren();
    $('teacher-status').textContent = names.length
      ? 'Choose a teacher and select Render.'
      : 'Load teacher workloads or lock a lesson to add a teacher.';
    return;
  }
  const source = scenario?.entries ?? locks.map((lock) => ({ ...lock, locked: true }));
  const lessons = new Map(source.filter(({ teacher }) => teacher === renderedTeacher)
    .map((entry) => [entry.key, entry]));
  const slots = new Map();
  for (const classroom of classes.values()) {
    for (const slot of classroom.slots) slots.set(slot.key, slot);
  }
  $('teacher-status').textContent = scenario
    ? `${renderedTeacher} · ${lessons.size} ${lessons.size === 1 ? 'lesson' : 'lessons'} · Scenario ${scenarioIndex + 1}`
    : `${renderedTeacher} · ${lessons.size} locked ${lessons.size === 1 ? 'lesson' : 'lessons'}. Generate schedules to see all assignments.`;
  $('teacher-grid').replaceChildren(calendar(renderedTeacher, [...slots.values()], (cell, key) => {
    const lesson = lessons.get(key);
    if (!lesson) {
      if (!slots.has(key)) cell.className = 'closed';
      return;
    }
    cell.className = lesson.locked ? 'teacher-lesson teacher-lock' : 'teacher-lesson';
    cell.append(element('strong', `Class ${lesson.class}`), element('span', lesson.subject));
    if (lesson.locked) cell.append(element('span', 'Locked'));
  }));
}

function renderGrid() {
  const scenario = currentScenario();
  if (view === 'teachers') renderTeacherGrid(scenario);
  else renderClassGrid(scenario);
  $('lock-count').textContent = `${locks.length} locked ${locks.length === 1 ? 'lesson' : 'lessons'}`;
  if (scenario) $('rating').textContent = `GVBM gaps: ${scenario.rating[0]} · Same-day repeats: ${scenario.rating[1]}`;
}

function selectView(nextView) {
  view = nextView;
  $('class-picker').hidden = view === 'teachers';
  for (const name of ['classes', 'teachers']) {
    const active = name === view;
    $(`${name}-tab`).setAttribute('aria-selected', String(active));
    $(`${name}-tab`).tabIndex = active ? 0 : -1;
    $(`${name}-panel`).hidden = !active;
  }
  renderGrid();
}

for (const name of ['classes', 'teachers']) {
  $(`${name}-tab`).onclick = () => selectView(name);
  $(`${name}-tab`).onkeydown = (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const nextView = event.key === 'Home' ? 'classes'
      : event.key === 'End' ? 'teachers' : name === 'classes' ? 'teachers' : 'classes';
    selectView(nextView);
    $(`${nextView}-tab`).focus();
  };
}

$('teacher').onchange = () => { $('render-teacher').disabled = !$('teacher').value; };
$('teacher-form').onsubmit = (event) => {
  event.preventDefault();
  if (!$('teacher').value) return;
  renderedTeacher = $('teacher').value;
  renderGrid();
};

function editLesson(classroom, slot, lesson, lock) {
  const choices = workloads?.filter((work) => work.eligible.includes(classroom)) ?? [];
  edited = { classroom, slot, choices };
  $('lesson-title').textContent = `${classroom.name} · ${dayNames[slot.day]} · ${sessionName(slot.session)} ${slot.period}`;
  const select = $('assignment');
  const manual = !input;
  $('assignment-field').hidden = manual;
  select.required = !manual;
  $('manual-fields').hidden = !manual;
  for (const [id, value] of [['manual-teacher', lesson?.teacher], ['manual-subject', lesson?.subject]]) {
    $(id).value = value ?? '';
    $(id).required = manual;
  }
  select.replaceChildren(new Option('Choose a teacher and subject', ''),
    ...choices.map(({ teacher, subject }, i) => new Option(`${teacher} · ${subject}`, String(i))));
  const previous = choices.findIndex(({ teacher, subject }) => teacher === lesson?.teacher && subject === lesson?.subject);
  select.value = previous < 0 ? '' : String(previous);
  $('unlock').hidden = !lock;
  $('save').disabled = !manual && !choices.length;
  $('lock-error').textContent = manual || choices.length ? '' : 'No teacher workloads are eligible for this class.';
  $('lesson').showModal();
}

function otherLocks() {
  return locks.filter((lock) => lock.class !== edited.classroom.name || lock.key !== edited.slot.key);
}

function applyLocks(nextLocks) {
  finishSearch();
  draft = currentScenario() ?? draft;
  clearResults();
  locks = nextLocks;
  $('lesson').close();
  $('search-status').textContent = draft
    ? 'Unlocked suggestions are from the previous result. Generate again to validate the updated timetable.'
    : 'Generate schedules to apply your updated locks.';
  renderGrid();
}

function lockConflict(remaining, { class: name, key, teacher, subject }, work) {
  if (remaining.some((lock) => lock.teacher === teacher && lock.key === key)) {
    return 'This teacher is already locked to a lesson at that time.';
  }
  if (remaining.some((lock) => lock.class === name && lock.subject === subject && lock.teacher !== teacher)) {
    return 'This class already has a different teacher locked for this subject.';
  }
  if (work) {
    const teacherLocks = remaining.filter((lock) => lock.teacher === teacher && lock.subject === subject);
    if (teacherLocks.filter((lock) => lock.class === name).length >= work.lessons ||
        new Set([...teacherLocks.map((lock) => lock.class), name]).size > work.count) {
      return 'This lock exceeds the weekly workload or class quota.';
    }
  }
}

$('lock-form').onsubmit = (event) => {
  event.preventDefault();
  if (input && $('assignment').value === '') return;
  const work = input ? edited.choices[Number($('assignment').value)] : undefined;
  const teacher = work?.teacher ?? $('manual-teacher').value.trim();
  const subject = work?.subject ?? $('manual-subject').value.trim();
  if (!teacher || !subject) {
    $('lock-error').textContent = 'Enter a teacher and subject.';
    return;
  }
  const name = edited.classroom.name;
  const key = edited.slot.key;
  const remaining = otherLocks();
  const lock = { class: name, key, teacher, subject };
  const error = lockConflict(remaining, lock, work);
  if (error) {
    $('lock-error').textContent = error;
    return;
  }
  applyLocks([...remaining, lock]);
};
$('cancel').onclick = () => $('lesson').close();
$('unlock').onclick = () => applyLocks(otherLocks());
$('class').onchange = renderGrid;
function updateScenarioControls() {
  $('scenario').textContent = `Scenario ${scenarioIndex + 1} of ${scenarios.length}`;
  $('previous').disabled = scenarioIndex === 0;
  $('next').disabled = scenarioIndex >= scenarios.length - 1;
}

function moveScenario(offset) {
  const index = scenarioIndex + offset;
  if (index >= 0 && index < scenarios.length) {
    scenarioIndex = index;
    updateScenarioControls();
    renderGrid();
  }
}

$('previous').onclick = () => moveScenario(-1);
$('next').onclick = () => moveScenario(1);

function addScenarios(batch) {
  if (!batch.length) return;
  const firstBatch = scenarios.length === 0;
  for (const scenario of batch) scenarios.push(scenario);
  updateScenarioControls();
  if (firstBatch) {
    $('results').hidden = false;
    $('scenario-nav').hidden = false;
    renderGrid();
  }
}

$('generate').onclick = () => {
  clearResults();
  draft = undefined;
  renderGrid();
  $('generate').disabled = true;
  $('mode').disabled = true;
  $('stop').hidden = false;
  $('search-status').textContent = 'Searching for valid timetables…';
  const fail = (message) => {
    finishSearch();
    $('search-status').textContent = message;
  };
  try {
    worker = new Worker(new URL('./search-worker.mjs', import.meta.url), { type: 'module' });
    worker.onerror = (event) => fail(event.message || 'Could not start the search. Open the planner over HTTP or HTTPS.');
    worker.onmessage = ({ data }) => {
      if (data.error) {
        fail(data.error);
        return;
      }
      if (data.replace) clearResults();
      addScenarios(data.replace ?? data.batch ?? []);
      if (data.count === undefined) {
        $('search-status').textContent = `Searching… ${scenarios.length} valid schedules found.`;
        return;
      }
      finishSearch();
      $('search-status').textContent = !data.count
        ? 'No valid timetable fits these workloads, class sessions, and locked lessons.'
        : data.optimal ? `Found ${scenarios.length} optimal schedules.`
          : `Showing ${scenarios.length} of ${data.count} valid schedules.`;
    };
    worker.postMessage({ ...input, locks, mode: $('mode').value });
  } catch (error) {
    fail(error.message);
  }
};
$('stop').onclick = () => {
  finishSearch();
  $('search-status').textContent = 'Search stopped. Any displayed schedules were found before stopping.';
};

$('download').onclick = () => {
  const scenario = currentScenario();
  if (!scenario) return;
  const lines = [['day', 'session', 'period', 'class', 'teacher', 'subject', 'role', 'locked']];
  const sorted = [...scenario.entries].sort((a, b) => a.block - b.block || a.period - b.period || a.class.localeCompare(b.class));
  for (const entry of sorted) {
    lines.push([days[entry.day], entry.session ? 'PM' : 'AM', entry.period, entry.class,
      entry.teacher, entry.subject, entry.role === 'true' ? 'GVBM' : 'GCVN', Boolean(entry.locked)]);
  }
  const csv = lines.map((line) => line.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const link = element('a');
  link.href = url;
  link.download = `schedule-${scenarioIndex + 1}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

addDraftClass('1A');
