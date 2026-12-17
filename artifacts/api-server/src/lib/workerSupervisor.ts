import { fork, type ChildProcess } from "node:child_process";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { logger } from "./logger.js";

// Worker processes have their own heaps. Each replica keeps one warm and
// adds a second on backlog, subject to the configured memory/provider budget.
export function superviseWorkers() {
  const children = new Set<ChildProcess>();
  const max = Math.max(1, Math.min(4, Math.floor(Number(process.env.FITTING_WORKERS) || 2)));
  let lastBusy = Date.now(),
    draining = false,
    pending = false;
  function spawn() {
    const child = fork(process.argv[1]!, [], {
      env: { ...process.env, GLIMPSE_WORKER: "1" },
    });
    children.add(child);
    child.once("error", () => logger.error("Fitting worker unavailable"));
    child.once("exit", (code) => {
      children.delete(child);
      if (!draining && code !== 0) logger.error({ code }, "Fitting worker exited unexpectedly");
    });
  }
  async function scale() {
    if (draining || pending) return;
    pending = true;
    try {
      if (!children.size) spawn();
      const r = await db.execute<{ waiting: number }>(
        sql`select count(*)::int waiting from fitting_jobs where state='queued' and due_at<=now()`,
      );
      if (draining) return;
      if (r.rows[0]!.waiting > 0) {
        lastBusy = Date.now();
        if (children.size < max) spawn();
      } else if (children.size > 1 && Date.now() - lastBusy > 120_000) {
        [...children].at(-1)?.kill("SIGTERM");
        lastBusy = Date.now();
      }
    } catch {
      logger.error("Unable to check fitting capacity");
    } finally {
      pending = false;
    }
  }
  void scale();
  const timer = setInterval(() => void scale(), 10000);
  return () => {
    draining = true;
    clearInterval(timer);
    for (const child of children) child.kill("SIGTERM");
  };
}
