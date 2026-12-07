import { PrismaClient } from "@prisma/client";
import { Worker } from "bullmq";
import Redis from "ioredis";

const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";
const prisma = new PrismaClient();
const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: null });

type ReminderPayload = {
  taskId: number;
  title: string;
  logId: number;
};

type WebhookPayload = {
  taskId: number;
  title: string;
  done: boolean;
  event: "created" | "updated";
  webhookUrl: string;
  logId: number;
};

const reminderWorker = new Worker<ReminderPayload>(
  "task-reminders",
  async (job) => {
    const { taskId, title, logId } = job.data;
    const task = await prisma.task.findUnique({ where: { id: taskId } });

    if (!task || task.done) {
      await prisma.jobLog.update({
        where: { id: logId },
        data: {
          status: "COMPLETED",
          attempts: job.attemptsMade + 1,
          detail: !task ? "Skipped: task deleted" : "Skipped: task already done",
        },
      });
      return;
    }

    console.log(`[REMINDER] Task #${taskId}: "${title}" is due!`);
    await prisma.jobLog.update({
      where: { id: logId },
      data: {
        status: "COMPLETED",
        attempts: job.attemptsMade + 1,
        detail: `Reminder triggered for "${title}"`,
      },
    });
  },
  { connection: redis }
);

const webhookWorker = new Worker<WebhookPayload>(
  "task-webhooks",
  async (job) => {
    const { taskId, title, done, event, webhookUrl, logId } = job.data;
    const parsed = new URL(webhookUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`Unsupported protocol: ${parsed.protocol}`);
    }

    const res = await fetch(parsed.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event, taskId, title, done, timestamp: new Date().toISOString() }),
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) {
      throw new Error(`Webhook returned HTTP ${res.status}`);
    }

    await prisma.jobLog.update({
      where: { id: logId },
      data: {
        status: "COMPLETED",
        attempts: job.attemptsMade + 1,
        detail: `HTTP ${res.status} -> ${webhookUrl}`,
      },
    });
  },
  { connection: redis }
);

webhookWorker.on("failed", async (job, err) => {
  if (!job) return;
  await prisma.jobLog
    .update({
      where: { id: job.data.logId },
      data: {
        status: "FAILED",
        attempts: job.attemptsMade,
        detail: err.message.slice(0, 300),
      },
    })
    .catch(() => undefined);
});

async function shutdown() {
  console.log("Shutting down workers...");
  await Promise.all([reminderWorker.close(), webhookWorker.close()]);
  await prisma.$disconnect();
  await redis.quit();
  process.exit(0);
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

console.log("Nexora Worker listening for reminder & webhook jobs...");
