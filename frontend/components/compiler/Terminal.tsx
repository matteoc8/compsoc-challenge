"use client";
// The compiler page's terminal: a small shell over the session's files (see runCommand in
// CompilerIDE). Programs run on the judge, so their input comes from the INPUT tab or `< file`.

import { useEffect, useRef, useState } from "react";

export type LineKind = "cmd" | "out" | "err" | "info" | "ok" | "warn";
export interface TermLine {
  id: number;
  kind: LineKind;
  text: string;
}

const COLORS: Record<LineKind, string> = {
  cmd: "text-white",
  out: "text-ink-200",
  err: "text-fail",
  info: "text-ink-400",
  ok: "text-pass",
  warn: "text-accent",
};

export const PROMPT = "compsoc:~/session$";

export function Terminal({
  lines,
  busy,
  files,
  onCommand,
}: {
  lines: TermLine[];
  busy: boolean;
  files: string[];
  onCommand: (cmd: string) => void;
}) {
  const [input, setInput] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [pos, setPos] = useState<number | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [lines, busy]);

  const submit = () => {
    const cmd = input;
    setInput("");
    setPos(null);
    if (cmd.trim())
      setHistory((h) =>
        h[h.length - 1] === cmd ? h : [...h, cmd].slice(-100),
      );
    onCommand(cmd);
  };

  const complete = () => {
    // Tab completes the last word to a file name
    const m = /(\S*)$/.exec(input);
    const word = m ? m[1] : "";
    const hits = files.filter((f) =>
      f.toLowerCase().startsWith(word.toLowerCase()),
    );
    if (hits.length === 1)
      setInput(input.slice(0, input.length - word.length) + hits[0] + " ");
    else if (hits.length > 1) {
      let common = hits[0];
      for (const h of hits)
        while (!h.toLowerCase().startsWith(common.toLowerCase()))
          common = common.slice(0, -1);
      if (common.length > word.length)
        setInput(input.slice(0, input.length - word.length) + common);
    }
  };

  return (
    <div
      className="h-full overflow-y-auto bg-ink-900 px-3 py-2 font-mono text-[13px] leading-5"
      onClick={() => {
        if (!window.getSelection()?.toString()) field.current?.focus();
      }}
    >
      {lines.map((l) => (
        <div
          key={l.id}
          className={`whitespace-pre-wrap break-words ${COLORS[l.kind]}`}
        >
          {l.kind === "cmd" ? (
            <>
              <span className="text-pass">{PROMPT}</span> {l.text}
            </>
          ) : (
            l.text || " "
          )}
        </div>
      ))}
      {busy && (
        <div className="animate-pulse text-ink-400">Running on the judge…</div>
      )}
      {/* stays mounted while a program runs, so the prompt keeps the keyboard focus */}
      <div className={`flex items-center gap-2 ${busy ? "opacity-0" : ""}`}>
        <span className="shrink-0 text-pass">{PROMPT}</span>
        <input
          ref={field}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (busy && e.key === "Enter") return e.preventDefault();
            if (e.key === "Enter") submit();
            else if (e.key === "Tab") {
              e.preventDefault();
              complete();
            } else if (e.key === "ArrowUp" && history.length) {
              e.preventDefault();
              const p =
                pos === null ? history.length - 1 : Math.max(0, pos - 1);
              setPos(p);
              setInput(history[p]);
            } else if (e.key === "ArrowDown" && pos !== null) {
              e.preventDefault();
              const p = pos + 1;
              if (p >= history.length) {
                setPos(null);
                setInput("");
              } else {
                setPos(p);
                setInput(history[p]);
              }
            } else if (e.key === "l" && e.ctrlKey) {
              e.preventDefault();
              onCommand("clear");
            }
          }}
          className="min-w-0 flex-1 bg-transparent text-white caret-accent outline-none"
          spellCheck={false}
          autoComplete="off"
          aria-label="Terminal command"
        />
      </div>
      <div ref={bottom} />
    </div>
  );
}
