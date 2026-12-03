"use client";
// The compiler page: a VS Code-style editor (Monaco), a file explorer, and a terminal. Files
// live only in this tab's memory, so refreshing starts a new session. Programs run on Judge0.

import Editor, { loader, type BeforeMount, type OnMount } from "@monaco-editor/react";
import type * as Monaco from "monaco-editor";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Panel, PanelGroup, PanelResizeHandle, type ImperativePanelHandle } from "react-resizable-panels";
import { api, ApiError } from "@/lib/api";
import {
  COMPLETIONS,
  LANGS,
  MAX_FILE_BYTES,
  MAX_FILES,
  fileIcon,
  monacoLanguage,
  nameProblem,
  parseProblems,
  renameMain,
  runnableLang,
  type LangInfo,
  type LanguagesResponse,
  type Problem,
  type RunResponse,
} from "@/lib/compiler";
import { onRoslynStatus, registerCSharpRoslyn } from "@/lib/csharp-roslyn";
import { memberCompletions, registerLangIntellisense } from "@/lib/lang-intellisense";
import { formatPython, lintPython, preloadRuff } from "@/lib/ruff";
import { PROMPT, Terminal, type LineKind, type TermLine } from "./Terminal";

// Monaco is served from this site (scripts/copy-monaco.mjs). Its web workers need a full URL.
loader.config({ paths: { vs: typeof window === "undefined" ? "/monaco/vs" : `${window.location.origin}/monaco/vs` } });

interface SessionFile {
  name: string;
  content: string;
}

type PanelTab = "terminal" | "input" | "problems";

const uri = (m: typeof Monaco, name: string) => m.Uri.parse(`file:///${name}`);

const RUNNERS = new Set([
  "python", "python3", "py", "node", "nodejs", "ts-node", "tsc", "deno", "java", "javac", "gcc", "g++", "cc", "c++", "clang", "clang++",
  "go", "rustc", "cargo", "kotlinc", "kotlin", "dotnet", "csc", "mcs", "mono", "make",
]);

const HELP = `Programs run on the CompSoc judge, so this is a small shell over your session files.

  run [file] [< input]   run a file (default: the one that's open). Input comes from the
                         INPUT tab, or from a file with  < input.txt
  python main.py, g++ main.cpp, java Main, node main.js, go run main.go …  also run
  ls                     list files            cat <file>       show a file
  touch <file>           new empty file        new <file>       new file with a starter program
  open <file>            open in the editor    mv <old> <new>   rename
  rm <file>              delete                echo <text> [> file]
  langs                  languages and versions
  clear                  clear the terminal (Ctrl+L)

Keys: Ctrl+Enter or F5 runs the open file. Tab completes file names; ↑ ↓ go through history.
Files stay until you refresh or close the page.`;

let setupDone = false;
// Go to Definition into another file: the page sets this to open that file's tab.
let openInEditor: (name: string, selection?: Monaco.IRange | Monaco.IPosition) => boolean = () => false;
let lineId = 0;

/** Things Monaco needs once per page: theme, TypeScript settings, autocomplete, Python formatting. */
function setupMonaco(m: typeof Monaco) {
  if (setupDone) return;
  setupDone = true;
  m.editor.defineTheme("compsoc", {
    base: "vs-dark",
    inherit: true,
    rules: [],
    colors: {
      "editor.background": "#0f1117",
      "editor.lineHighlightBackground": "#1e233080",
      "editorLineNumber.foreground": "#3a4358",
      "editorLineNumber.activeForeground": "#c9d0de",
      "editorCursor.foreground": "#F6B73C",
      "editor.selectionBackground": "#3226A0aa",
      "editor.inactiveSelectionBackground": "#3226A055",
      "editorIndentGuide.background1": "#1e2330",
      "editorWidget.background": "#161a23",
      "editorSuggestWidget.background": "#161a23",
      "editorSuggestWidget.selectedBackground": "#2a3142",
      "minimap.background": "#0f1117",
      "scrollbarSlider.background": "#2a314288",
      "editorError.foreground": "#ff5c5c",
      "editorWarning.foreground": "#f0b429",
      "editorOverviewRuler.errorForeground": "#ff5c5c",
    },
  });

  const ts = m.languages.typescript;
  const opts: Monaco.languages.typescript.CompilerOptions = {
    target: ts.ScriptTarget.ES2019,
    module: ts.ModuleKind.CommonJS,
    moduleResolution: ts.ModuleResolutionKind.NodeJs,
    allowNonTsExtensions: true,
    allowJs: true,
    esModuleInterop: true,
    noEmit: true,
  };
  ts.typescriptDefaults.setCompilerOptions(opts);
  ts.javascriptDefaults.setCompilerOptions({ ...opts, checkJs: false });
  // Each .js file is its own script on the judge; don't flag names that clash between files.
  ts.javascriptDefaults.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false });
  ts.typescriptDefaults.setEagerModelSync(true);
  ts.javascriptDefaults.setEagerModelSync(true);

  // Keywords, library names, snippets and the names in your files, for languages without a
  // TypeScript-style language service.
  for (const lang of LANGS) {
    const data = COMPLETIONS[lang.key];
    if (!data) continue;
    if (lang.key === "csharp") {
      registerCSharpRoslyn(m, data); // Roslyn, with the built-in engine as a fallback
      continue;
    }
    m.languages.registerCompletionItemProvider(lang.monaco, {
      triggerCharacters: [".", ":", ">"],
      provideCompletionItems(model, position) {
        // after "." / "::" / "->": the members of whatever's in front (lib/lang-intellisense.ts)
        const members = memberCompletions(m, model, position);
        if (members) return { suggestions: members };
        const word = model.getWordUntilPosition(position);
        const range = new m.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
        const K = m.languages.CompletionItemKind;
        const seen = new Set<string>();
        const items: Monaco.languages.CompletionItem[] = [];
        const push = (label: string, kind: Monaco.languages.CompletionItemKind, detail: string, sort: string) => {
          if (seen.has(label) || label === word.word) return;
          seen.add(label);
          items.push({ label, kind, insertText: label, range, detail, sortText: sort + label });
        };
        for (const [label, body, detail] of data.snippets) {
          items.push({
            label,
            kind: K.Snippet,
            insertText: body,
            insertTextRules: m.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            range,
            detail,
            documentation: body.replace(/\$\{\d+:([^}]*)\}/g, "$1").replace(/\$\d/g, ""),
            sortText: "3" + label,
          });
        }
        // names already in your files of this language come first
        for (const other of m.editor.getModels()) {
          if (other.getLanguageId() !== model.getLanguageId()) continue;
          for (const w of other.getValue().match(/[A-Za-z_][A-Za-z0-9_]{2,}/g) ?? []) push(w, K.Variable, "in your files", "0");
        }
        data.keywords.forEach((k) => push(k, K.Keyword, "keyword", "1"));
        data.builtins.forEach((b) => push(b, K.Function, lang.label, "2"));
        return { suggestions: items };
      },
    });
  }

  registerLangIntellisense(m); // parameter hints and hovers for Python, Java, C++, C, Go, Rust, Kotlin

  m.languages.registerDocumentFormattingEditProvider("python", {
    async provideDocumentFormattingEdits(model) {
      const r = await formatPython(model.getValue());
      return r.ok && r.code !== undefined ? [{ range: model.getFullModelRange(), text: r.code }] : [];
    },
  });

  m.editor.registerEditorOpener({
    openCodeEditor(_source, resource, selection) {
      return resource.scheme === "file" && openInEditor(resource.path.replace(/^\//, ""), selection);
    },
  });

  if (typeof document !== "undefined" && document.fonts) document.fonts.ready.then(() => m.editor.remeasureFonts());
}

function uniqueName(base: string, taken: string[]): string {
  if (!taken.some((t) => t.toLowerCase() === base.toLowerCase())) return base;
  const dot = base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot) : "";
  for (let i = 2; ; i++) {
    const n = `${stem}${i}${ext}`;
    if (!taken.some((t) => t.toLowerCase() === n.toLowerCase())) return n;
  }
}

function fmtMemory(kb: number | null) {
  if (kb == null) return null;
  return kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`;
}

function FileBadge({ name }: { name: string }) {
  const { color, badge } = fileIcon(name);
  return (
    <span className="inline-flex w-6 shrink-0 justify-center font-mono text-[10px] font-bold" style={{ color }}>
      {badge}
    </span>
  );
}

const START = LANGS[0];

export function CompilerIDE() {
  const [files, setFiles] = useState<SessionFile[]>([{ name: START.defaultName, content: START.template(START.defaultName) }]);
  const [open, setOpen] = useState<string[]>([START.defaultName]);
  const [active, setActive] = useState<string>(START.defaultName);
  const [stdin, setStdin] = useState("World\n");
  const [panel, setPanel] = useState<PanelTab>("terminal");
  const [lines, setLines] = useState<TermLine[]>(() => [
    { id: ++lineId, kind: "info", text: "Welcome to the CompSoc compiler. Type  help  for commands, or press Run (Ctrl+Enter)." },
    { id: ++lineId, kind: "warn", text: "Your files are kept only until you refresh or close this page. Download anything you want to keep." },
  ]);
  const [running, setRunning] = useState(false);
  const [runProblems, setRunProblems] = useState<Problem[]>([]);
  const [lintProblems, setLintProblems] = useState<Record<string, Problem[]>>({});
  const [markers, setMarkers] = useState<Problem[]>([]); // every error/warning in the editor (Problems panel)
  const [roslyn, setRoslyn] = useState<boolean | null>(null);
  const [server, setServer] = useState<LanguagesResponse | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const [creating, setCreating] = useState<string | null>(null); // the new-file name being typed
  const [renaming, setRenaming] = useState<{ from: string; to: string } | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [monacoReady, setMonacoReady] = useState(false);
  const [touched, setTouched] = useState(false);

  const monacoRef = useRef<typeof Monaco | null>(null);
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const explorerRef = useRef<ImperativePanelHandle>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const filesRef = useRef(files);
  filesRef.current = files;
  const runRef = useRef<(name?: string, stdinFile?: string) => void>(() => {});
  const linted = useRef<Record<string, string>>({});
  const watched = useRef(new WeakSet<Monaco.editor.ITextModel>());
  const nameDone = useRef(false); // the name box was just submitted: ignore its blur

  const names = useMemo(() => files.map((f) => f.name), [files]);
  const activeFile = files.find((f) => f.name === active) ?? null;
  const activeLang = activeFile ? runnableLang(activeFile.name) : null;
  const versionOf = useCallback((l: LangInfo) => server?.languages.find((s) => s.key === l.key), [server]);

  const print = useCallback((kind: LineKind, text: string) => {
    const add = text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n").map((t) => ({ id: ++lineId, kind, text: t }));
    setLines((ls) => [...ls, ...add].slice(-3000));
  }, []);

  // ------------------------------------------------------------------ server languages
  useEffect(() => {
    api<LanguagesResponse>("/compiler/languages")
      .then(setServer)
      .catch((e) => setServerError(e instanceof ApiError ? e.message : "Can't reach the server"));
    preloadRuff();
  }, []);

  useEffect(() => {
    const m = monacoRef.current;
    if (!m || !server?.node_types) return;
    const ts = m.languages.typescript;
    const d1 = ts.typescriptDefaults.addExtraLib(server.node_types, "file:///node_modules/@types/node-globals/index.d.ts");
    const d2 = ts.javascriptDefaults.addExtraLib(server.node_types, "file:///node_modules/@types/node-globals/index.d.ts");
    return () => {
      d1.dispose();
      d2.dispose();
    };
  }, [server, monacoReady]);

  // Leaving the page loses the files: ask first once something's been changed.
  useEffect(() => {
    if (!touched) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [touched]);

  // ------------------------------------------------------------------ models ↔ files
  // Every file has a Monaco model (so TypeScript sees imports between files); the React state
  // is the source of truth, and models catch up with changes made from the terminal.
  useEffect(() => {
    const m = monacoRef.current;
    if (!m) return;
    const want = new Set(names);
    for (const model of m.editor.getModels()) {
      const n = model.uri.path.replace(/^\//, "");
      if (model.uri.scheme === "file" && !n.startsWith("node_modules/") && !want.has(n)) model.dispose();
    }
    for (const f of files) {
      const u = uri(m, f.name);
      let model = m.editor.getModel(u);
      if (!model) model = m.editor.createModel(f.content, monacoLanguage(f.name), u);
      else if (model.getValue() !== f.content) model.setValue(f.content);
      if (!watched.current.has(model)) {
        // edits made by Monaco itself (Rename across files) go back into the files
        watched.current.add(model);
        const mdl = model;
        mdl.onDidChangeContent(() => {
          const name = mdl.uri.path.replace(/^\//, "");
          const cur = filesRef.current.find((x) => x.name === name);
          if (cur && cur.content !== mdl.getValue()) {
            const text = mdl.getValue();
            setFiles((fs) => fs.map((x) => (x.name === name ? { ...x, content: text } : x)));
            setTouched(true);
          }
        });
      }
    }
  }, [files, names, monacoReady]);

  useEffect(() => onRoslynStatus(setRoslyn), []);

  // Python errors as you type (Ruff, in a worker), across every .py file
  useEffect(() => {
    const t = setTimeout(async () => {
      const m = monacoRef.current;
      const next: Record<string, Problem[]> = {};
      for (const f of filesRef.current) {
        if (!f.name.endsWith(".py")) continue;
        if (linted.current[f.name] === f.content && lintProblems[f.name]) {
          next[f.name] = lintProblems[f.name];
          continue;
        }
        const found = await lintPython(f.content);
        if (!found) return; // Ruff unavailable
        linted.current[f.name] = f.content;
        next[f.name] = found.map((d) => ({ file: f.name, line: d.start.row, column: d.start.column, severity: d.severity, message: `${d.message} (${d.code})` }));
        const model = m?.editor.getModel(uri(m, f.name));
        if (m && model) {
          m.editor.setModelMarkers(
            model,
            "ruff",
            found.map((d) => ({
              startLineNumber: d.start.row,
              startColumn: d.start.column,
              endLineNumber: d.end.row,
              endColumn: Math.max(d.end.column, d.start.row === d.end.row ? d.start.column + 1 : d.end.column),
              message: d.message,
              code: d.code,
              source: "Ruff",
              severity: d.severity === "error" ? m.MarkerSeverity.Error : m.MarkerSeverity.Warning,
            })),
          );
        }
      }
      setLintProblems(next);
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files, monacoReady]);

  const showRunProblems = useCallback((problems: Problem[]) => {
    const m = monacoRef.current;
    setRunProblems(problems);
    if (!m) return;
    for (const model of m.editor.getModels()) m.editor.setModelMarkers(model, "run", []);
    const byFile = new Map<string, Problem[]>();
    problems.forEach((p) => byFile.set(p.file, [...(byFile.get(p.file) ?? []), p]));
    byFile.forEach((ps, file) => {
      const model = m.editor.getModel(uri(m, file));
      if (!model) return;
      m.editor.setModelMarkers(
        model,
        "run",
        ps.map((p) => {
          const line = Math.min(p.line, model.getLineCount());
          return {
            startLineNumber: line,
            startColumn: p.column,
            endLineNumber: line,
            endColumn: model.getLineMaxColumn(line),
            message: p.message,
            source: "judge",
            severity: p.severity === "error" ? m.MarkerSeverity.Error : m.MarkerSeverity.Warning,
          };
        }),
      );
    });
  }, []);

  // ------------------------------------------------------------------ file operations
  const openFile = useCallback((name: string) => {
    setOpen((o) => (o.includes(name) ? o : [...o, name]));
    setActive(name);
  }, []);

  const closeTab = (name: string) => {
    setOpen((o) => {
      const i = o.indexOf(name);
      const next = o.filter((n) => n !== name);
      if (active === name) setActive(next[Math.min(i, next.length - 1)] ?? "");
      return next;
    });
  };

  const createFile = useCallback(
    (name: string, content?: string, quiet = false): string | null => {
      const cur = filesRef.current.map((f) => f.name);
      if (cur.length >= MAX_FILES) return `A session can have at most ${MAX_FILES} files`;
      const problem = nameProblem(name, cur);
      if (problem) return problem;
      const lang = runnableLang(name);
      const body = content ?? (lang ? lang.template(name) : "");
      setFiles((fs) => [...fs, { name, content: body }]);
      setTouched(true);
      if (!quiet) openFile(name);
      return null;
    },
    [openFile],
  );

  const deleteFile = useCallback((name: string) => {
    setFiles((fs) => fs.filter((f) => f.name !== name));
    setOpen((o) => o.filter((n) => n !== name));
    setActive((a) => (a === name ? (filesRef.current.find((f) => f.name !== name)?.name ?? "") : a));
    setRunProblems((ps) => ps.filter((p) => p.file !== name));
    setTouched(true);
  }, []);

  const renameFile = useCallback((from: string, to: string): string | null => {
    if (from === to) return null;
    const problem = nameProblem(
      to,
      filesRef.current.map((f) => f.name),
      from,
    );
    if (problem) return problem;
    setFiles((fs) => fs.map((f) => (f.name === from ? { ...f, name: to } : f)));
    setOpen((o) => o.map((n) => (n === from ? to : n)));
    setActive((a) => (a === from ? to : a));
    setTouched(true);
    return null;
  }, []);

  const writeFile = useCallback((name: string, content: string) => {
    setFiles((fs) => fs.map((f) => (f.name === name ? { ...f, content } : f)));
    setTouched(true);
  }, []);

  const download = (f: SessionFile) => {
    const url = URL.createObjectURL(new Blob([f.content], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = f.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const upload = async (list: File[]) => {
    for (const file of list) {
      if (file.size > MAX_FILE_BYTES) {
        print("err", `${file.name} is too large (200 KB at most per file)`);
        continue;
      }
      const name = uniqueName(
        file.name.replace(/[^A-Za-z0-9_.-]/g, "_").replace(/^[.-]+/, ""),
        filesRef.current.map((f) => f.name),
      );
      const err = createFile(name, await file.text());
      print(err ? "err" : "info", err ? `${file.name}: ${err}` : `Uploaded ${name}`);
    }
  };

  const newProgram = (lang: LangInfo) => {
    let name = uniqueName(lang.defaultName, filesRef.current.map((f) => f.name));
    if (lang.key === "java" && name !== "Main.java") name = uniqueName("Program.java", filesRef.current.map((f) => f.name));
    createFile(name);
  };

  // ------------------------------------------------------------------ running
  const run = useCallback(
    async (name?: string, stdinFile?: string) => {
      if (running) return;
      const fs = filesRef.current;
      // the file asked for, else the open one, else the first program in the session
      let entry = name ?? (active && runnableLang(active) ? active : fs.find((f) => runnableLang(f.name))?.name);
      setPanel("terminal");
      if (!entry) {
        print("err", "There's nothing to run. Make a program file first, e.g.  new main.py");
        return;
      }
      if (!fs.some((f) => f.name === entry)) {
        print("err", `No such file: ${entry}`);
        return;
      }
      const lang = runnableLang(entry);
      if (!lang) {
        print("err", `${entry} isn't a program in a language the compiler runs. Type  langs  to see them.`);
        return;
      }
      if (server && !server.enabled) {
        print("err", "The compiler is switched off right now.");
        return;
      }
      const s = server?.languages.find((l) => l.key === lang.key);
      if (s && !s.available) {
        print(
          "err",
          server?.judge === "local"
            ? `${lang.label} can't run on this computer's test judge (run_local.py), which only has ${server.languages.filter((l) => l.available).map((l) => l.label).join(", ")}. On the real site, Judge0 runs all ten languages.`
            : `${lang.label} isn't available on this server.`,
        );
        return;
      }
      let input = stdin;
      if (stdinFile) {
        const f = fs.find((x) => x.name === stdinFile);
        if (!f) {
          print("err", `No such file: ${stdinFile}`);
          return;
        }
        input = f.content;
      }
      const compiled = !["python", "javascript"].includes(lang.key);
      const inputNote = stdinFile ? `input from ${stdinFile}` : input.trim() ? `input from the INPUT tab (${input.replace(/\n$/, "").split("\n").length} lines)` : "no input";
      print("info", `${compiled ? "Compiling and running" : "Running"} ${entry} with ${s?.version ?? lang.label} · ${inputNote}`);
      setRunning(true);
      try {
        const r = await api<RunResponse>("/compiler/run", { body: { entry, stdin: input, files: fs } });
        const tidy = (t: string) => renameMain(t, r.main_file, entry!);
        const compileOut = tidy(r.compile_output).trimEnd();
        const stderr = tidy(r.stderr).trimEnd();
        if (compileOut) print(r.status_id === 6 ? "err" : "warn", compileOut);
        if (r.stdout) print("out", r.stdout);
        if (r.stdout_truncated) print("warn", "… output cut off (64 KB at most)");
        if (stderr) print("err", stderr);
        const bits = [r.status];
        if (r.time_ms != null && r.status_id !== 6) bits.push(`${r.time_ms} ms`);
        const mem = fmtMemory(r.memory_kb);
        if (mem && r.status_id !== 6) bits.push(mem);
        if (r.exit_code != null && r.status_id !== 6) bits.push(`exit code ${r.exit_code}`);
        if (!r.ok && r.status_id === 5) bits.push("the limit is 5 s of CPU time");
        print(r.ok ? "ok" : "err", `── ${bits.join(" · ")}`);
        const problems = parseProblems(`${compileOut}\n${stderr}`, fs.map((f) => f.name));
        showRunProblems(problems);
        if (problems.length && !r.ok) print("info", `${problems.length} problem${problems.length > 1 ? "s" : ""} marked in the editor (PROBLEMS tab)`);
      } catch (e) {
        print("err", e instanceof ApiError ? e.message : "Couldn't run the program");
      } finally {
        setRunning(false);
      }
    },
    [running, active, stdin, server, print, showRunProblems],
  );
  runRef.current = run;

  // Ctrl+Enter / F5 outside the editor too
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === "Enter" && (e.ctrlKey || e.metaKey)) || e.key === "F5") {
        e.preventDefault();
        runRef.current();
      } else if (e.key === "s" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        setFlash("Saved for this session. Download files to keep them after a refresh.");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 3500);
    return () => clearTimeout(t);
  }, [flash]);

  // ------------------------------------------------------------------ the terminal's commands
  const runCommand = (raw: string) => {
    print("cmd", raw);
    const line = raw.trim();
    if (!line) return;
    const fs = filesRef.current;
    const has = (n: string) => fs.some((f) => f.name === n);
    const echo = /^echo\s+(.*?)(?:\s*(>>?)\s*(\S+))?$/.exec(line);
    if (echo) {
      const text = echo[1].replace(/^(["'])(.*)\1$/, "$2");
      if (!echo[2]) return print("out", text);
      const target = echo[3];
      if (has(target)) {
        const old = fs.find((f) => f.name === target)!.content;
        writeFile(target, echo[2] === ">>" ? old + text + "\n" : text + "\n");
      } else {
        const err = createFile(target, text + "\n", true);
        if (err) print("err", err);
      }
      return;
    }
    let redirect: string | undefined;
    const lt = /\s*<\s*(\S+)\s*$/.exec(line);
    const body = lt ? line.slice(0, lt.index) : line;
    if (lt) redirect = lt[1];
    const [cmd, ...args] = body.split(/\s+/);
    const c = cmd.toLowerCase();
    const need = (n: number, usage: string) => {
      if (args.length < n) {
        print("err", `usage: ${usage}`);
        return false;
      }
      return true;
    };
    switch (c) {
      case "help":
      case "?":
        return print("info", HELP);
      case "clear":
      case "cls":
        return setLines([]);
      case "ls":
      case "dir":
      case "ll":
        if (!fs.length) return print("info", "(no files)");
        return print("out", fs.map((f) => `${f.name.padEnd(28)} ${String(new Blob([f.content]).size).padStart(7)} B`).join("\n"));
      case "pwd":
        return print("out", "/session");
      case "cat":
      case "type":
      case "more":
      case "less":
        if (!need(1, "cat <file>")) return;
        for (const a of args) {
          const f = fs.find((x) => x.name === a);
          if (f) print("out", f.content || "(empty)");
          else print("err", `cat: ${a}: no such file`);
        }
        return;
      case "touch":
      case "new":
      case "code":
      case "open":
      case "nano":
      case "vim":
      case "vi":
        if (!need(1, `${c} <file>`)) return;
        for (const a of args) {
          if (has(a)) {
            if (c !== "touch") openFile(a);
            continue;
          }
          const err = createFile(a, c === "touch" ? "" : undefined, c === "touch");
          if (err) print("err", `${a}: ${err}`);
          else print("info", `Created ${a}`);
        }
        return;
      case "rm":
      case "del":
        if (!need(1, "rm <file>")) return;
        for (const a of args.filter((x) => !x.startsWith("-"))) {
          if (has(a)) {
            deleteFile(a);
            print("info", `Deleted ${a}`);
          } else print("err", `rm: ${a}: no such file`);
        }
        return;
      case "mv":
      case "ren":
      case "rename":
      case "cp": {
        if (!need(2, `${c} <from> <to>`)) return;
        const [from, to] = args;
        const f = fs.find((x) => x.name === from);
        if (!f) return print("err", `${c}: ${from}: no such file`);
        const err = c === "cp" ? createFile(to, f.content, true) : renameFile(from, to);
        if (err) print("err", `${c}: ${err}`);
        return;
      }
      case "langs":
      case "languages":
        return print(
          "out",
          LANGS.map((l) => {
            const s = versionOf(l);
            return `${l.label.padEnd(12)} ${l.extensions.filter((e) => runnableLang("x" + e)).join(" ").padEnd(16)} ${s ? (s.available ? (s.version ?? "") : server?.judge === "local" ? "not on this computer (runs on the real site)" : "not on this server") : ""}`;
          }).join("\n"),
        );
      case "run":
        return void run(args[0], redirect);
      case "./a.out":
      case "a.out":
        return print("info", "There's no a.out here: run compiles and runs in one step. Try:  run main.cpp");
      case "exit":
        return print("info", "This terminal stays open. Refreshing the page starts a new session.");
      default: {
        if (RUNNERS.has(c) || /^\.\//.test(c)) {
          const file =
            args.find((a) => has(a)) ??
            (c === "java" && args[0] && has(`${args[0]}.java`) ? `${args[0]}.java` : undefined) ??
            (c.startsWith("./") && has(c.slice(2)) ? c.slice(2) : undefined);
          if (file) return void run(file, redirect);
          return print("err", args.length ? `${c}: no such file in this session: ${args.join(" ")}` : `usage: ${c} <file>  (or just  run <file>)`);
        }
        if (has(cmd)) return void run(cmd, redirect);
        return print("err", `${cmd}: command not found. Type  help  for the commands.`);
      }
    }
  };

  // ------------------------------------------------------------------ editor
  const beforeMount: BeforeMount = (m) => setupMonaco(m);

  const onMount: OnMount = (editor, m) => {
    editorRef.current = editor;
    monacoRef.current = m;
    setMonacoReady(true);
    editor.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.Enter, () => runRef.current());
    editor.addCommand(m.KeyCode.F5, () => runRef.current());
    editor.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyS, () => setFlash("Saved for this session. Download files to keep them after a refresh."));
    editor.onDidChangeCursorPosition((e) => setCursor({ line: e.position.lineNumber, column: e.position.column }));
    const collect = () =>
      setMarkers(
        m.editor
          .getModelMarkers({})
          .filter((k) => k.resource.scheme === "file" && !k.resource.path.startsWith("/node_modules/") && k.severity >= m.MarkerSeverity.Warning)
          .map((k) => ({
            file: k.resource.path.replace(/^\//, ""),
            line: k.startLineNumber,
            column: k.startColumn,
            severity: k.severity === m.MarkerSeverity.Error ? "error" : "warning",
            message: `${k.message}${k.code ? ` (${typeof k.code === "string" ? k.code : k.code.value})` : ""}`,
          })),
      );
    m.editor.onDidChangeMarkers(collect);
    collect();
    openInEditor = (name, selection) => {
      if (!filesRef.current.some((f) => f.name === name)) return false;
      openFile(name);
      if (selection)
        setTimeout(() => {
          const ed = editorRef.current;
          if (!ed) return;
          if ("startLineNumber" in selection) {
            ed.setSelection(selection);
            ed.revealRangeInCenter(selection);
          } else {
            ed.setPosition(selection);
            ed.revealPositionInCenter(selection);
          }
          ed.focus();
        }, 30);
      return true;
    };
  };

  const goTo = (p: Problem) => {
    openFile(p.file);
    setTimeout(() => {
      const ed = editorRef.current;
      if (!ed) return;
      ed.revealLineInCenter(p.line);
      ed.setPosition({ lineNumber: p.line, column: p.column });
      ed.focus();
    }, 30);
  };

  const allProblems = markers;
  const errorCount = allProblems.filter((p) => p.severity === "error").length;
  const warnCount = allProblems.length - errorCount;
  const runTarget = active && runnableLang(active) ? active : files.find((f) => runnableLang(f.name))?.name;
  const disabled = server ? !server.enabled : false;

  const submitName = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (creating === null || (!e && nameDone.current)) return;
    const err = createFile(creating.trim());
    if (err) setNameError(err);
    else {
      nameDone.current = true;
      setCreating(null);
      setNameError(null);
    }
  };

  const submitRename = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!renaming || (!e && nameDone.current)) return;
    const err = renameFile(renaming.from, renaming.to.trim());
    if (err) setNameError(err);
    else {
      nameDone.current = true;
      setRenaming(null);
      setNameError(null);
    }
  };

  const startNaming = (rename?: string) => {
    nameDone.current = false;
    setNameError(null);
    if (rename) {
      setCreating(null);
      setRenaming({ from: rename, to: rename });
    } else {
      setRenaming(null);
      setCreating("");
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-ink-900">
      {/* toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-ink-600 bg-ink-800 px-3 py-2">
        <button
          onClick={() => (explorerRef.current?.isCollapsed() ? explorerRef.current.expand() : explorerRef.current?.collapse())}
          className="rounded px-2 py-1 text-sm text-ink-300 hover:bg-ink-700 hover:text-white"
          title="Show or hide the explorer"
          aria-label="Toggle explorer"
        >
          ☰
        </button>
        <h1 className="font-stage text-lg font-black text-white">Compiler</h1>
        <span className="hidden text-xs text-ink-400 sm:inline">Python · C++ · Java · JavaScript · C · C# · Go · Rust · Kotlin · TypeScript</span>
        <div className="ml-auto flex items-center gap-2">
          {flash && <span className="hidden text-xs text-ink-300 md:inline">{flash}</span>}
          <button
            onClick={() => run()}
            disabled={running || !runTarget || disabled}
            className="flex items-center gap-2 rounded-md bg-pass px-4 py-1.5 text-sm font-bold text-ink-900 hover:brightness-110 disabled:opacity-50"
            title="Run (Ctrl+Enter or F5)"
          >
            <span aria-hidden>▶</span>
            {running ? "Running…" : runTarget ? `Run ${runTarget}` : "Run"}
          </button>
        </div>
      </div>
      {(serverError || disabled) && (
        <div className="border-b border-fail/40 bg-fail/10 px-3 py-1.5 text-sm text-fail">
          {disabled ? "The compiler is switched off right now. You can still edit files." : `Couldn't load the languages: ${serverError}`}
        </div>
      )}

      <PanelGroup direction="horizontal" className="min-h-0 flex-1" autoSaveId="compiler-h">
        {/* explorer */}
        <Panel ref={explorerRef} defaultSize={18} minSize={12} collapsible collapsedSize={0} className="flex flex-col bg-ink-800">
          <div className="flex items-center justify-between px-3 pb-1 pt-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-ink-400">Explorer · session</span>
            <div className="flex gap-0.5">
              <button
                onClick={() => startNaming()}
                className="rounded px-1.5 py-0.5 text-sm text-ink-300 hover:bg-ink-600 hover:text-white"
                title="New file"
                aria-label="New file"
              >
                ＋
              </button>
              <button onClick={() => uploadRef.current?.click()} className="rounded px-1.5 py-0.5 text-sm text-ink-300 hover:bg-ink-600 hover:text-white" title="Upload files" aria-label="Upload files">
                ⇪
              </button>
              <input ref={uploadRef} type="file" multiple className="hidden" onChange={(e) => {
                  const list = Array.from(e.target.files ?? []);
                  e.target.value = "";
                  upload(list);
                }} />
            </div>
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto pb-2 text-sm" aria-label="Files">
            {files.map((f) =>
              renaming?.from === f.name ? (
                <li key={f.name} className="px-2 py-0.5">
                  <form onSubmit={submitRename}>
                    <input
                      autoFocus
                      value={renaming.to}
                      onChange={(e) => setRenaming({ ...renaming, to: e.target.value })}
                      onBlur={() => submitRename()}
                      onKeyDown={(e) => e.key === "Escape" && (setRenaming(null), setNameError(null))}
                      className="w-full rounded border border-round-blue bg-ink-900 px-1.5 py-0.5 font-mono text-xs text-white outline-none"
                      aria-label="New name"
                    />
                  </form>
                </li>
              ) : (
                <li key={f.name} className="group">
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => openFile(f.name)}
                    onDoubleClick={() => startNaming(f.name)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") openFile(f.name);
                      if (e.key === "F2") startNaming(f.name);
                      if (e.key === "Delete") deleteFile(f.name);
                    }}
                    className={`flex cursor-pointer items-center gap-1 px-2 py-0.5 ${active === f.name ? "bg-ink-600 text-white" : "text-ink-200 hover:bg-ink-700"}`}
                  >
                    <FileBadge name={f.name} />
                    <span className="min-w-0 flex-1 truncate font-mono text-xs">{f.name}</span>
                    {markers.some((p) => p.file === f.name && p.severity === "error") && (
                      <span className="text-[10px] text-fail" title="Has errors">
                        ●
                      </span>
                    )}
                    <span className="hidden gap-0.5 group-hover:flex">
                      {runnableLang(f.name) && (
                        <button onClick={(e) => (e.stopPropagation(), run(f.name))} className="px-1 text-xs text-pass hover:text-white" title={`Run ${f.name}`} aria-label={`Run ${f.name}`}>
                          ▶
                        </button>
                      )}
                      <button onClick={(e) => (e.stopPropagation(), startNaming(f.name))} className="px-1 text-xs text-ink-300 hover:text-white" title="Rename (F2)" aria-label={`Rename ${f.name}`}>
                        ✎
                      </button>
                      <button onClick={(e) => (e.stopPropagation(), download(f))} className="px-1 text-xs text-ink-300 hover:text-white" title="Download" aria-label={`Download ${f.name}`}>
                        ⤓
                      </button>
                      <button onClick={(e) => (e.stopPropagation(), deleteFile(f.name))} className="px-1 text-xs text-ink-300 hover:text-fail" title="Delete" aria-label={`Delete ${f.name}`}>
                        ✕
                      </button>
                    </span>
                  </div>
                </li>
              ),
            )}
            {creating !== null && (
              <li className="px-2 py-0.5">
                <form onSubmit={submitName}>
                  <input
                    autoFocus
                    value={creating}
                    placeholder="name.ext, e.g. solve.cpp"
                    onChange={(e) => setCreating(e.target.value)}
                    onBlur={() => (creating.trim() ? submitName() : (setCreating(null), setNameError(null)))}
                    onKeyDown={(e) => e.key === "Escape" && (setCreating(null), setNameError(null))}
                    className="w-full rounded border border-round-blue bg-ink-900 px-1.5 py-0.5 font-mono text-xs text-white outline-none placeholder:text-ink-500"
                    aria-label="New file name"
                  />
                </form>
              </li>
            )}
            {nameError && <li className="px-3 py-1 text-xs text-fail">{nameError}</li>}
            {!files.length && creating === null && <li className="px-3 py-2 text-xs text-ink-400">No files. Start a program below.</li>}
          </ul>
          <div className="border-t border-ink-600 p-2">
            <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-ink-400" htmlFor="new-program">
              New program
            </label>
            <select
              id="new-program"
              value=""
              onChange={(e) => {
                const l = LANGS.find((x) => x.key === e.target.value);
                if (l) newProgram(l);
              }}
              className="w-full rounded border border-ink-600 bg-ink-900 px-2 py-1 text-xs text-ink-200"
            >
              <option value="">Choose a language…</option>
              {LANGS.map((l) => {
                const s = versionOf(l);
                return (
                  <option key={l.key} value={l.key} disabled={s ? !s.available : false}>
                    {s?.version && s.available ? s.version : l.label}
                    {s && !s.available ? (server?.judge === "local" ? " (not on this computer)" : " (not on this server)") : ""}
                  </option>
                );
              })}
            </select>
          </div>
        </Panel>
        <PanelResizeHandle className="w-1 bg-ink-600 transition-colors hover:bg-round-blue data-[resize-handle-active]:bg-round-blue" />

        {/* editor + bottom panel */}
        <Panel minSize={30}>
          <PanelGroup direction="vertical" autoSaveId="compiler-v">
            <Panel defaultSize={64} minSize={20} className="flex flex-col">
              <div className="flex overflow-x-auto border-b border-ink-600 bg-ink-800" role="tablist" aria-label="Open files">
                {open.map((n) => (
                  <div
                    key={n}
                    role="tab"
                    aria-selected={n === active}
                    className={`group flex shrink-0 cursor-pointer items-center gap-1 border-r border-ink-600 py-1.5 pl-2 pr-1 text-xs ${
                      n === active ? "border-t-2 border-t-accent bg-ink-900 text-white" : "border-t-2 border-t-transparent text-ink-400 hover:text-ink-200"
                    }`}
                    onClick={() => setActive(n)}
                    onMouseDown={(e) => e.button === 1 && (e.preventDefault(), closeTab(n))}
                  >
                    <FileBadge name={n} />
                    <span className="font-mono">{n}</span>
                    <button
                      onClick={(e) => (e.stopPropagation(), closeTab(n))}
                      className={`ml-1 rounded px-1 hover:bg-ink-600 ${n === active ? "text-ink-300" : "text-transparent group-hover:text-ink-400"}`}
                      aria-label={`Close ${n}`}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
              <div className="relative min-h-0 flex-1">
                {activeFile ? (
                  <Editor
                    path={`file:///${activeFile.name}`}
                    keepCurrentModel
                    value={activeFile.content}
                    language={monacoLanguage(activeFile.name)}
                    theme="compsoc"
                    beforeMount={beforeMount}
                    onMount={onMount}
                    onChange={(v) => writeFile(activeFile.name, v ?? "")}
                    loading={<div className="p-4 text-sm text-ink-400">Loading the editor…</div>}
                    options={{
                      fontFamily: "var(--font-mono), Consolas, 'Courier New', monospace",
                      fontSize: 14,
                      fontLigatures: true,
                      minimap: { enabled: true, renderCharacters: false },
                      scrollBeyondLastLine: false,
                      smoothScrolling: true,
                      cursorBlinking: "smooth",
                      cursorSmoothCaretAnimation: "on",
                      bracketPairColorization: { enabled: true },
                      guides: { bracketPairs: true, indentation: true },
                      renderWhitespace: "selection",
                      fixedOverflowWidgets: true,
                      tabSize: 4,
                      padding: { top: 8 },
                      quickSuggestions: { other: true, comments: false, strings: false },
                      suggestOnTriggerCharacters: true,
                      wordBasedSuggestions: "allDocuments",
                      stickyScroll: { enabled: true },
                      formatOnPaste: false,
                      automaticLayout: true,
                    }}
                  />
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-3 text-center text-sm text-ink-400">
                    <p className="font-stage text-2xl font-black text-ink-500">CompSoc Compiler</p>
                    <p>Open a file from the explorer, or start a new program:</p>
                    <div className="flex max-w-md flex-wrap justify-center gap-1.5">
                      {LANGS.map((l) => (
                        <button key={l.key} onClick={() => newProgram(l)} className="rounded-md bg-ink-700 px-2.5 py-1 text-xs font-semibold text-ink-200 hover:bg-ink-600">
                          {l.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </Panel>
            <PanelResizeHandle className="h-1 bg-ink-600 transition-colors hover:bg-round-blue data-[resize-handle-active]:bg-round-blue" />
            <Panel defaultSize={36} minSize={10} className="flex flex-col bg-ink-900">
              <div className="flex items-center border-b border-ink-600 bg-ink-800 text-[11px] font-bold uppercase tracking-wider" role="tablist" aria-label="Panel">
                {(
                  [
                    ["terminal", "Terminal"],
                    ["input", `Input${stdin.trim() ? ` (${stdin.replace(/\n$/, "").split("\n").length})` : ""}`],
                    ["problems", `Problems${allProblems.length ? ` (${allProblems.length})` : ""}`],
                  ] as [PanelTab, string][]
                ).map(([k, label]) => (
                  <button
                    key={k}
                    role="tab"
                    aria-selected={panel === k}
                    onClick={() => setPanel(k)}
                    className={`px-4 py-2 ${panel === k ? "border-b-2 border-accent text-white" : "text-ink-400 hover:text-ink-200"}`}
                  >
                    {label}
                  </button>
                ))}
                {panel === "terminal" && (
                  <button onClick={() => setLines([])} className="ml-auto px-3 py-1 normal-case tracking-normal text-ink-400 hover:text-white" title="Clear (Ctrl+L)">
                    Clear
                  </button>
                )}
              </div>
              <div className="min-h-0 flex-1">
                {panel === "terminal" && <Terminal lines={lines} busy={running} files={names} onCommand={runCommand} />}
                {panel === "input" && (
                  <div className="flex h-full flex-col">
                    <p className="px-3 pt-2 text-xs text-ink-400">
                      What your program reads from standard input (input(), cin, Scanner…). Programs run on the judge, so all the input is given up front. In the terminal,{" "}
                      <code className="text-ink-200">run main.py &lt; data.txt</code> reads a file instead.
                    </p>
                    <textarea
                      value={stdin}
                      onChange={(e) => setStdin(e.target.value)}
                      spellCheck={false}
                      className="m-2 min-h-0 flex-1 resize-none rounded border border-ink-600 bg-ink-800 p-2 font-mono text-[13px] text-ink-200 outline-none focus:border-round-blue"
                      aria-label="Program input"
                      placeholder="Type the input here, one value per line if the program reads lines"
                    />
                  </div>
                )}
                {panel === "problems" && (
                  <div className="h-full overflow-y-auto py-1 text-[13px]">
                    {!allProblems.length && <p className="px-3 py-2 text-ink-400">No problems found. Python, C#, JavaScript and TypeScript are checked as you type; other languages when you run them.</p>}
                    {allProblems.map((p, i) => (
                      <button key={i} onClick={() => goTo(p)} className="flex w-full items-start gap-2 px-3 py-0.5 text-left hover:bg-ink-700">
                        <span className={p.severity === "error" ? "text-fail" : "text-accent"}>{p.severity === "error" ? "⨯" : "⚠"}</span>
                        <span className="min-w-0 flex-1 break-words text-ink-200">{p.message}</span>
                        <span className="shrink-0 font-mono text-xs text-ink-400">
                          {p.file}:{p.line}
                          {p.column > 1 ? `:${p.column}` : ""}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </Panel>
          </PanelGroup>
        </Panel>
      </PanelGroup>

      {/* status bar */}
      <div className="flex items-center gap-4 bg-stage px-3 py-0.5 text-[11px] text-white/90">
        <span title="Files are kept in this tab only">⟳ Session files: reset on refresh</span>
        <button onClick={() => setPanel("problems")} className="hover:text-white" title="Problems">
          ⨯ {errorCount} ⚠ {warnCount}
        </button>
        <span className="ml-auto hidden sm:inline">
          Ln {cursor.line}, Col {cursor.column}
        </span>
        {activeLang?.key === "csharp" && roslyn !== null && (
          <span className="hidden sm:inline" title={roslyn ? "C# IntelliSense from Roslyn, the C# compiler" : "The C# IntelliSense service isn't answering; using basic completions"}>
            {roslyn ? "C# IntelliSense: Roslyn" : "C# IntelliSense: basic"}
          </span>
        )}
        {activeFile && <span className="hidden sm:inline">{activeLang ? (versionOf(activeLang)?.version ?? activeLang.label) : monacoLanguage(activeFile.name)}</span>}
        <span className="hidden md:inline">UTF-8 · LF</span>
      </div>
    </div>
  );
}
