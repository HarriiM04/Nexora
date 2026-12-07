"use client";

import { useCallback, useEffect, useState } from "react";

type Task = {
  id: number;
  title: string;
  description: string | null;
  done: boolean;
  dueAt: string | null;
  webhookUrl: string | null;
};

type JobLog = {
  id: number;
  taskId: number | null;
  type: string;
  status: string;
  detail: string | null;
  attempts: number;
  createdAt: string;
};

type Health = {
  status: string;
  checks?: { postgres: string; redis: string };
};

export default function Home() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [jobs, setJobs] = useState<JobLog[]>([]);
  const [health, setHealth] = useState<Health | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const [tRes, jRes, hRes] = await Promise.all([
      fetch("/api/tasks"),
      fetch("/api/jobs"),
      fetch("/api/health"),
    ]);
    if (tRes.ok) setTasks(await tRes.json());
    else setError("Failed to load tasks");
    if (jRes.ok) setJobs(await jRes.json());
    if (hRes.ok) setHealth(await hRes.json());
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch(editingId ? `/api/tasks/${editingId}` : "/api/tasks", {
      method: editingId ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title,
        description: description || null,
        dueAt: dueAt ? new Date(dueAt).toISOString() : null,
        webhookUrl: webhookUrl.trim() || null,
      }),
    });
    if (!res.ok) return setError("Could not save task");
    setTitle("");
    setDescription("");
    setDueAt("");
    setWebhookUrl("");
    setEditingId(null);
    load();
  }

  async function toggle(t: Task) {
    await fetch(`/api/tasks/${t.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ done: !t.done }),
    });
    load();
  }

  async function remove(id: number) {
    if (!confirm("Delete this task?")) return;
    await fetch(`/api/tasks/${id}`, { method: "DELETE" });
    load();
  }

  function startEdit(t: Task) {
    setEditingId(t.id);
    setTitle(t.title);
    setDescription(t.description ?? "");
    setDueAt(t.dueAt ? new Date(t.dueAt).toISOString().slice(0, 16) : "");
    setWebhookUrl(t.webhookUrl ?? "");
  }

  return (
    <main>
      <header className="header">
        <h1>Big Boss Tasks Season 20</h1>
        {health && (
          <span className={`badge ${health.status === "ok" ? "ok" : "warn"}`}>
            API: {health.status}
            {health.checks ? ` (PG: ${health.checks.postgres}, Redis: ${health.checks.redis})` : ""}
          </span>
        )}
      </header>

      <form onSubmit={submit}>
        <input placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} required />
        <textarea placeholder="Description (optional)" value={description} onChange={(e) => setDescription(e.target.value)} />
        <div className="row">
          <input
            type="datetime-local"
            aria-label="Reminder time"
            value={dueAt}
            onChange={(e) => setDueAt(e.target.value)}
          />
          <input
            type="url"
            placeholder="Webhook URL (optional, e.g. https://...)"
            value={webhookUrl}
            onChange={(e) => setWebhookUrl(e.target.value)}
          />
        </div>
        <div className="actions">
          <button type="submit">{editingId ? "Update" : "Add"}</button>
          {editingId && (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setEditingId(null);
                setTitle("");
                setDescription("");
                setDueAt("");
                setWebhookUrl("");
              }}
            >
              Cancel
            </button>
          )}
        </div>
        {error && <span className="error">{error}</span>}
      </form>

      <ul>
        {tasks.map((t) => (
          <li key={t.id}>
            <input type="checkbox" checked={t.done} onChange={() => toggle(t)} />
            <div className="body">
              <span className={t.done ? "done" : ""}>{t.title}</span>
              {t.description && <small>{t.description}</small>}
              {t.dueAt && <small>Reminder: {new Date(t.dueAt).toLocaleString()}</small>}
              {t.webhookUrl && <small>Webhook: {t.webhookUrl}</small>}
            </div>
            <div className="actions">
              <button className="secondary" onClick={() => startEdit(t)}>Edit</button>
              <button className="danger" onClick={() => remove(t.id)}>Delete</button>
            </div>
          </li>
        ))}
        {tasks.length === 0 && <li>No tasks yet.</li>}
      </ul>

      <section className="jobs">
        <div className="jobs-header">
          <h2>Background Worker Jobs</h2>
          <button type="button" className="secondary" onClick={load}>Refresh</button>
        </div>
        <ul>
          {jobs.map((j) => (
            <li key={j.id}>
              <div className="body">
                <strong>[{j.type}]</strong> Task #{j.taskId ?? "-"} — <span>{j.status}</span>
                {j.detail && <small>{j.detail}</small>}
              </div>
              <small>{new Date(j.createdAt).toLocaleTimeString()}</small>
            </li>
          ))}
          {jobs.length === 0 && <li>No background jobs queued yet.</li>}
        </ul>
      </section>
    </main>
  );
}
