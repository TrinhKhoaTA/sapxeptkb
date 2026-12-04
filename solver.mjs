function readCsv(input, path, required) {
  const source = input.replace(/^\uFEFF/, '');
  const pattern = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|\r|\n|$)/y;
  const rows = [];
  let row = [];
  let position = 0;
  while (position < source.length) {
    pattern.lastIndex = position;
    const match = pattern.exec(source);
    if (!match || pattern.lastIndex === position) {
      throw new Error(`${path}: invalid CSV near character ${position + 1}`);
    }
    position = pattern.lastIndex;
    row.push((match[1]?.replace(/""/g, '"') ?? match[2]).trim());
    if (match[3] !== ',' || position === source.length) {
      if (match[3] === ',') row.push('');
      if (row.some(Boolean)) rows.push(row);
      row = [];
    }
  }
  const headers = rows.shift() ?? [];
  if (new Set(headers).size !== headers.length ||
      required.some((name) => !headers.includes(name))) {
    throw new Error(`${path}: expected unique headers including ${required.join(', ')}`);
  }
  return rows.map((fields, index) => {
    if (fields.length !== headers.length) {
      throw new Error(`${path}: record ${index + 2} has the wrong number of fields`);
    }
    return Object.fromEntries(headers.map((name, i) => [name, fields[i]]));
  });
}

function integer(value, label, minimum = 1) {
  const number = Number(value);
  if (!/^\d+$/.test(value ?? '') || !Number.isSafeInteger(number) || number < minimum) {
    throw new Error(`${label} must be an integer of at least ${minimum}`);
  }
  return number;
}

const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const list = (value) => new Set((value ?? '').split('|').map((part) => part.trim()).filter(Boolean));

function loadClasses(input, path = 'Class CSV') {
  const classes = new Map();
  for (const row of readCsv(input, path, ['class', 'grade', 'day', 'session', 'periods'])) {
    const day = days.indexOf(row.day);
    const session = ['AM', 'PM'].indexOf(row.session);
    if (!row.class || !row.grade || day < 0 || session < 0) {
      throw new Error(`${path}: each row needs a class, grade, day (Mon–Sun), and session (AM or PM)`);
    }
    const size = integer(row.periods, `${row.class} ${row.day} ${row.session} periods`);
    const classroom = classes.get(row.class) ?? { name: row.class, grade: row.grade, sessions: new Set(), slots: [] };
    const block = day * 2 + session;
    if (classroom.grade !== row.grade || classroom.sessions.has(block)) {
      throw new Error(`${row.class}: conflicting grade or duplicate day/session`);
    }
    classroom.sessions.add(block);
    for (let period = 1; period <= size; period++) {
      classroom.slots.push({ day, session, block, period, key: `${block}/${period}` });
    }
    classes.set(row.class, classroom);
  }
  if (!classes.size) throw new Error('Add at least one class session');
  for (const classroom of classes.values()) {
    classroom.slots.sort((a, b) => a.block - b.block || a.period - b.period);
  }
  return classes;
}

function loadWorkloads(input, classes, path = 'Teacher CSV') {
  const roles = new Map();
  const owners = new Map();
  const ownerClasses = new Map();
  const subjects = new Map();
  const workloads = [];
  for (const row of readCsv(input, path, ['teacher', 'is_gvbm', 'subject', 'lessons_per_class'])) {
    const { teacher, subject } = row;
    const role = row.is_gvbm.toLowerCase();
    if (!teacher || !subject || !['true', 'false'].includes(role)) {
      throw new Error('Each teacher row needs a teacher, subject, and is_gvbm of true or false');
    }
    if (roles.has(teacher) && roles.get(teacher) !== role) {
      throw new Error(`${teacher}: conflicting is_gvbm values`);
    }
    roles.set(teacher, role);
    const teacherSubjects = subjects.get(teacher) ?? new Set();
    if (teacherSubjects.has(subject)) throw new Error(`${teacher}: duplicate subject ${subject}`);
    teacherSubjects.add(subject);
    subjects.set(teacher, teacherSubjects);
    const classNames = list(row.classes);
    const grades = list(row.grades);
    for (const name of classNames) {
      if (!classes.has(name)) throw new Error(`${teacher}: unknown class ${name}`);
    }
    for (const grade of grades) {
      if (![...classes.values()].some((classroom) => classroom.grade === grade)) {
        throw new Error(`${teacher}: unknown grade ${grade}`);
      }
    }
    const eligible = [...classes.values()].filter((classroom) =>
      (!classNames.size || classNames.has(classroom.name)) &&
      (!grades.size || grades.has(classroom.grade)));
    if (role === 'false') {
      const name = eligible[0]?.name;
      if (classNames.size !== 1 || eligible.length !== 1 ||
          (owners.has(name) && owners.get(name) !== teacher) ||
          (ownerClasses.has(teacher) && ownerClasses.get(teacher) !== name)) {
        throw new Error(`${teacher}: a GCVN must name one owned class, with one owner per class`);
      }
      owners.set(name, teacher);
      ownerClasses.set(teacher, name);
    }
    const count = row.class_count ? integer(row.class_count, `${teacher} class_count`) : eligible.length;
    if (!count || count > eligible.length) {
      throw new Error(`${teacher}: class_count exceeds the eligible classes or no classes are eligible`);
    }
    const lessons = integer(row.lessons_per_class, `${teacher} ${subject} lessons_per_class`);
    workloads.push({ teacher, subject, role, eligible, count, lessons });
  }
  if (!workloads.length) throw new Error('Add at least one teaching workload');
  return workloads;
}

function* choose(items, count, start = 0, selected = []) {
  if (count === 0) {
    yield [...selected];
    return;
  }
  for (let index = start; index <= items.length - count; index++) {
    selected.push(items[index]);
    yield* choose(items, count - 1, index + 1, selected);
    selected.pop();
  }
}

function* schedules(classes, workloads, locks = []) {
  const classBusy = new Map([...classes.keys()].map((name) => [name, new Set()]));
  const assignedSubjects = new Map([...classes.keys()].map((name) => [name, new Set()]));
  const teacherBusy = new Map(workloads.map(({ teacher }) => [teacher, new Set()]));
  const loads = [];
  const entries = [];
  const pinned = new Map();
  for (const lock of locks) {
    const classroom = classes.get(lock.class);
    const slot = classroom?.slots.find(({ key }) => key === lock.key);
    const work = workloads.find(({ teacher, subject, eligible }) =>
      teacher === lock.teacher && subject === lock.subject && eligible.includes(classroom));
    if (!slot || !work) {
      throw new Error(`Invalid locked lesson for ${lock.class}: ${lock.teacher}, ${lock.subject}`);
    }
    const occupied = classBusy.get(lock.class);
    const teaching = teacherBusy.get(lock.teacher);
    const subjects = assignedSubjects.get(lock.class);
    const byClass = pinned.get(work) ?? new Map();
    const count = (byClass.get(lock.class) ?? 0) + 1;
    if (occupied.has(slot.key) || teaching.has(slot.key)) {
      throw new Error(`Locked lessons overlap for ${lock.class} or ${lock.teacher}`);
    }
    if ((count === 1 && subjects.has(lock.subject)) ||
        count > work.lessons || (count === 1 && byClass.size >= work.count)) {
      throw new Error(`Locked lessons exceed or conflict with the ${lock.teacher} / ${lock.subject} workload`);
    }
    byClass.set(lock.class, count);
    pinned.set(work, byClass);
    occupied.add(slot.key);
    teaching.add(slot.key);
    subjects.add(lock.subject);
    entries.push({ ...slot, class: lock.class, teacher: lock.teacher, subject: lock.subject, role: work.role, locked: true });
  }
  const ordered = [...workloads].sort((a, b) => a.eligible.length - b.eligible.length || b.lessons - a.lessons);
  if (ordered.reduce((sum, work) => sum + work.count * work.lessons, 0) >
      [...classes.values()].reduce((sum, classroom) => sum + classroom.slots.length, 0)) return;
  const capacityUsed = new Map([...classes.keys()].map((name) => [name, classBusy.get(name).size]));

  function available(load) {
    const occupied = classBusy.get(load.classroom.name);
    const teaching = teacherBusy.get(load.teacher);
    return load.classroom.slots.filter(({ key }) => !occupied.has(key) && !teaching.has(key));
  }

  function* place(index) {
    if (index === loads.length) {
      yield [...entries];
      return;
    }
    let best = index;
    let slots;
    for (let i = index; i < loads.length; i++) {
      const open = available(loads[i]);
      const slack = open.length - loads[i].lessons;
      if (slack < 0) return;
      if (!slots || slack < slots.length - loads[best].lessons) {
        best = i;
        slots = open;
      }
    }
    [loads[index], loads[best]] = [loads[best], loads[index]];
    const load = loads[index];
    const occupied = classBusy.get(load.classroom.name);
    const teaching = teacherBusy.get(load.teacher);
    // Try one available slot per day before adding another on the same day.
    const perDay = new Map();
    const byDay = slots.map((slot) => {
      const order = perDay.get(slot.day) ?? 0;
      perDay.set(slot.day, order + 1);
      return { slot, order };
    }).sort((a, b) => a.order - b.order);
    slots = byDay.map(({ slot }) => slot);
    for (const chosen of choose(slots, load.lessons)) {
      for (const slot of chosen) {
        occupied.add(slot.key);
        teaching.add(slot.key);
        entries.push({ ...slot, class: load.classroom.name, teacher: load.teacher, subject: load.subject, role: load.role });
      }
      yield* place(index + 1);
      entries.length -= chosen.length;
      for (const { key } of chosen) {
        occupied.delete(key);
        teaching.delete(key);
      }
    }
    [loads[index], loads[best]] = [loads[best], loads[index]];
  }

  function* assign(index) {
    if (index === ordered.length) {
      yield* place(0);
      return;
    }
    const work = ordered[index];
    const fixed = pinned.get(work) ?? new Map();
    const required = work.eligible.filter(({ name }) => fixed.has(name));
    if (required.some(({ name, slots }) => capacityUsed.get(name) + work.lessons - fixed.get(name) > slots.length)) return;
    const eligible = work.eligible.filter(({ name, slots }) =>
      !assignedSubjects.get(name).has(work.subject) &&
      capacityUsed.get(name) + work.lessons <= slots.length);
    for (const optional of choose(eligible, work.count - required.length)) {
      const chosen = [...required, ...optional];
      const teacherCapacity = new Set(chosen.flatMap(({ slots }) => slots.map(({ key }) => key)));
      if (teacherCapacity.size < work.count * work.lessons) continue;
      for (const classroom of chosen) {
        assignedSubjects.get(classroom.name).add(work.subject);
        const lessons = work.lessons - (fixed.get(classroom.name) ?? 0);
        capacityUsed.set(classroom.name, capacityUsed.get(classroom.name) + lessons);
        if (lessons) loads.push({ ...work, classroom, lessons });
      }
      yield* assign(index + 1);
      for (const { name } of chosen) {
        const lessons = work.lessons - (fixed.get(name) ?? 0);
        if (lessons) loads.pop();
        if (!fixed.has(name)) assignedSubjects.get(name).delete(work.subject);
        capacityUsed.set(name, capacityUsed.get(name) - lessons);
      }
    }
  }

  yield* assign(0);
}

function score(entries) {
  const teacherSessions = new Map();
  const classDays = new Map();
  let repeats = 0;
  for (const entry of entries) {
    if (entry.role === 'true') {
      const key = JSON.stringify([entry.teacher, entry.block]);
      const periods = teacherSessions.get(key) ?? [];
      periods.push(entry.period);
      teacherSessions.set(key, periods);
    }
    const key = JSON.stringify([entry.class, entry.subject, entry.day]);
    if (classDays.has(key)) repeats++;
    classDays.set(key, true);
  }
  let gaps = 0;
  for (const periods of teacherSessions.values()) {
    gaps += Math.max(...periods) - Math.min(...periods) + 1 - periods.length;
  }
  return [gaps, repeats];
}

function minimumRepeats(workloads) {
  return workloads.reduce((sum, work) => {
    const repeats = work.eligible.map(({ slots }) =>
      Math.max(0, work.lessons - new Set(slots.map(({ day }) => day)).size));
    return sum + repeats.sort((a, b) => a - b).slice(0, work.count).reduce((a, b) => a + b, 0);
  }, 0);
}

export { days, integer, loadClasses, loadWorkloads, minimumRepeats, schedules, score };
