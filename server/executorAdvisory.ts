// Bounded in-process advisory work. Never await this from economic execution.
type AdvisoryKind = 'brain' | 'selection';
type Task = () => unknown | Promise<unknown>;
const limits = { brain: 1, selection: 8 };

export function createExecutorAdvisoryScheduler(
  onError: (kind: AdvisoryKind, error: unknown) => void,
  defer: (task: () => void) => void = setImmediate
) {
  const queues: Record<AdvisoryKind, Task[]> = { brain: [], selection: [] };
  const active = { brain: false, selection: false };
  const pump = (kind: AdvisoryKind) => {
    if (active[kind] || !queues[kind].length) return;
    const task = queues[kind].shift()!;
    active[kind] = true;
    defer(() => {
      void Promise.resolve().then(task).catch((error) => onError(kind, error)).finally(() => {
        active[kind] = false;
        pump(kind);
      });
    });
  };
  return (kind: AdvisoryKind, task: Task): boolean => {
    if (queues[kind].length + Number(active[kind]) >= limits[kind]) return false;
    queues[kind].push(task);
    pump(kind);
    return true;
  };
}

export const scheduleExecutorAdvisory = createExecutorAdvisoryScheduler((kind, error) => {
  console.error(`[Server Executor] ${kind} advisory failed (execution continues):`, error instanceof Error ? error.message : String(error));
});
