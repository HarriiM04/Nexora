"use client";

import { useCallback, useEffect, useState } from "react";

type Task = { id: number; title: string; description: string | null; done: boolean };

export default function Home() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/tasks");
    if (res.ok) setTasks(await res.json());
    else setError("Failed to load tasks");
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
      body: JSON.stringify({ title, description: description || null }),
    });
    if (!res.ok) return setError("Could not save task");
    setTitle("");
    setDescription("");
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
  }

  return (
    <main>
      <h1>Big Boss Tasks Season 20</h1>
      <form onSubmit={submit}>
        <input placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} required />
        <textarea placeholder="Description (optional)" value={description} onChange={(e) => setDescription(e.target.value)} />
        <div className="actions">
          <button type="submit">{editingId ? "Update" : "Add"}</button>
          {editingId && (
            <button type="button" className="secondary" onClick={() => { setEditingId(null); setTitle(""); setDescription(""); }}>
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
            </div>
            <div className="actions">
              <button className="secondary" onClick={() => startEdit(t)}>Edit</button>
              <button className="danger" onClick={() => remove(t.id)}>Delete</button>
            </div>
          </li>
        ))}
        {tasks.length === 0 && <li>No tasks yet.</li>}
      </ul>
    </main>
  );
}
