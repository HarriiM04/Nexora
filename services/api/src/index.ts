import express from "express";
import cors from "cors";
import helmet from "helmet";
import { PrismaClient } from "@prisma/client";
import { Queue } from "bullmq";
import Redis from "ioredis";
import client from "prom-client";
import { z } from "zod";

const PORT = Number(process.env.PORT ?? 4000);
const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";
const CACHE_KEY = "tasks:all";
const CACHE_TTL_SEC = 60;

const prisma = new PrismaClient();
const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: null });

const reminderQueue = new Queue("task-reminders", { connection: redis });
const webhookQueue = new Queue("task-webhooks", {
  connection: redis,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 2000 },
  },
});

// Prometheus metrics
client.collectDefaultMetrics({ prefix: "nexora_api_" });
const httpRequestsTotal = new client.Counter({
  name: "nexora_api_http_requests_total",
  help: "Total HTTP requests",
  labelNames: ["method", "route", "status"],
});

const httpUrlSchema = z
  .string()
  .trim()
  .url()
  .refine((u) => u.startsWith("http://") || u.startsWith("https://"), {
    message: "Webhook URL must use http or https",
  });

const severitySchema = z.enum(["P1", "P2", "P3"]);
const statusSchema = z.enum(["OPEN", "INVESTIGATING", "MITIGATED", "RESOLVED"]);

const createTaskSchema = z.object({
  title: z.string().trim().min(1, "Incident summary is required").max(200),
  description: z.string().trim().max(2000).nullish(),
  severity: severitySchema.optional(),
  status: statusSchema.optional(),
  service: z.string().trim().min(1).max(40).optional(),
  dueAt: z.string().datetime().nullish(),
  webhookUrl: httpUrlSchema.nullish(),
});

const updateTaskSchema = createTaskSchema.partial().extend({
  done: z.boolean().optional(),
});

function parseId(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

const isNotFound = (e: unknown): boolean =>
  typeof e === "object" && e !== null && "code" in e && (e as { code?: unknown }).code === "P2025";

async function invalidateCache() {
  await redis.del(CACHE_KEY).catch(() => undefined);
}

type TaskRecord = {
  id: number;
  title: string;
  severity: string;
  status: string;
  service: string;
  done: boolean;
  dueAt: Date | null;
  webhookUrl: string | null;
};

async function enqueueReminder(task: TaskRecord) {
  if (!task.dueAt || task.done || task.status === "RESOLVED") return;
  const delayMs = Math.max(0, task.dueAt.getTime() - Date.now());
  const log = await prisma.jobLog.create({
    data: {
      taskId: task.id,
      type: "REMINDER",
      status: "QUEUED",
      detail: `SLA escalation at ${task.dueAt.toISOString()}`,
    },
  });
  await reminderQueue.add(
    "send-reminder",
    { taskId: task.id, title: task.title, severity: task.severity, service: task.service, logId: log.id },
    { delay: delayMs }
  );
}

async function enqueueWebhook(task: TaskRecord, event: "created" | "updated" | "test") {
  if (!task.webhookUrl) return null;
  const log = await prisma.jobLog.create({
    data: {
      taskId: task.id,
      type: "WEBHOOK",
      status: "QUEUED",
      detail: `${event} -> ${task.webhookUrl}`,
    },
  });
  await webhookQueue.add("send-webhook", {
    taskId: task.id,
    title: task.title,
    severity: task.severity,
    status: task.status,
    service: task.service,
    done: task.done,
    event,
    webhookUrl: task.webhookUrl,
    logId: log.id,
  });
  return log;
}

const app = express();
app.use(helmet());
app.use(cors({ exposedHeaders: ["X-Cache"] }));
app.use(express.json());

app.use((req, res, next) => {
  res.on("finish", () => {
    const route = req.route?.path ?? req.path;
    httpRequestsTotal.inc({ method: req.method, route, status: String(res.statusCode) });
  });
  next();
});

app.get("/health", async (_req, res) => {
  const checks: { postgres: string; redis: string } = { postgres: "ok", redis: "ok" };
  let healthy = true;

  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    checks.postgres = "error";
    healthy = false;
  }

  try {
    const pong = await redis.ping();
    if (pong !== "PONG") throw new Error("unexpected");
  } catch {
    checks.redis = "error";
    healthy = false;
  }

  res.status(healthy ? 200 : 503).json({ status: healthy ? "ok" : "degraded", checks });
});

app.get("/metrics", async (_req, res) => {
  res.set("Content-Type", client.register.contentType);
  res.end(await client.register.metrics());
});

app.get("/telemetry", async (_req, res) => {
  const [remCounts, hookCounts, tasks, recentJobs] = await Promise.all([
    reminderQueue.getJobCounts("waiting", "active", "delayed", "completed", "failed"),
    webhookQueue.getJobCounts("waiting", "active", "delayed", "completed", "failed"),
    prisma.task.findMany({ select: { status: true, severity: true, done: true } }),
    prisma.jobLog.findMany({ select: { status: true }, orderBy: { createdAt: "desc" }, take: 50 }),
  ]);

  const openTasks = tasks.filter((t: { status: string; severity: string; done: boolean }) => t.status !== "RESOLVED" && !t.done);
  const p1Open = openTasks.filter((t: { severity: string }) => t.severity === "P1").length;
  const completedJobs = recentJobs.filter((j: { status: string }) => j.status === "COMPLETED").length;
  const finishedJobs = recentJobs.filter((j: { status: string }) => j.status === "COMPLETED" || j.status === "FAILED").length;

  res.json({
    incidents: {
      total: tasks.length,
      open: openTasks.length,
      p1Open,
      resolved: tasks.length - openTasks.length,
    },
    queues: {
      reminders: remCounts,
      webhooks: hookCounts,
      depth:
        (remCounts.waiting ?? 0) +
        (remCounts.delayed ?? 0) +
        (remCounts.active ?? 0) +
        (hookCounts.waiting ?? 0) +
        (hookCounts.delayed ?? 0) +
        (hookCounts.active ?? 0),
    },
    deliverySuccessRate: finishedJobs > 0 ? Math.round((completedJobs / finishedJobs) * 100) : 100,
  });
});

app.get("/tasks", async (_req, res) => {
  const cached = await redis.get(CACHE_KEY).catch(() => null);
  if (cached) {
    res.setHeader("X-Cache", "HIT");
    res.json(JSON.parse(cached));
    return;
  }

  const tasks = await prisma.task.findMany({ orderBy: { createdAt: "desc" } });
  await redis.set(CACHE_KEY, JSON.stringify(tasks), "EX", CACHE_TTL_SEC).catch(() => undefined);
  res.setHeader("X-Cache", "MISS");
  res.json(tasks);
});

app.post("/tasks", async (req, res) => {
  const parsed = createTaskSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  const status = parsed.data.status ?? "OPEN";
  const task = await prisma.task.create({
    data: {
      title: parsed.data.title,
      description: parsed.data.description ?? null,
      severity: parsed.data.severity ?? "P2",
      status,
      service: parsed.data.service ?? "api",
      done: status === "RESOLVED",
      dueAt: parsed.data.dueAt ? new Date(parsed.data.dueAt) : null,
      webhookUrl: parsed.data.webhookUrl ?? null,
    },
  });

  await invalidateCache();
  await Promise.all([enqueueReminder(task), enqueueWebhook(task, "created")]);
  res.status(201).json(task);
});

app.patch("/tasks/:id", async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(404).json({ error: "Not found" });
    return;
  }

  const parsed = updateTaskSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten() });
    return;
  }

  const nextStatus =
    parsed.data.status ?? (parsed.data.done === true ? "RESOLVED" : parsed.data.done === false ? "OPEN" : undefined);
  const nextDone =
    nextStatus !== undefined ? nextStatus === "RESOLVED" : parsed.data.done;

  try {
    const task = await prisma.task.update({
      where: { id },
      data: {
        ...(parsed.data.title !== undefined ? { title: parsed.data.title } : {}),
        ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}),
        ...(parsed.data.severity !== undefined ? { severity: parsed.data.severity } : {}),
        ...(parsed.data.service !== undefined ? { service: parsed.data.service } : {}),
        ...(parsed.data.webhookUrl !== undefined ? { webhookUrl: parsed.data.webhookUrl } : {}),
        ...(nextStatus !== undefined ? { status: nextStatus } : {}),
        ...(nextDone !== undefined ? { done: nextDone } : {}),
        ...(parsed.data.dueAt !== undefined
          ? { dueAt: parsed.data.dueAt ? new Date(parsed.data.dueAt) : null }
          : {}),
      },
    });
    await invalidateCache();
    await enqueueWebhook(task, "updated");
    if (parsed.data.dueAt) {
      await enqueueReminder(task);
    }
    res.json(task);
  } catch (e) {
    if (isNotFound(e)) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    throw e;
  }
});

app.post("/tasks/:id/test-webhook", async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const task = await prisma.task.findUnique({ where: { id } });
  if (!task) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  if (!task.webhookUrl) {
    res.status(400).json({ error: "Incident has no webhook URL configured" });
    return;
  }
  const log = await enqueueWebhook(task, "test");
  res.status(202).json(log);
});

app.delete("/tasks/:id", async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(404).json({ error: "Not found" });
    return;
  }

  try {
    await prisma.task.delete({ where: { id } });
    await invalidateCache();
    res.status(204).send();
  } catch (e) {
    if (isNotFound(e)) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    throw e;
  }
});

app.get("/jobs", async (_req, res) => {
  const jobs = await prisma.jobLog.findMany({
    orderBy: { createdAt: "desc" },
    take: 30,
  });
  res.json(jobs);
});

app.post("/jobs/:id/retry", async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  const jobLog = await prisma.jobLog.findUnique({ where: { id } });
  if (!jobLog || !jobLog.taskId) {
    res.status(404).json({ error: "Job or associated incident not found" });
    return;
  }
  const task = await prisma.task.findUnique({ where: { id: jobLog.taskId } });
  if (!task || !task.webhookUrl) {
    res.status(400).json({ error: "Incident or webhook URL no longer exists" });
    return;
  }
  const newLog = await enqueueWebhook(task, "test");
  res.status(202).json(newLog);
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Nexora API listening on port ${PORT}`);
});
