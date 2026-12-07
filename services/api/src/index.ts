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

const createTaskSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(200),
  description: z.string().trim().max(2000).nullish(),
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

async function enqueueTaskJobs(task: {
  id: number;
  title: string;
  done: boolean;
  dueAt: Date | null;
  webhookUrl: string | null;
}, event: "created" | "updated") {
  if (task.dueAt && !task.done) {
    const delayMs = Math.max(0, task.dueAt.getTime() - Date.now());
    const log = await prisma.jobLog.create({
      data: {
        taskId: task.id,
        type: "REMINDER",
        status: "QUEUED",
        detail: `Scheduled for ${task.dueAt.toISOString()}`,
      },
    });
    await reminderQueue.add(
      "send-reminder",
      { taskId: task.id, title: task.title, logId: log.id },
      { delay: delayMs }
    );
  }

  if (task.webhookUrl) {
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
      done: task.done,
      event,
      webhookUrl: task.webhookUrl,
      logId: log.id,
    });
  }
}

const app = express();
app.use(helmet());
app.use(cors());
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

  const task = await prisma.task.create({
    data: {
      title: parsed.data.title,
      description: parsed.data.description ?? null,
      dueAt: parsed.data.dueAt ? new Date(parsed.data.dueAt) : null,
      webhookUrl: parsed.data.webhookUrl ?? null,
    },
  });

  await invalidateCache();
  await enqueueTaskJobs(task, "created");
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

  try {
    const task = await prisma.task.update({
      where: { id },
      data: {
        ...parsed.data,
        ...(parsed.data.dueAt !== undefined
          ? { dueAt: parsed.data.dueAt ? new Date(parsed.data.dueAt) : null }
          : {}),
      },
    });
    await invalidateCache();
    await enqueueTaskJobs(task, "updated");
    res.json(task);
  } catch (e) {
    if (isNotFound(e)) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    throw e;
  }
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
    take: 25,
  });
  res.json(jobs);
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Nexora API listening on port ${PORT}`);
});
