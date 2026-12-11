import { NextResponse } from "next/server";
import { getApiUrl, proxyToApi } from "@/lib/apiProxy";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(_req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (getApiUrl()) {
    return proxyToApi(`/tasks/${id}/test-webhook`, { method: "POST" });
  }
  return NextResponse.json(
    { error: "Background worker queue requires API_URL + Redis/Worker stack" },
    { status: 503 }
  );
}
