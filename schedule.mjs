import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

import { days, integer, loadClasses, loadWorkloads, minimumRepeats, schedules, score } from './solver.mjs';

function writeLine(line) {
  return new Promise((resolve, reject) => {
    process.stdout.write(`${line}\n`, (error) => error ? reject(error) : resolve());
  });
}

async function printSchedule(number, entries, [gaps, repeats]) {
  const sorted = [...entries].sort((a, b) =>
    a.block - b.block || a.period - b.period || a.class.localeCompare(b.class));
  const csv = (value) => /[",\r\n]/.test(String(value))
    ? `"${String(value).replace(/"/g, '""')}"` : value;
  await writeLine(sorted.map((entry) => [
    number, gaps, repeats, days[entry.day], entry.session === 0 ? 'AM' : 'PM',
    entry.period, entry.class, entry.teacher, entry.subject, entry.role === 'true' ? 'GVBM' : 'GCVN',
  ].map(csv).join(',')).join('\n'));
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { mode: { type: 'string', default: 'auto' }, limit: { type: 'string', default: '1000' },
      scan: { type: 'string' } },
  });
  if (positionals.length !== 2 || !['all', 'auto', 'top'].includes(values.mode)) {
    throw new Error('Usage: node schedule.mjs teachers.csv classes.csv [--mode auto|all|top] [--limit 1000] [--scan 10000]');
  }
  const limit = integer(values.limit, '--limit');
  const scan = values.scan === undefined ? Infinity : integer(values.scan, '--scan', 5);
  if (values.mode === 'auto' && scan <= limit) throw new Error('--scan must exceed --limit in auto mode');
  if (values.mode !== 'auto' && values.scan !== undefined) throw new Error('--scan is only available in auto mode');
  const classes = loadClasses(readFileSync(positionals[1], 'utf8'), positionals[1]);
  const workloads = loadWorkloads(readFileSync(positionals[0], 'utf8'), classes, positionals[0]);
  const repeatFloor = minimumRepeats(workloads);
  const solutions = schedules(classes, workloads);
  const retained = [];
  let best = [];
  let count = 0;
  let partial = false;
  let optimal = false;
  await writeLine('scenario,teacher_gaps,same_day_repeats,day,session,period,class,teacher,subject,role');
  for (const entries of solutions) {
    if (values.mode === 'auto' && count === scan) {
      partial = true;
      break;
    }
    count++;
    const rating = score(entries);
    if (values.mode === 'all') {
      await printSchedule(count, entries, rating);
      continue;
    }
    const scenario = { entries, rating, count };
    if (values.mode === 'auto' && count <= limit) retained.push(scenario);
    if (values.mode === 'auto' && count === limit + 1) retained.length = 0;
    best.push(scenario);
    best.sort((a, b) => a.rating[0] - b.rating[0] || a.rating[1] - b.rating[1] || a.count - b.count);
    best = best.slice(0, 5);
    if ((values.mode === 'top' || count > limit) && best.length === 5 &&
        best[4].rating[0] === 0 && best[4].rating[1] === repeatFloor) {
      optimal = true;
      break;
    }
  }
  const output = retained.length ? retained : best;
  for (const [index, scenario] of output.entries()) {
    await printSchedule(index + 1, scenario.entries, scenario.rating);
  }
  const written = values.mode === 'all' ? count : output.length;
  if (optimal) console.error(`Wrote ${written} optimal schedules. Examined ${count} valid schedules.`);
  else if (partial) console.error(`Wrote ${written} schedules ranked from the first ${count} valid schedules. More valid schedules exist.`);
  else console.error(`Wrote ${written} of ${count} valid schedules. Search complete.`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
