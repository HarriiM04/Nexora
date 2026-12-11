"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  Check,
  Clock,
  Layers,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Server,
  ShieldAlert,
  Trash2,
  Webhook,
  X,
} from "lucide-react";

type Incident = {
  id: number;
  title: string;
  description: string | null;
  done: boolean;
  severity: "P1" | "P2" | "P3" | string;
  status: "OPEN" | "INVESTIGATING" | "MITIGATED" | "RESOLVED" | string;
  service: string;
  dueAt: string | null;
  webhookUrl: string | null;
  createdAt: string;
};

type JobLog = {
  id: number;
  taskId: number | null;
  type: string;
  status: string;
  detail: string | null;
  httpStatus: number | null;
  durationMs: number | null;
  signature: string | null;
  attempts: number;
  createdAt: string;
};

type Health = {
  status: string;
  checks?: { postgres: string; redis: string };
};

type Telemetry = {
  incidents: { total: number; open: number; p1Open: number; resolved: number };
  queues: {
    reminders: Record<string, number>;
    webhooks: Record<string, number>;
    depth: number;
  };
  deliverySuccessRate: number;
};

const SERVICES = ["api", "web", "worker", "postgres", "redis", "nginx"] as const;
const STATUS_LABELS: Record<string, string> = {
  OPEN: "Open",
  INVESTIGATING: "Investigating",
  MITIGATED: "Mitigated",
  RESOLVED: "Resolved",
};

export default function Home() {
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [jobs, setJobs] = useState<JobLog[]>([]);
  const [health, setHealth] = useState<Health | null>(null);
  const [telemetry, setTelemetry] = useState<Telemetry | null>(null);
  const [cacheHeader, setCacheHeader] = useState<string>("-");

  const [viewFilter, setViewFilter] = useState<"open" | "all" | "resolved">("all");
  const [serviceFilter, setServiceFilter] = useState<string>("all");
  const [composerOpen, setComposerOpen] = useState(false);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [severity, setSeverity] = useState<"P1" | "P2" | "P3">("P2");
  const [status, setStatus] = useState<"OPEN" | "INVESTIGATING" | "MITIGATED" | "RESOLVED">("OPEN");
  const [service, setService] = useState<string>("api");
  const [dueAt, setDueAt] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const [tRes, jRes, hRes, mRes] = await Promise.all([
      fetch("/api/tasks"),
      fetch("/api/jobs"),
      fetch("/api/health"),
      fetch("/api/telemetry"),
    ]);

    if (tRes.ok) {
      setCacheHeader(tRes.headers.get("X-Cache") ?? "DIRECT");
      setIncidents(await tRes.json());
    } else {
      setError("Failed to load incidents");
    }

    if (jRes.ok) setJobs(await jRes.json());
    if (hRes.ok) setHealth(await hRes.json());
    if (mRes.ok) setTelemetry(await mRes.json());
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const serviceCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const item of incidents) {
      counts[item.service] = (counts[item.service] ?? 0) + 1;
    }
    return counts;
  }, [incidents]);

  const filteredIncidents = useMemo(() => {
    return incidents.filter((item) => {
      const isResolved = item.status === "RESOLVED" || item.done;
      if (viewFilter === "open" && isResolved) return false;
      if (viewFilter === "resolved" && !isResolved) return false;
      if (serviceFilter !== "all" && item.service !== serviceFilter) return false;
      return true;
    });
  }, [incidents, viewFilter, serviceFilter]);

  function resetForm() {
    setEditingId(null);
    setTitle("");
    setDescription("");
    setSeverity("P2");
    setStatus("OPEN");
    setService("api");
    setDueAt("");
    setWebhookUrl("");
    setError("");
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch(editingId ? `/api/tasks/${editingId}` : "/api/tasks", {
      method: editingId ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title,
        description: description || null,
        severity,
        status,
        service,
        dueAt: dueAt ? new Date(dueAt).toISOString() : null,
        webhookUrl: webhookUrl.trim() || null,
      }),
    });
    if (!res.ok) {
      setError("Could not save incident. Check fields and webhook URL.");
      return;
    }
    resetForm();
    setComposerOpen(false);
    load();
  }

  async function updateStatus(item: Incident, nextStatus: "OPEN" | "MITIGATED" | "RESOLVED") {
    await fetch(`/api/tasks/${item.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: nextStatus, done: nextStatus === "RESOLVED" }),
    });
    load();
  }

  async function testWebhook(id: number) {
    setError("");
    const res = await fetch(`/api/tasks/${id}/test-webhook`, { method: "POST" });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? "Webhook dispatch requires API + Redis stack");
      return;
    }
    setTimeout(load, 400);
  }

  async function retryJob(jobId: number) {
    setError("");
    const res = await fetch(`/api/jobs/${jobId}/retry`, { method: "POST" });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? "Could not retry delivery");
      return;
    }
    setTimeout(load, 400);
  }

  async function remove(id: number) {
    if (!confirm("Delete this incident record?")) return;
    await fetch(`/api/tasks/${id}`, { method: "DELETE" });
    load();
  }

  function startEdit(item: Incident) {
    setEditingId(item.id);
    setTitle(item.title);
    setDescription(item.description ?? "");
    setSeverity((item.severity as "P1" | "P2" | "P3") ?? "P2");
    setStatus((item.status as "OPEN" | "INVESTIGATING" | "MITIGATED" | "RESOLVED") ?? "OPEN");
    setService(item.service ?? "api");
    setDueAt(item.dueAt ? new Date(item.dueAt).toISOString().slice(0, 16) : "");
    setWebhookUrl(item.webhookUrl ?? "");
    setComposerOpen(true);
  }

  const pgOk = health?.status === "ok" && (health.checks?.postgres ?? "ok") === "ok";
  const redisStatus = health?.checks?.redis ?? "local";
  const redisOk = redisStatus === "ok";

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-name">
            <span className={`dot ${pgOk ? "ok" : "warn"}`} />
            <span>Nexora</span>
          </div>
          <span className="brand-env mono">ops</span>
        </div>

        <nav className="nav-section" aria-label="Views">
          <div className="nav-label">Incidents</div>
          <button
            type="button"
            className={`nav-item ${viewFilter === "all" ? "active" : ""}`}
            onClick={() => setViewFilter("all")}
          >
            <span className="nav-item-left">
              <Layers className="nav-icon" strokeWidth={1.5} />
              <span>All incidents</span>
            </span>
            <span className="nav-count mono">{incidents.length}</span>
          </button>
          <button
            type="button"
            className={`nav-item ${viewFilter === "open" ? "active" : ""}`}
            onClick={() => setViewFilter("open")}
          >
            <span className="nav-item-left">
              <ShieldAlert className="nav-icon" strokeWidth={1.5} />
              <span>Active</span>
            </span>
            <span className="nav-count mono">{telemetry?.incidents.open ?? 0}</span>
          </button>
          <button
            type="button"
            className={`nav-item ${viewFilter === "resolved" ? "active" : ""}`}
            onClick={() => setViewFilter("resolved")}
          >
            <span className="nav-item-left">
              <Check className="nav-icon" strokeWidth={1.5} />
              <span>Resolved</span>
            </span>
            <span className="nav-count mono">{telemetry?.incidents.resolved ?? 0}</span>
          </button>
        </nav>

        <nav className="nav-section" aria-label="Services">
          <div className="nav-label">Services</div>
          <button
            type="button"
            className={`nav-item ${serviceFilter === "all" ? "active" : ""}`}
            onClick={() => setServiceFilter("all")}
          >
            <span className="nav-item-left">
              <Server className="nav-icon" strokeWidth={1.5} />
              <span>All services</span>
            </span>
            <span className="nav-count mono">{incidents.length}</span>
          </button>
          {SERVICES.map((svc) => (
            <button
              key={svc}
              type="button"
              className={`nav-item ${serviceFilter === svc ? "active" : ""}`}
              onClick={() => setServiceFilter(svc)}
            >
              <span className="nav-item-left">
                <Activity className="nav-icon" strokeWidth={1.5} />
                <span className="mono">{svc}</span>
              </span>
              <span className="nav-count mono">{serviceCounts[svc] ?? 0}</span>
            </button>
          ))}
        </nav>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <h1 className="topbar-title">Incident response</h1>
          <div className="topbar-right">
            <div className="telemetry-strip mono" aria-label="System telemetry">
              <span className="telemetry-item">
                <span className={`dot ${pgOk ? "ok" : "err"}`} />
                PG {pgOk ? "ok" : "err"}
              </span>
              <span className="telemetry-item">
                <span className={`dot ${redisOk ? "ok" : "muted"}`} />
                Redis {redisStatus}
              </span>
              <span className="telemetry-item">Queue {telemetry?.queues.depth ?? 0}</span>
              <span className="telemetry-item">Cache {cacheHeader}</span>
            </div>
            <button type="button" className="btn btn-secondary" onClick={load}>
              <RefreshCw size={14} strokeWidth={1.5} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                if (composerOpen && editingId) resetForm();
                setComposerOpen(!composerOpen);
              }}
            >
              <Plus size={14} strokeWidth={1.5} />
              <span>Log incident</span>
            </button>
          </div>
        </header>

        <main className="content">
          <section className="stats-grid" aria-label="Operational metrics">
            <div className="stat-card">
              <span className="stat-label">Open incidents</span>
              <span className="stat-value mono">{telemetry?.incidents.open ?? 0}</span>
              <span className="stat-meta mono">
                {telemetry?.incidents.resolved ?? 0} resolved of {telemetry?.incidents.total ?? incidents.length}
              </span>
            </div>
            <div className="stat-card">
              <span className="stat-label">P1 critical</span>
              <span className="stat-value mono">{telemetry?.incidents.p1Open ?? 0}</span>
              <span className="stat-meta">Active high-severity alerts</span>
            </div>
            <div className="stat-card">
              <span className="stat-label">Queue depth</span>
              <span className="stat-value mono">{telemetry?.queues.depth ?? 0}</span>
              <span className="stat-meta mono">
                {(telemetry?.queues.reminders.delayed ?? 0)} scheduled SLA timers
              </span>
            </div>
            <div className="stat-card">
              <span className="stat-label">Webhook delivery</span>
              <span className="stat-value mono">{telemetry?.deliverySuccessRate ?? 100}%</span>
              <span className="stat-meta">Signed HMAC-SHA256 rate</span>
            </div>
          </section>

          {composerOpen && (
            <form className="composer" onSubmit={submit}>
              <div className="composer-head">
                <h2 className="composer-title">{editingId ? `Edit incident #${editingId}` : "Log new incident"}</h2>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => {
                    resetForm();
                    setComposerOpen(false);
                  }}
                >
                  <X size={14} strokeWidth={1.5} />
                  <span>Close</span>
                </button>
              </div>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="inc-title">Summary</label>
                  <input
                    id="inc-title"
                    placeholder="Checkout API returning 502 responses"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="inc-sev">Severity</label>
                  <select id="inc-sev" value={severity} onChange={(e) => setSeverity(e.target.value as "P1" | "P2" | "P3")}>
                    <option value="P1">P1</option>
                    <option value="P2">P2</option>
                    <option value="P3">P3</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="inc-svc">Service</label>
                  <select id="inc-svc" value={service} onChange={(e) => setService(e.target.value)}>
                    {SERVICES.map((svc) => (
                      <option key={svc} value={svc}>
                        {svc}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="inc-status">Status</label>
                  <select
                    id="inc-status"
                    value={status}
                    onChange={(e) => setStatus(e.target.value as "OPEN" | "INVESTIGATING" | "MITIGATED" | "RESOLVED")}
                  >
                    <option value="OPEN">Open</option>
                    <option value="INVESTIGATING">Investigating</option>
                    <option value="MITIGATED">Mitigated</option>
                    <option value="RESOLVED">Resolved</option>
                  </select>
                </div>
              </div>

              <div className="form-grid-bottom">
                <div className="field">
                  <label htmlFor="inc-desc">Runbook notes</label>
                  <input
                    id="inc-desc"
                    placeholder="Impact scope, rollback commit, or owner"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="inc-due">SLA escalation time</label>
                  <input id="inc-due" type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="inc-hook">Webhook endpoint</label>
                  <input
                    id="inc-hook"
                    type="url"
                    placeholder="https://hooks.slack.com/services/..."
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                  />
                </div>
              </div>

              <div className="form-actions">
                <span className="error-text">{error}</span>
                <div className="actions">
                  <button type="submit" className="btn btn-primary">
                    {editingId ? "Save changes" : "Dispatch incident"}
                  </button>
                </div>
              </div>
            </form>
          )}

          {!composerOpen && error && <div className="error-text">{error}</div>}

          <div className="main-split">
            <section className="panel" aria-label="Incident feed">
              <div className="panel-head">
                <h2 className="panel-title">Incident feed</h2>
                <span className="panel-meta mono">{filteredIncidents.length} shown</span>
              </div>
              <div className="table-head">
                <span>Sev</span>
                <span>Incident</span>
                <span>Service</span>
                <span>Status</span>
                <span style={{ textAlign: "right" }}>Actions</span>
              </div>
              {filteredIncidents.map((item) => {
                const isResolved = item.status === "RESOLVED" || item.done;
                const label = STATUS_LABELS[item.status] ?? (isResolved ? "Resolved" : "Open");
                return (
                  <div key={item.id} className="incident-row">
                    <div>
                      <span className={`sev-tag mono ${item.severity}`}>{item.severity || "P2"}</span>
                    </div>
                    <div className="incident-main">
                      <span className={`incident-title ${isResolved ? "resolved" : ""}`}>{item.title}</span>
                      <span className="incident-sub">
                        {item.description ? item.description : "No runbook notes"}
                        {item.dueAt ? ` · SLA ${new Date(item.dueAt).toLocaleString()}` : ""}
                      </span>
                    </div>
                    <div className="service-cell mono">{item.service || "api"}</div>
                    <div className="status-cell">
                      <span className={`dot ${isResolved ? "ok" : item.severity === "P1" ? "err" : "warn"}`} />
                      <span>{label}</span>
                    </div>
                    <div className="row-actions">
                      {item.webhookUrl && (
                        <button
                          type="button"
                          className="icon-btn"
                          title="Send signed test webhook"
                          onClick={() => testWebhook(item.id)}
                        >
                          <Send size={13} strokeWidth={1.5} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="icon-btn"
                        title={isResolved ? "Reopen incident" : "Resolve incident"}
                        onClick={() => updateStatus(item, isResolved ? "OPEN" : "RESOLVED")}
                      >
                        <Check size={13} strokeWidth={1.5} />
                      </button>
                      <button type="button" className="icon-btn" title="Edit" onClick={() => startEdit(item)}>
                        <Pencil size={13} strokeWidth={1.5} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn danger"
                        title="Delete"
                        onClick={() => remove(item.id)}
                      >
                        <Trash2 size={13} strokeWidth={1.5} />
                      </button>
                    </div>
                  </div>
                );
              })}
              {filteredIncidents.length === 0 && (
                <div className="empty-state">No incidents match the current filter</div>
              )}
            </section>

            <section className="panel" aria-label="Worker delivery log">
              <div className="panel-head">
                <h2 className="panel-title">Worker delivery log</h2>
                <span className="panel-meta mono">BullMQ + HMAC-SHA256</span>
              </div>
              <div className="job-list">
                {jobs.map((job) => {
                  const dotClass =
                    job.status === "COMPLETED" ? "ok" : job.status === "FAILED" ? "err" : "warn";
                  return (
                    <div key={job.id} className="job-row">
                      <div className="job-top">
                        <div className="job-left">
                          <span className={`dot ${dotClass}`} />
                          {job.type === "WEBHOOK" ? (
                            <Webhook size={14} strokeWidth={1.5} color="#85858b" />
                          ) : (
                            <Clock size={14} strokeWidth={1.5} color="#85858b" />
                          )}
                          <span className="job-type mono">{job.type}</span>
                          <span className="mono">#{job.taskId ?? "-"}</span>
                          {job.httpStatus !== null && <span className="mono">HTTP {job.httpStatus}</span>}
                          {job.durationMs !== null && <span className="mono">{job.durationMs}ms</span>}
                        </div>
                        {job.status === "FAILED" && job.type === "WEBHOOK" && (
                          <button type="button" className="icon-btn" onClick={() => retryJob(job.id)}>
                            <RotateCcw size={12} strokeWidth={1.5} />
                            <span>Retry</span>
                          </button>
                        )}
                      </div>
                      <div className="job-meta">
                        <span>{job.detail ?? job.status}</span>
                        <span className="mono">{new Date(job.createdAt).toLocaleTimeString()}</span>
                      </div>
                      {job.signature && (
                        <div className="job-meta mono">
                          <span>Sig {job.signature}...</span>
                          <span>Attempts {job.attempts}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
                {jobs.length === 0 && (
                  <div className="empty-state">
                    No worker deliveries recorded yet. Log an incident with a webhook URL or SLA deadline.
                  </div>
                )}
              </div>
            </section>
          </div>
        </main>
      </div>
    </div>
  );
}
