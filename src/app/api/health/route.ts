import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getApiUrl, proxyToApi } from "@/lib/apiProxy";

export const dynamic = "force-dynamic";

export async function GET() {
  if (getApiUrl()) {
    return proxyToApi("/health");
  }
  try {
    await prisma.$queryRaw`SELECT 1`;
    return NextResponse.json({ status: "ok" });
  } catch {
    return NextResponse.json({ status: "db_error" }, { status: 503 });
  }
}
