// A local completion hint, not a scheduler, model caller or optimization engine.
const WEEK = 7 * 24 * 60 * 60 * 1000;
export const optimizationPrompt = 'Workflow improvement: briefly inspect existing CI/PR timings, repeated checks and loaded context. Propose at most one concrete improvement with a before/after measurement and unchanged quality checks. Reuse existing records; no background run, new tracker or implementation beyond the current commission. If no useful evidence exists, say so and stop.';

export function optimizationDue(tasks, now = Date.now()) {
  const prompts = tasks.map(task => Date.parse(task.optimization_prompted_at)).filter(Number.isFinite);
  const last = prompts.length ? Math.max(...prompts) : 0;
  if (last && now - last < WEEK) return false;
  const finished = tasks.filter(task => ['review-ready', 'completed', 'integrated'].includes(task.state)
    && Date.parse(task.finished_at) > last && Date.parse(task.finished_at) <= now);
  return new Set(finished.map(task => task.id)).size >= 5;
}
