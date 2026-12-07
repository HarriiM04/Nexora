import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getApiUrl, proxyToApi } from "@/lib/apiProxy";

export const dynamic = "force-dynamic";

export async function GET() {
  if (getApiUrl()) {
    return proxyToApi("/jobs");
  }
  const jobs = await prisma.jobLog.findMany({
    orderBy: { createdAt: "desc" },
    take: 25,
  });
  return NextResponse.json(jobs);
}
