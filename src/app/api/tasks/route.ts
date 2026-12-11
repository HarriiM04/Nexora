import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { createTaskSchema } from "@/lib/validation";
import { getApiUrl, proxyToApi } from "@/lib/apiProxy";

export const dynamic = "force-dynamic";

export async function GET() {
  if (getApiUrl()) {
    return proxyToApi("/tasks");
  }
  const tasks = await prisma.task.findMany({ orderBy: { createdAt: "desc" } });
  return NextResponse.json(tasks, { headers: { "X-Cache": "DIRECT" } });
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (getApiUrl()) {
    return proxyToApi("/tasks", { method: "POST", body: JSON.stringify(body) });
  }
  const parsed = createTaskSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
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
  return NextResponse.json(task, { status: 201 });
}
