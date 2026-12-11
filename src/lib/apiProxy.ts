import { NextResponse } from "next/server";

export function getApiUrl(): string | null {
  const raw = process.env.API_URL?.trim();
  if (!raw) return null;
  const parsed = new URL(raw);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  return parsed.toString().replace(/\/$/, "");
}

export async function proxyToApi(path: string, init?: RequestInit): Promise<NextResponse> {
  const base = getApiUrl();
  if (!base) {
    return NextResponse.json({ error: "API_URL not configured" }, { status: 503 });
  }
  const target = `${base}${path.startsWith("/") ? path : `/${path}`}`;
  const res = await fetch(target, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    cache: "no-store",
  });
  if (res.status === 204) {
    return new NextResponse(null, { status: 204 });
  }
  const data = await res.json().catch(() => ({}));
  const nextRes = NextResponse.json(data, { status: res.status });
  const xCache = res.headers.get("X-Cache");
  if (xCache) {
    nextRes.headers.set("X-Cache", xCache);
  }
  return nextRes;
}
