"use client";
// Notices on the problem of the week page: a message that can pause the problem of the week,
// a form people fill in (e.g. their Advent of Code username), and points entered by hand for an
// outside competition, which count on the school leaderboard.

import { useCallback, useEffect, useState } from "react";
import { AdminNav } from "@/components/admin/AdminNav";
import { NoticeStandings, type Notice } from "@/components/site/WeeklyNotice";
import { Button } from "@/components/ui/Button";
import { Markdown } from "@/components/ui/Markdown";
import { Modal } from "@/components/ui/Modal";
import { api, ApiError } from "@/lib/api";
import { fmtPoints } from "@/lib/format";
import { useAdmin } from "@/lib/admin";
import { yearLabel, type YearGroup } from "@/lib/years";

interface AdminNotice extends Notice {
  active: boolean;
  responses: number;
  created_at: string;
}

interface Row {
  id: number;
  rank: number;
  name: string;
  email: string;
  year_group: string | null;
  points: number;
  counts: number[];
  answers: Record<string, string>;
  points_note: string | null;
  responded: boolean;
}

interface Form {
  id?: string;
  title: string;
  message_md: string;
  active: boolean;
  pauses_weekly: boolean;
  form_enabled: boolean;
  form_fields: { label: string; required: boolean }[];
  points_enabled: boolean;
  point_parts: { label: string; points: string }[];
  starts_at: string; // datetime-local
  ends_at: string;
}

const pad = (n: number) => String(n).padStart(2, "0");
const toLocal = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

function blank(): Form {
  return {
    title: "",
    message_md: "",
    active: true,
    pauses_weekly: true,
    form_enabled: false,
    form_fields: [],
    points_enabled: false,
    point_parts: [],
    starts_at: toLocal(new Date()),
    ends_at: "",
  };
}

/** A starting point for Advent of Code; everything can be changed before saving. */
function adventOfCode(): Form {
  const year = new Date().getFullYear();
  return {
    ...blank(),
    title: `Advent of Code ${year}`,
    message_md:
      "**Advent of Code takes priority** over the problem of the week this month, so the problem of the week is paused until it finishes.\n\n" +
      "Sign up below with your full name and school email as normal, plus the **username you use on the SPS leaderboard**.\n\n" +
      "You get **300 points for each Part 1** and **200 points for each Part 2** you solve, added to the school leaderboard.",
    form_enabled: true,
    form_fields: [{ label: "SPS leaderboard username", required: true }],
    points_enabled: true,
    point_parts: [
      { label: "Part 1", points: "300" },
      { label: "Part 2", points: "200" },
    ],
    starts_at: toLocal(new Date(year, 11, 1, 0, 0)),
    ends_at: toLocal(new Date(year, 11, 26, 0, 0)),
  };
}

function toForm(n: AdminNotice): Form {
  return {
    id: n.id,
    title: n.title,
    message_md: n.message_md,
    active: n.active,
    pauses_weekly: n.pauses_weekly,
    form_enabled: !!n.form_fields,
    form_fields: n.form_fields ?? [],
    points_enabled: n.points_enabled,
    point_parts: n.point_parts.map((p) => ({ label: p.label, points: String(p.points) })),
    starts_at: toLocal(new Date(n.starts_at)),
    ends_at: n.ends_at ? toLocal(new Date(n.ends_at)) : "",
  };
}

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export default function AdminNoticesPage() {
  const me = useAdmin();
  const [notices, setNotices] = useState<AdminNotice[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [preview, setPreview] = useState(false);
  const [view, setView] = useState<(AdminNotice & { rows: Row[] }) | null>(null);
  const [edits, setEdits] = useState<Record<string, { counts: string[]; points: string; note: string }>>({});
  const [adding, setAdding] = useState({ email: "", name: "", counts: [] as string[], points: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<AdminNotice | null>(null);

  const load = useCallback(async () => setNotices(await api<AdminNotice[]>("/notices-admin")), []);
  useEffect(() => {
    if (me) load().catch((e) => setError(e instanceof ApiError ? e.message : "Couldn't load"));
  }, [me, load]);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const openView = async (id: string) => {
    const v = await api<AdminNotice & { rows: Row[] }>(`/notices-admin/${id}/responses`);
    setView(v);
    setEdits({});
    setAdding({ email: "", name: "", counts: v.point_parts.map(() => ""), points: "" });
  };

  const save = () =>
    act(async () => {
      const f = form!;
      const parts = f.point_parts.filter((p) => p.label.trim());
      if (parts.some((p) => !/^\d+$/.test(p.points.trim()))) throw new Error("Points for each part must be a whole number");
      const body = {
        title: f.title,
        message_md: f.message_md,
        active: f.active,
        pauses_weekly: f.pauses_weekly,
        form_enabled: f.form_enabled,
        form_fields: f.form_enabled ? f.form_fields.filter((x) => x.label.trim()) : [],
        points_enabled: f.points_enabled,
        point_parts: parts.map((p) => ({ label: p.label.trim(), points: Number(p.points) })),
        starts_at: f.starts_at ? new Date(f.starts_at).toISOString() : null,
        ends_at: f.ends_at ? new Date(f.ends_at).toISOString() : null,
      };
      const saved = await api<AdminNotice>(f.id ? `/notices-admin/${f.id}` : "/notices-admin", { method: f.id ? "PUT" : "POST", body });
      setForm(null);
      await load();
      if (view?.id === saved.id) await openView(saved.id);
    });

  const toggleActive = (n: AdminNotice) =>
    act(async () => {
      const f = toForm(n);
      await api(`/notices-admin/${n.id}`, {
        method: "PUT",
        body: {
          ...f,
          active: !n.active,
          point_parts: n.point_parts,
          starts_at: n.starts_at,
          ends_at: n.ends_at,
        },
      });
      await load();
    });

  const edit = (r: Row) => edits[r.email] ?? { counts: r.counts.map(String), points: String(r.points), note: r.points_note ?? "" };
  const dirty = Object.keys(edits);

  const saveAll = () =>
    act(async () => {
      for (const email of dirty) {
        const e = edits[email];
        await api(`/notices-admin/${view!.id}/points`, {
          method: "PUT",
          body: { email, counts: e.counts.map((c) => Number(c) || 0), points: Number(e.points) || 0, note: e.note },
        });
      }
      await openView(view!.id);
      await load();
    });

  const addPerson = () =>
    act(async () => {
      await api(`/notices-admin/${view!.id}/points`, {
        method: "PUT",
        body: { email: adding.email, name: adding.name || null, counts: adding.counts.map((c) => Number(c) || 0), points: Number(adding.points) || 0 },
      });
      await openView(view!.id);
      await load();
    });

  if (!me) return null;
  const input = "w-full rounded border border-ink-600 bg-ink-900 px-2 py-1.5 text-sm text-white focus:border-round-blue focus:outline-none";
  const small = "rounded border border-ink-600 bg-ink-900 px-1.5 py-0.5 text-sm text-white";
  const parts = view?.point_parts ?? [];
  const fields = view?.form_fields ?? [];
  const live = (counts: string[]) => counts.reduce((sum, c, k) => sum + (Number(c) || 0) * (parts[k]?.points ?? 0), 0);

  return (
    <main className="mx-auto min-h-full max-w-6xl p-6">
      <AdminNav me={me} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-bold text-white">Notices &amp; outside competitions</h1>
        <Button size="sm" disabled={busy} onClick={() => setForm(blank())}>
          + New notice
        </Button>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => setForm(adventOfCode())}>
          + Advent of Code
        </Button>
        <a href="/weekly" target="_blank" rel="noreferrer" className="text-sm text-round-blue hover:underline">
          Open the public page ↗
        </a>
        <span className="ml-auto max-w-md text-xs text-ink-400">
          A notice shows on the problem of the week page and the home page. It can pause the problem of the week, ask people to sign up, and hold points you enter by hand.
        </span>
      </div>
      {error && (
        <div className="mb-4 rounded-md bg-fail/15 p-3 text-sm text-fail" role="alert">
          {error}
        </div>
      )}

      {form && (
        <section className="mb-6 space-y-4 rounded-lg bg-ink-800 p-4 ring-1 ring-ink-600">
          <h2 className="font-bold text-white">{form.id ? "Edit notice" : "New notice"}</h2>
          <label className="block text-sm text-ink-200">
            Title
            <input className={`${input} mt-1`} value={form.title} maxLength={120} placeholder="Advent of Code" onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </label>
          <div>
            <div className="flex items-center justify-between text-sm text-ink-200">
              <span>
                Message <span className="text-xs text-ink-400">(Markdown: **bold**, *italic*, [links](https://…), lists)</span>
              </span>
              <button className="text-xs text-round-blue hover:underline" onClick={() => setPreview(!preview)}>
                {preview ? "Edit" : "Preview"}
              </button>
            </div>
            {preview ? (
              <div className="mt-1 rounded border border-ink-600 bg-ink-900 p-3">
                <Markdown className="text-ink-200">{form.message_md || "*Nothing yet*"}</Markdown>
              </div>
            ) : (
              <textarea className={`${input} mt-1 h-36 font-mono`} value={form.message_md} maxLength={5000} onChange={(e) => setForm({ ...form, message_md: e.target.value })} />
            )}
          </div>
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-ink-200">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
              Show it on the site now
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={form.pauses_weekly} onChange={(e) => setForm({ ...form, pauses_weekly: e.target.checked })} />
              Pause the problem of the week while it&apos;s shown
            </label>
          </div>

          <fieldset className="space-y-2 rounded border border-ink-600 p-3">
            <label className="flex items-center gap-2 text-sm font-semibold text-white">
              <input
                type="checkbox"
                checked={form.form_enabled}
                onChange={(e) => setForm({ ...form, form_enabled: e.target.checked, form_fields: e.target.checked && !form.form_fields.length ? [{ label: "", required: true }] : form.form_fields })}
              />
              Sign-up form
            </label>
            {form.form_enabled && (
              <>
                <p className="text-xs text-ink-400">People always give their full name, school email and year, as for the problem of the week. Add the extra things you need:</p>
                {form.form_fields.map((f, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <input
                      className={`${input} max-w-md`}
                      value={f.label}
                      maxLength={80}
                      placeholder="SPS leaderboard username"
                      onChange={(e) => setForm({ ...form, form_fields: form.form_fields.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)) })}
                    />
                    <label className="flex items-center gap-1 text-xs text-ink-300">
                      <input
                        type="checkbox"
                        checked={f.required}
                        onChange={(e) => setForm({ ...form, form_fields: form.form_fields.map((x, k) => (k === i ? { ...x, required: e.target.checked } : x)) })}
                      />
                      required
                    </label>
                    <Button size="sm" variant="ghost" onClick={() => setForm({ ...form, form_fields: form.form_fields.filter((_, k) => k !== i) })} aria-label="Remove field">
                      ✕
                    </Button>
                  </div>
                ))}
                <Button size="sm" variant="secondary" disabled={form.form_fields.length >= 8} onClick={() => setForm({ ...form, form_fields: [...form.form_fields, { label: "", required: true }] })}>
                  + Field
                </Button>
              </>
            )}
          </fieldset>

          <fieldset className="space-y-2 rounded border border-ink-600 p-3">
            <label className="flex items-center gap-2 text-sm font-semibold text-white">
              <input type="checkbox" checked={form.points_enabled} onChange={(e) => setForm({ ...form, points_enabled: e.target.checked })} />
              Points (entered by hand, shown publicly and counted on the school leaderboard)
            </label>
            {form.points_enabled && (
              <>
                <p className="text-xs text-ink-400">
                  Optional parts: you enter how many of each someone has done and their points are worked out (e.g. Part 1 = 300, Part 2 = 200). With no parts you type
                  each person&apos;s points directly.
                </p>
                {form.point_parts.map((p, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <input
                      className={`${input} w-48`}
                      value={p.label}
                      maxLength={40}
                      placeholder="Part 1"
                      onChange={(e) => setForm({ ...form, point_parts: form.point_parts.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)) })}
                    />
                    <input
                      type="number"
                      min={0}
                      className={`${input} w-28`}
                      value={p.points}
                      onChange={(e) => setForm({ ...form, point_parts: form.point_parts.map((x, k) => (k === i ? { ...x, points: e.target.value } : x)) })}
                    />
                    <span className="text-xs text-ink-400">points each</span>
                    <Button size="sm" variant="ghost" onClick={() => setForm({ ...form, point_parts: form.point_parts.filter((_, k) => k !== i) })} aria-label="Remove part">
                      ✕
                    </Button>
                  </div>
                ))}
                <Button size="sm" variant="secondary" disabled={form.point_parts.length >= 10} onClick={() => setForm({ ...form, point_parts: [...form.point_parts, { label: "", points: "" }] })}>
                  + Part
                </Button>
                <div className="flex flex-wrap gap-3 pt-2">
                  <label className="block text-sm text-ink-200">
                    Runs from
                    <input type="datetime-local" className={`${input} mt-1`} value={form.starts_at} onChange={(e) => setForm({ ...form, starts_at: e.target.value })} />
                  </label>
                  <label className="block text-sm text-ink-200">
                    Until <span className="text-ink-400">(optional)</span>
                    <input type="datetime-local" className={`${input} mt-1`} value={form.ends_at} onChange={(e) => setForm({ ...form, ends_at: e.target.value })} />
                  </label>
                </div>
                <p className="text-xs text-ink-400">The points count in the school leaderboard&apos;s week, month and year views that overlap these dates.</p>
              </>
            )}
          </fieldset>

          <div className="flex gap-2">
            <Button size="sm" disabled={busy || !form.title.trim()} onClick={save}>
              Save
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setForm(null)}>
              Cancel
            </Button>
          </div>
        </section>
      )}

      <div className="overflow-hidden rounded-lg ring-1 ring-ink-600">
        {notices.map((n) => (
          <div key={n.id} className="flex flex-wrap items-center gap-3 border-b border-ink-700 bg-ink-800 px-4 py-3 last:border-0">
            <span className={`rounded px-2 py-0.5 text-xs font-bold ${n.active ? "bg-pass/20 text-pass" : "bg-ink-600 text-ink-300"}`}>{n.active ? "Showing" : "Off"}</span>
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-white">{n.title}</div>
              <div className="text-xs text-ink-400">
                {[
                  n.pauses_weekly && "pauses the problem of the week",
                  n.form_fields && `sign-up form (${n.responses} signed up)`,
                  n.points_enabled && `points${n.points_updated_at ? `, last updated ${when(n.points_updated_at)}` : ""}`,
                ]
                  .filter(Boolean)
                  .join(" · ") || "message only"}
              </div>
            </div>
            <Button size="sm" variant={n.active ? "secondary" : "success"} disabled={busy} onClick={() => toggleActive(n)}>
              {n.active ? "Turn off" : "Show"}
            </Button>
            {(n.form_fields || n.points_enabled) && (
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => act(() => openView(n.id))}>
                People &amp; points
              </Button>
            )}
            <Button size="sm" variant="secondary" onClick={() => setForm(toForm(n))}>
              Edit
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(n)} aria-label={`Delete ${n.title}`}>
              ✕
            </Button>
          </div>
        ))}
        {!notices.length && <p className="bg-ink-800 p-4 text-sm text-ink-400">No notices yet.</p>}
      </div>

      {view && (
        <section className="mt-6 space-y-4 rounded-lg bg-ink-800 p-4 ring-1 ring-ink-600">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-bold text-white">{view.title}: people &amp; points</h2>
            <span className="text-xs text-ink-400">{view.points_updated_at ? `Points last updated ${when(view.points_updated_at)}` : "No points entered yet"}</span>
            <div className="ml-auto flex gap-2">
              {view.points_enabled && (
                <Button size="sm" disabled={busy || !dirty.length} onClick={saveAll}>
                  Save changes{dirty.length ? ` (${dirty.length})` : ""}
                </Button>
              )}
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => act(() => openView(view.id))}>
                Refresh
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setView(null)}>
                Close
              </Button>
            </div>
          </div>
          {view.points_enabled && (
            <p className="text-xs text-ink-400">
              {parts.length
                ? `Enter how many of each part people have done: ${parts.map((p) => `${p.label} = ${fmtPoints(p.points)}`).join(", ")}.`
                : "Type each person's points."}{" "}
              Saving updates the public &quot;last updated&quot; time.
            </p>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-ink-400">
                <tr>
                  <th className="py-1">Name</th>
                  <th>Email</th>
                  <th>Year</th>
                  {fields.map((f) => (
                    <th key={f.label}>{f.label}</th>
                  ))}
                  {view.points_enabled && parts.map((p) => <th key={p.label}>{p.label}</th>)}
                  {view.points_enabled && <th className="text-right">Points</th>}
                  {view.points_enabled && <th>Note (admins only)</th>}
                  <th />
                </tr>
              </thead>
              <tbody>
                {view.rows.map((r) => {
                  const e = edit(r);
                  const set = (patch: Partial<typeof e>) => setEdits({ ...edits, [r.email]: { ...e, ...patch } });
                  return (
                    <tr key={r.email} className={`border-t border-ink-700 ${edits[r.email] ? "bg-round-yellow/5" : ""}`}>
                      <td className="py-1 text-white">
                        {r.name}
                        {!r.responded && <span className="ml-1 text-xs text-ink-400">(added by hand)</span>}
                      </td>
                      <td>
                        <a href={`mailto:${r.email}`} className="text-round-blue hover:underline">
                          {r.email}
                        </a>
                      </td>
                      <td className="text-ink-300">{yearLabel(r.year_group as YearGroup | null)}</td>
                      {fields.map((f) => (
                        <td key={f.label} className="font-mono text-xs text-ink-100">
                          {r.answers[f.label] ?? <span className="text-ink-500">–</span>}
                        </td>
                      ))}
                      {view.points_enabled &&
                        parts.map((p, k) => (
                          <td key={p.label}>
                            <input
                              type="number"
                              min={0}
                              className={`${small} w-16 text-right`}
                              value={e.counts[k] ?? "0"}
                              aria-label={`${p.label} for ${r.name}`}
                              onChange={(ev) => set({ counts: parts.map((_, j) => (j === k ? ev.target.value : (e.counts[j] ?? "0"))) })}
                            />
                          </td>
                        ))}
                      {view.points_enabled && (
                        <td className="text-right font-bold tabular-nums text-white">
                          {parts.length ? (
                            fmtPoints(live(e.counts))
                          ) : (
                            <input type="number" min={0} className={`${small} w-24 text-right`} value={e.points} aria-label={`Points for ${r.name}`} onChange={(ev) => set({ points: ev.target.value })} />
                          )}
                        </td>
                      )}
                      {view.points_enabled && (
                        <td>
                          <input className={`${small} w-40`} value={e.note} maxLength={200} onChange={(ev) => set({ note: ev.target.value })} />
                        </td>
                      )}
                      <td className="text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Remove ${r.name}`}
                          onClick={() =>
                            act(async () => {
                              await api(`/notices-admin/${view.id}/responses/${r.id}`, { method: "DELETE" });
                              await openView(view.id);
                              await load();
                            })
                          }
                        >
                          ✕
                        </Button>
                      </td>
                    </tr>
                  );
                })}
                {!view.rows.length && (
                  <tr>
                    <td colSpan={20} className="py-3 text-ink-400">
                      Nobody yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {view.points_enabled && (
            <div className="flex flex-wrap items-end gap-2 rounded bg-ink-900 p-3 text-sm">
              <span className="w-full text-xs font-semibold text-ink-300">Add someone who hasn&apos;t signed up</span>
              <input className={`${small} w-56`} placeholder="school email" value={adding.email} onChange={(e) => setAdding({ ...adding, email: e.target.value })} />
              <input className={`${small} w-44`} placeholder="full name (if new to the site)" value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} />
              {parts.length
                ? parts.map((p, k) => (
                    <input
                      key={p.label}
                      type="number"
                      min={0}
                      className={`${small} w-20`}
                      placeholder={p.label}
                      value={adding.counts[k] ?? ""}
                      onChange={(e) => setAdding({ ...adding, counts: parts.map((_, j) => (j === k ? e.target.value : (adding.counts[j] ?? ""))) })}
                    />
                  ))
                : <input type="number" min={0} className={`${small} w-24`} placeholder="points" value={adding.points} onChange={(e) => setAdding({ ...adding, points: e.target.value })} />}
              <Button size="sm" disabled={busy || !adding.email.includes("@")} onClick={addPerson}>
                Add
              </Button>
            </div>
          )}
          {view.points_enabled && (
            <details>
              <summary className="cursor-pointer text-xs text-ink-400">What the public sees</summary>
              <div className="mt-2">
                <NoticeStandings notice={view} />
              </div>
            </details>
          )}
        </section>
      )}

      <Modal
        open={!!confirmDelete}
        title={`Delete "${confirmDelete?.title}"?`}
        onClose={() => setConfirmDelete(null)}
        danger
        confirmLabel="Delete"
        onConfirm={() => {
          const n = confirmDelete!;
          setConfirmDelete(null);
          void act(async () => {
            await api(`/notices-admin/${n.id}`, { method: "DELETE" });
            if (view?.id === n.id) setView(null);
            await load();
          });
        }}
      >
        Its sign-ups and points go too, including from the school leaderboard. To just hide it, use Turn off instead.
      </Modal>
    </main>
  );
}
