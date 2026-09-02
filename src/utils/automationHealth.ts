/** One bounded, in-memory diagnostic snapshot. Never persists market ticks or credentials. */
export type WorkerName = 'entry' | 'exit' | 'reconciliation';
export type WorkerHealth = { at: number; message: string };
let state: Record<WorkerName, WorkerHealth> = {
  entry: { at: 0, message: 'Not started' }, exit: { at: 0, message: 'Not evaluated' },
  reconciliation: { at: 0, message: 'UNKNOWN — no broker response' }
};
const listeners = new Set<() => void>();
export function reportWorker(name: WorkerName, message: string) {
  state = { ...state, [name]: { at: Date.now(), message: message.slice(0, 280) } };
  listeners.forEach(fn => fn());
}
export const getWorkerHealth = () => state;
export function subscribeWorkerHealth(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }
