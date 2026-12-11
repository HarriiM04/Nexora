import crypto from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { Worker } from "bullmq";
import Redis from "ioredis";

const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET ?? "nexora-dev-signing-secret";
const prisma = new PrismaClient();
const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: null });

type ReminderPayload = {
  taskId: number;
  title: string;
  severity?: string;
  service?: string;
  logId: number;
};

type WebhookPayload = {
  taskId: number;
  title: string;
  severity?: string;
  status?: string;
  service?: string;
  done: boolean;
  event: "created" | "updated" | "test";
  webhookUrl: string;
  logId: number;
};

function signPayload(body: string): string {
  const hmac = crypto.createHmac("sha256", WEBHOOK_SECRET).update(body).digest("hex");
  return `sha256=${hmac}`;
}

const reminderWorker = new Worker<ReminderPayload>(
  "task-reminders",
  async (job) => {
    const started = Date.now();
    const { taskId, title, logId } = job.data;
    const task = await prisma.task.findUnique({ where: { id: taskId } });

    if (!task || task.done || task.status === "RESOLVED") {
      await prisma.jobLog.update({
        where: { id: logId },
        data: {
          status: "COMPLETED",
          attempts: job.attemptsMade + 1,
          durationMs: Date.now() - started,
          detail: !task ? "Skipped: incident deleted" : "Skipped: incident already resolved",
        },
      });
      return;
    }

    console.log(`[SLA REMINDER] [${task.severity}] #${taskId} (${task.service}): "${title}"`);
    await prisma.jobLog.update({
      where: { id: logId },
      data: {
        status: "COMPLETED",
        attempts: job.attemptsMade + 1,
        durationMs: Date.now() - started,
        detail: `SLA escalation triggered for [${task.severity}] ${task.service}`,
      },
    });
  },
  { connection: redis }
);

const webhookWorker = new Worker<WebhookPayload>(
  "task-webhooks",
  async (job) => {
    const started = Date.now();
    const { taskId, title, severity, status, service, done, event, webhookUrl, logId } = job.data;
    const parsed = new URL(webhookUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`Unsupported protocol: ${parsed.protocol}`);
    }

    const payload = JSON.stringify({
      event,
      incidentId: taskId,
      title,
      severity: severity ?? "P2",
      status: status ?? (done ? "RESOLVED" : "OPEN"),
      service: service ?? "api",
      timestamp: new Date().toISOString(),
    });
    const signature = signPayload(payload);

    const res = await fetch(parsed.toString(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Nexora-Event": event,
        "X-Nexora-Delivery": String(logId),
        "X-Nexora-Signature": signature,
      },
      body: payload,
      signal: AbortSignal.timeout(5000),
    });

    const durationMs = Date.now() - started;

    if (!res.ok) {
      const err = new Error(`Webhook returned HTTP ${res.status}`) as Error & {
        httpStatus?: number;
        durationMs?: number;
        signature?: string;
      };
      err.httpStatus = res.status;
      err.durationMs = durationMs;
      err.signature = signature.slice(0, 19);
      throw err;
    }

    await prisma.jobLog.update({
      where: { id: logId },
      data: {
        status: "COMPLETED",
        httpStatus: res.status,
        durationMs,
        signature: signature.slice(0, 19),
        attempts: job.attemptsMade + 1,
        detail: `Delivered ${event} -> ${parsed.hostname}`,
      },
    });
  },
  { connection: redis }
);

webhookWorker.on("failed", async (job, err) => {
  if (!job) return;
  const meta = err as Error & { httpStatus?: number; durationMs?: number; signature?: string };
  await prisma.jobLog
    .update({
      where: { id: job.data.logId },
      data: {
        status: "FAILED",
        httpStatus: meta.httpStatus ?? null,
        durationMs: meta.durationMs ?? null,
        signature: meta.signature ?? null,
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

console.log("Nexora Worker listening for SLA reminder & signed webhook jobs...");
