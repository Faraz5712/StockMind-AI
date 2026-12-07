import { processNextQueuedJob, recoverStaleJobs } from "../lib/services/worker-service";

const POLL_MS = Number(process.env.STOCKMIND_WORKER_POLL_MS || "2000");
let stopping = false;

process.on("SIGINT", () => {
  stopping = true;
});
process.on("SIGTERM", () => {
  stopping = true;
});

async function main() {
  const recovered = recoverStaleJobs();
  if (recovered > 0) {
    console.log(`[StockMind Worker] Recovered ${recovered} stale job(s) after restart.`);
  }
  console.log(`[StockMind Worker] Listening for SQLite jobs (poll ${POLL_MS}ms)...`);

  while (!stopping) {
    try {
      const res = await processNextQueuedJob();
      if (res.processed) {
        console.log(`[StockMind Worker] Job ${res.jobId} -> ${res.status}`);
        continue; // drain immediately if more jobs are queued
      }
    } catch (err) {
      console.error("[StockMind Worker] Error:", err instanceof Error ? err.message : err);
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }

  console.log("[StockMind Worker] Stopped cleanly.");
}

main();
