"use client";
// A notice on the problem of the week page (e.g. "Advent of Code takes priority"): the admin's
// message, an optional form (full name, school email and year as usual, plus the admin's own
// fields), and the points the admin enters by hand, with when they were last updated.

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Markdown } from "@/components/ui/Markdown";
import { Rank } from "@/components/ui/Rank";
import { api, ApiError } from "@/lib/api";
import { fmtPoints } from "@/lib/format";
import { YEAR_GROUPS, yearLabel, type YearGroup } from "@/lib/years";

export interface Notice {
  id: string;
  title: string;
  message_md: string;
  pauses_weekly: boolean;
  form_fields: { label: string; required: boolean }[] | null;
  points_enabled: boolean;
  point_parts: { label: string; points: number }[];
  starts_at: string;
  ends_at: string | null;
  points_updated_at: string | null;
  standings?: { rank: number; name: string; year_group: string | null; points: number; counts: number[] }[];
}

interface Identity {
  name: string;
  email: string;
  year_group?: YearGroup | null;
}

function loadIdentity(): Identity {
  try {
    return JSON.parse(localStorage.getItem("potw_identity") || "") as Identity;
  } catch {
    return { name: "", email: "" };
  }
}

function saveIdentity(v: Identity) {
  try {
    localStorage.setItem("potw_identity", JSON.stringify(v));
  } catch {
    /* private mode */
  }
}

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function NoticeStandings({ notice }: { notice: Notice }) {
  const rows = notice.standings ?? [];
  const parts = notice.point_parts;
  if (!rows.length) return <p className="rounded-md bg-ink-900 p-3 text-sm text-ink-400">No points yet.</p>;
  return (
    <div className="overflow-x-auto rounded-lg ring-1 ring-ink-600">
      <table className="w-full text-sm">
        <thead className="bg-ink-700 text-left text-xs text-ink-300">
          <tr>
            <th className="px-3 py-2">#</th>
            <th className="px-2">Name</th>
            {parts.map((p) => (
              <th key={p.label} className="px-2 text-right">
                {p.label}
              </th>
            ))}
            <th className="px-3 text-right">Points</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-ink-700 bg-ink-800">
              <td className="px-3 py-1.5">
                <Rank rank={r.rank} />
              </td>
              <td className="px-2 text-white">{r.name}</td>
              {parts.map((p, k) => (
                <td key={p.label} className="px-2 text-right tabular-nums text-ink-200">
                  {r.counts[k] ?? 0}
                </td>
              ))}
              <td className="px-3 text-right font-bold tabular-nums text-white">{fmtPoints(r.points)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function WeeklyNotice({ notice, domain }: { notice: Notice; domain?: string | null }) {
  const fields = notice.form_fields ?? [];
  const [form, setForm] = useState<Identity>({ name: "", email: "" });
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const checkMine = useCallback(
    (email: string) => {
      if (!fields.length || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return;
      api<{ responded: boolean }>(`/weekly/notices/${notice.id}/mine?email=${encodeURIComponent(email)}`)
        .then((r) => r.responded && setDone("You've already sent this. Send it again to change your answers."))
        .catch(() => undefined);
    },
    [fields.length, notice.id],
  );

  useEffect(() => {
    const saved = loadIdentity();
    setForm({ name: saved.name ?? "", email: saved.email ?? "", year_group: saved.year_group ?? null });
    checkMine(saved.email ?? "");
  }, [checkMine]);

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const me = await api<Identity>(`/weekly/notices/${notice.id}/respond`, { body: { ...form, answers } });
      saveIdentity({ name: me.name, email: me.email, year_group: me.year_group });
      setDone("Thanks, that's saved. Send it again any time to change your answers.");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const input = "w-full rounded-md border border-ink-600 bg-ink-900 px-3 py-2 text-sm text-white focus:border-round-blue focus:outline-none";
  const ready =
    form.name.trim().split(/\s+/).length >= 2 && form.email.includes("@") && !!form.year_group && fields.every((f) => !f.required || (answers[f.label] ?? "").trim());

  return (
    <section className="space-y-4 rounded-lg bg-ink-800 p-6 ring-1 ring-accent/50">
      <div>
        <div className="flex flex-wrap items-center gap-2 text-xs font-bold uppercase tracking-wide">
          <span className="rounded bg-accent px-2 py-0.5 text-black">{notice.pauses_weekly ? "Problem of the week is paused" : "Notice"}</span>
        </div>
        <h1 className="mt-2 font-stage text-4xl font-black text-white">{notice.title}</h1>
      </div>
      {notice.message_md.trim() && <Markdown className="text-ink-200">{notice.message_md}</Markdown>}

      {fields.length > 0 && (
        <form
          className="space-y-3 rounded-lg bg-ink-900/60 p-4 ring-1 ring-ink-600"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready && !busy) void send();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
            <label className="block text-sm font-semibold text-white">
              Full name
              <input className={`${input} mt-1`} value={form.name} maxLength={60} autoComplete="name" onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </label>
            <label className="block text-sm font-semibold text-white">
              School email <span className="font-normal text-ink-400">(never shown)</span>
              <input
                className={`${input} mt-1`}
                type="email"
                value={form.email}
                maxLength={200}
                autoComplete="email"
                placeholder={domain ? `you@${domain}` : undefined}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                onBlur={(e) => checkMine(e.target.value)}
              />
            </label>
            <label className="block text-sm font-semibold text-white">
              Year
              <select className={`${input} mt-1`} value={form.year_group ?? ""} onChange={(e) => setForm({ ...form, year_group: (e.target.value || null) as YearGroup | null })}>
                <option value="">Choose…</option>
                {YEAR_GROUPS.map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map((f) => (
              <label key={f.label} className="block text-sm font-semibold text-white">
                {f.label}
                {!f.required && <span className="font-normal text-ink-400"> (optional)</span>}
                <input className={`${input} mt-1`} value={answers[f.label] ?? ""} maxLength={200} onChange={(e) => setAnswers({ ...answers, [f.label]: e.target.value })} />
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={!ready || busy}>
              {busy ? "Sending…" : "Send"}
            </Button>
            {form.year_group && form.name && <span className="text-xs text-ink-400">as {form.name} ({yearLabel(form.year_group)})</span>}
          </div>
          {error && <p className="text-sm text-fail">{error}</p>}
          {done && !error && <p className="text-sm text-pass">{done}</p>}
        </form>
      )}

      {notice.points_enabled && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <h2 className="font-stage text-xl font-black text-white">{notice.title} points</h2>
            <span className="text-xs text-ink-400">{notice.points_updated_at ? `Last updated ${when(notice.points_updated_at)}` : "Not updated yet"}</span>
          </div>
          {notice.point_parts.length > 0 && (
            <p className="text-xs text-ink-400">{notice.point_parts.map((p) => `${p.label}: ${fmtPoints(p.points)} points each`).join(" · ")}. These count on the school leaderboard.</p>
          )}
          <NoticeStandings notice={notice} />
          <Link href="/weekly/leaderboard" className="inline-block text-sm text-round-blue hover:underline">
            School leaderboard →
          </Link>
        </div>
      )}
    </section>
  );
}
