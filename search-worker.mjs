import { loadClasses, loadWorkloads, minimumRepeats, schedules, score } from './solver.mjs';

self.onmessage = ({ data }) => {
  try {
    const classes = loadClasses(data.classCsv);
    const workloads = loadWorkloads(data.teacherCsv, classes);
    const floor = minimumRepeats(workloads);
    const best = [];
    let batch = [];
    let count = 0;
    let optimal = false;
    for (const entries of schedules(classes, workloads, data.locks)) {
      const scenario = { entries, rating: score(entries), order: ++count };
      if (data.mode === 'all' || (data.mode === 'auto' && count <= 1000)) {
        batch.push(scenario);
        if (batch.length === 100) {
          self.postMessage({ batch });
          batch = [];
        }
      }
      if (data.mode !== 'all') {
        best.push(scenario);
        best.sort((a, b) => a.rating[0] - b.rating[0] || a.rating[1] - b.rating[1] || a.order - b.order);
        if (best.length > 5) best.pop();
        if ((data.mode === 'top' || count > 1000) && best.length === 5 &&
            best[4].rating[0] === 0 && best[4].rating[1] === floor) {
          optimal = true;
          break;
        }
      }
    }
    if (data.mode === 'top' || (data.mode === 'auto' && count > 1000)) {
      self.postMessage({ replace: best, count, optimal });
    } else {
      self.postMessage({ batch, count, optimal });
    }
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
