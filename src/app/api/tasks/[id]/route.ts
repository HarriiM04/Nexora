import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { updateTaskSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

function parseId(id: string) {
  const n = Number(id);
  return Number.isInteger(n) && n > 0 ? n : null;
}

const notFound = () => NextResponse.json({ error: "Not found" }, { status: 404 });
const isNotFound = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2025";

// READ (one)
export async function GET(_req: Request, { params }: Ctx) {
  const id = parseId((await params).id);
  if (!id) return notFound();
  const task = await prisma.task.findUnique({ where: { id } });
  return task ? NextResponse.json(task) : notFound();
}

// UPDATE
export async function PATCH(req: Request, { params }: Ctx) {
  const id = parseId((await params).id);
  if (!id) return notFound();
  const parsed = updateTaskSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  try {
    const task = await prisma.task.update({ where: { id }, data: parsed.data });
    return NextResponse.json(task);
  } catch (e) {
    if (isNotFound(e)) return notFound();
    throw e;
  }
}

// DELETE
export async function DELETE(_req: Request, { params }: Ctx) {
  const id = parseId((await params).id);
  if (!id) return notFound();
  try {
    await prisma.task.delete({ where: { id } });
    return new NextResponse(null, { status: 204 });
  } catch (e) {
    if (isNotFound(e)) return notFound();
    throw e;
  }
}
