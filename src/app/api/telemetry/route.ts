import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getApiUrl, proxyToApi } from "@/lib/apiProxy";

export const dynamic = "force-dynamic";

export async function GET() {
  if (getApiUrl()) {
    return proxyToApi("/telemetry");
  }
  const [tasks, recentJobs] = await Promise.all([
    prisma.task.findMany({ select: { status: true, severity: true, done: true } }),
    prisma.jobLog.findMany({ select: { status: true }, orderBy: { createdAt: "desc" }, take: 50 }),
  ]);
  const openTasks = tasks.filter((t: { status: string; severity: string; done: boolean }) => t.status !== "RESOLVED" && !t.done);
  const p1Open = openTasks.filter((t: { severity: string }) => t.severity === "P1").length;
  const completedJobs = recentJobs.filter((j: { status: string }) => j.status === "COMPLETED").length;
  const finishedJobs = recentJobs.filter((j: { status: string }) => j.status === "COMPLETED" || j.status === "FAILED").length;

  return NextResponse.json({
    incidents: {
      total: tasks.length,
      open: openTasks.length,
      p1Open,
      resolved: tasks.length - openTasks.length,
    },
    queues: {
      reminders: { waiting: 0, active: 0, delayed: 0, completed: 0, failed: 0 },
      webhooks: { waiting: 0, active: 0, delayed: 0, completed: 0, failed: 0 },
      depth: 0,
    },
    deliverySuccessRate: finishedJobs > 0 ? Math.round((completedJobs / finishedJobs) * 100) : 100,
  });
}
