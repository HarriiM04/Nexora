import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { updateTaskSchema } from "@/lib/validation";
import { getApiUrl, proxyToApi } from "@/lib/apiProxy";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

function parseId(id: string) {
  const n = Number(id);
  return Number.isInteger(n) && n > 0 ? n : null;
}

const notFound = () => NextResponse.json({ error: "Not found" }, { status: 404 });
const isNotFound = (e: unknown): boolean =>
  typeof e === "object" && e !== null && "code" in e && (e as { code?: unknown }).code === "P2025";

export async function GET(_req: Request, { params }: Ctx) {
  const id = parseId((await params).id);
  if (!id) return notFound();
  if (getApiUrl()) return proxyToApi(`/tasks/${id}`);
  const task = await prisma.task.findUnique({ where: { id } });
  return task ? NextResponse.json(task) : notFound();
}

export async function PATCH(req: Request, { params }: Ctx) {
  const id = parseId((await params).id);
  if (!id) return notFound();
  const body = await req.json().catch(() => null);
  if (getApiUrl()) {
    return proxyToApi(`/tasks/${id}`, { method: "PATCH", body: JSON.stringify(body) });
  }
  const parsed = updateTaskSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const nextStatus =
    parsed.data.status ?? (parsed.data.done === true ? "RESOLVED" : parsed.data.done === false ? "OPEN" : undefined);
  const nextDone = nextStatus !== undefined ? nextStatus === "RESOLVED" : parsed.data.done;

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
    return NextResponse.json(task);
  } catch (e) {
    if (isNotFound(e)) return notFound();
    throw e;
  }
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const id = parseId((await params).id);
  if (!id) return notFound();
  if (getApiUrl()) return proxyToApi(`/tasks/${id}`, { method: "DELETE" });
  try {
    await prisma.task.delete({ where: { id } });
    return new NextResponse(null, { status: 204 });
  } catch (e) {
    if (isNotFound(e)) return notFound();
    throw e;
  }
}
