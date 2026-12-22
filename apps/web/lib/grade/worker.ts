/** Grade worker: one job per message, no shared state. The page terminates it after the answer. */
import { reportFor } from "./review.ts";
import type { GradeJob, GradeReply } from "./client.ts";

interface WorkerScope { onmessage: ((e: { data: GradeJob }) => void) | null; postMessage(msg: GradeReply): void }
const scope = self as unknown as WorkerScope;
scope.onmessage = (e) => scope.postMessage(reportFor(e.data.input, e.data.calls));
