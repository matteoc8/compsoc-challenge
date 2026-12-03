// C# IntelliSense from Roslyn (the real C# compiler), through /api/compiler/csharp/* to the
// csharp-ls service: completion with .NET's own docs, hover, parameter hints, errors as you
// type, Format Document (Shift+Alt+F), Go to Definition (F12 / Ctrl+click) and Rename (F2).
// When the service can't be reached, the built-in engine (lib/csharp-intellisense.ts) answers
// completion, hover and parameter hints instead, and errors only show when you run.

import type * as Monaco from "monaco-editor";
import { curatedCSharp } from "./csharp-intellisense";

type Extras = Parameters<typeof curatedCSharp>[1];

interface RemoteRange {
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

const SESSION =
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36);

let downUntil = 0; // after a failure, use the built-in engine for a while
let recheck: (() => void) | undefined; // re-runs the error check (set by registerCSharpRoslyn)
const listeners = new Set<(ok: boolean) => void>();
let lastOk: boolean | null = null;

function setOk(ok: boolean) {
  if (ok === lastOk) return;
  lastOk = ok;
  listeners.forEach((l) => l(ok));
}

/** Tells the page whether Roslyn is answering (for the status bar). */
export function onRoslynStatus(fn: (ok: boolean) => void): () => void {
  listeners.add(fn);
  if (lastOk !== null) fn(lastOk);
  return () => listeners.delete(fn);
}

function csFiles(m: typeof Monaco) {
  return m.editor
    .getModels()
    .filter((x) => x.uri.scheme === "file" && x.uri.path.toLowerCase().endsWith(".cs"))
    .map((x) => ({ name: x.uri.path.replace(/^\//, ""), content: x.getValue() }));
}

const nameOf = (model: Monaco.editor.ITextModel) => model.uri.path.replace(/^\//, "");

async function call<T>(m: typeof Monaco, action: string, extra: Record<string, unknown> = {}, signal?: AbortSignal): Promise<T | null> {
  if (Date.now() < downUntil) return null;
  try {
    const res = await fetch(`/api/compiler/csharp/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session: SESSION, files: csFiles(m), line: 1, column: 1, ...extra }),
      signal,
    });
    if (res.status === 504) return null; // one slow answer (e.g. the first one): just skip it
    // 404/502/503 or a page that isn't JSON: the C# service can't be reached from here
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("json")) throw new Error("down");
    const data = (await res.json()) as T;
    setOk(true);
    return data;
  } catch (e) {
    if ((e as Error).name === "AbortError") return null;
    downUntil = Date.now() + 10_000;
    setOk(false);
    setTimeout(() => recheck?.(), 10_500); // try again once the wait is over
    return null;
  }
}

const toRange = (m: typeof Monaco, r: RemoteRange) => new m.Range(r.startLine, r.startColumn, r.endLine, r.endColumn);

function kind(m: typeof Monaco, tag: string): Monaco.languages.CompletionItemKind {
  const K = m.languages.CompletionItemKind;
  const map: Record<string, Monaco.languages.CompletionItemKind> = {
    Class: K.Class,
    Structure: K.Struct,
    Interface: K.Interface,
    Enum: K.Enum,
    EnumMember: K.EnumMember,
    Delegate: K.Function,
    Method: K.Method,
    ExtensionMethod: K.Method,
    Property: K.Property,
    Field: K.Field,
    Constant: K.Constant,
    Event: K.Event,
    Local: K.Variable,
    Parameter: K.Variable,
    RangeVariable: K.Variable,
    Namespace: K.Module,
    Keyword: K.Keyword,
    Snippet: K.Snippet,
    TypeParameter: K.TypeParameter,
    Label: K.Reference,
    Operator: K.Operator,
  };
  return map[tag] ?? K.Text;
}

/** Registers every C# feature. `extras` are the fallback's keywords and snippets. */
export function registerCSharpRoslyn(m: typeof Monaco, extras: Extras) {
  const fallback = curatedCSharp(m, extras);
  const snippetKind = m.languages.CompletionItemKind.Snippet;

  m.languages.registerCompletionItemProvider("csharp", {
    triggerCharacters: [".", " ", "<"],
    async provideCompletionItems(model, position, context, token) {
      const word = model.getWordUntilPosition(position);
      // " " and "<" only matter after `new ` / generic types: don't flood the list otherwise
      if (context.triggerCharacter === " " && !/\bnew\s$/.test(model.getLineContent(position.lineNumber).slice(0, position.column - 1))) return { suggestions: [] };
      const r = await call<{ items: { i: number; label: string; insert: string; kind: string; detail: string; sort: string; filter: string; preselect: boolean }[]; range: RemoteRange }>(
        m,
        "completion",
        { file: nameOf(model), line: position.lineNumber, column: position.column },
      );
      if (token.isCancellationRequested) return { suggestions: [] };
      if (!r) return fallback.completion.provideCompletionItems(model, position, context, token);
      const range = r.items.length ? toRange(m, r.range) : new m.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
      const afterDot = /\.\s*$/.test(model.getLineContent(position.lineNumber).slice(0, word.startColumn - 1));
      const suggestions: Monaco.languages.CompletionItem[] = r.items.filter((it) => !(afterDot && it.kind === "Snippet")).map((it) => ({
        label: { label: it.label, description: it.detail || undefined },
        kind: kind(m, it.kind),
        insertText: it.insert,
        filterText: it.filter,
        sortText: it.sort,
        preselect: it.preselect,
        range,
        roslynIndex: it.i,
      }) as Monaco.languages.CompletionItem);
      // keep the handy snippets (cw, for, main…) when not after a dot
      if (!afterDot)
        for (const [label, body, detail] of extras.snippets)
          suggestions.push({ label, kind: snippetKind, insertText: body, insertTextRules: m.languages.CompletionItemInsertTextRule.InsertAsSnippet, range, detail, sortText: "~" + label });
      return { suggestions };
    },
    async resolveCompletionItem(item) {
      const idx = (item as { roslynIndex?: number }).roslynIndex;
      if (idx === undefined) return item;
      const r = await call<{ detail?: string; documentation?: string }>(m, "resolve", { index: idx });
      if (r?.detail) item.detail = r.detail;
      if (r?.documentation) item.documentation = { value: r.documentation };
      return item;
    },
  });

  m.languages.registerHoverProvider("csharp", {
    async provideHover(model, position, token) {
      const r = await call<{ code: string; docs: string; extra: string; range: RemoteRange } | null>(m, "hover", { file: nameOf(model), line: position.lineNumber, column: position.column });
      if (token.isCancellationRequested) return null;
      if (r === null && Date.now() < downUntil) return fallback.hover.provideHover(model, position, token);
      if (!r || !r.code) return null;
      const contents: Monaco.IMarkdownString[] = [{ value: "```csharp\n" + r.code + "\n```" }];
      if (r.docs) contents.push({ value: r.docs });
      if (r.extra) contents.push({ value: r.extra });
      return { range: toRange(m, r.range), contents };
    },
  });

  m.languages.registerSignatureHelpProvider("csharp", {
    signatureHelpTriggerCharacters: ["(", ","],
    signatureHelpRetriggerCharacters: [")"],
    async provideSignatureHelp(model, position, token, context) {
      const r = await call<{ signatures: { label: string; doc: string; parameters: { label: string; doc: string }[] }[]; active: number; parameter: number } | null>(m, "signature", {
        file: nameOf(model),
        line: position.lineNumber,
        column: position.column,
      });
      if (token.isCancellationRequested) return null;
      if (r === null && Date.now() < downUntil) return fallback.signature.provideSignatureHelp(model, position, token, context);
      if (!r || !r.signatures.length) return null;
      return {
        value: {
          signatures: r.signatures.map((s) => ({
            label: s.label,
            documentation: s.doc ? { value: s.doc } : undefined,
            parameters: s.parameters.map((p) => ({ label: p.label, documentation: p.doc ? { value: p.doc } : undefined })),
          })),
          activeSignature: r.active,
          activeParameter: r.parameter,
        },
        dispose() {},
      };
    },
  });

  m.languages.registerDocumentFormattingEditProvider("csharp", {
    async provideDocumentFormattingEdits(model) {
      const r = await call<{ text: string } | null>(m, "format", { file: nameOf(model) });
      return r?.text != null && r.text !== model.getValue() ? [{ range: model.getFullModelRange(), text: r.text }] : [];
    },
  });

  m.languages.registerDefinitionProvider("csharp", {
    async provideDefinition(model, position) {
      const r = await call<{ locations: (RemoteRange & { file: string })[] }>(m, "definition", { file: nameOf(model), line: position.lineNumber, column: position.column });
      return (r?.locations ?? []).map((l) => ({ uri: m.Uri.parse(`file:///${l.file}`), range: toRange(m, l) }));
    },
  });

  m.languages.registerRenameProvider("csharp", {
    async provideRenameEdits(model, position, newName) {
      const r = await call<{ files?: { name: string; content: string }[]; error?: string }>(m, "rename", {
        file: nameOf(model),
        line: position.lineNumber,
        column: position.column,
        newName,
      });
      if (!r) return { edits: [], rejectReason: "C# IntelliSense isn't available right now" };
      if (r.error) return { edits: [], rejectReason: r.error };
      const edits: Monaco.languages.IWorkspaceTextEdit[] = [];
      for (const f of r.files ?? []) {
        const target = m.editor.getModel(m.Uri.parse(`file:///${f.name}`));
        if (target) edits.push({ resource: target.uri, textEdit: { range: target.getFullModelRange(), text: f.content }, versionId: target.getVersionId() });
      }
      return { edits };
    },
  });

  // Errors like "; expected" have no width: underline the token just before them instead
  // (the `)` or word the semicolon belongs after), so they can actually be seen.
  const widen = <D extends RemoteRange>(model: Monaco.editor.ITextModel, d: D): D => {
    if (d.startLine !== d.endLine || d.endColumn > d.startColumn) return d;
    let line = d.startLine;
    let text = model.getLineContent(line).slice(0, d.startColumn - 1);
    while (!text.trim() && line > 1) {
      line--;
      text = model.getLineContent(line);
    }
    const tok = /(\w+|\S)\s*$/.exec(text);
    if (!tok) return { ...d, endColumn: d.startColumn + 1 };
    return { ...d, startLine: line, endLine: line, startColumn: tok.index + 1, endColumn: tok.index + 1 + tok[1].length };
  };

  // Errors and warnings as you type: re-checked 350 ms after the last change to any .cs file.
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inflight: AbortController | undefined;
  const check = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      inflight?.abort();
      inflight = new AbortController();
      const r = await call<{ diagnostics: (RemoteRange & { file: string; severity: string; code: string; message: string })[] }>(m, "diagnostics", {}, inflight.signal);
      const cs = m.editor.getModels().filter((x) => x.uri.scheme === "file" && x.uri.path.toLowerCase().endsWith(".cs"));
      for (const model of cs) {
        const mine = (r?.diagnostics ?? []).filter((d) => d.file === nameOf(model)).map((d) => widen(model, d));
        m.editor.setModelMarkers(
          model,
          "roslyn",
          mine.map((d) => ({
            startLineNumber: d.startLine,
            startColumn: d.startColumn,
            endLineNumber: d.endLine,
            endColumn: d.endColumn,
            message: d.message,
            code: d.code,
            source: "C#",
            severity: d.severity === "error" ? m.MarkerSeverity.Error : m.MarkerSeverity.Warning,
          })),
        );
      }
    }, 350);
  };
  recheck = check;
  const watch = (model: Monaco.editor.ITextModel) => {
    if (!model.uri.path.toLowerCase().endsWith(".cs")) return;
    model.onDidChangeContent(check);
    check();
  };
  m.editor.getModels().forEach(watch);
  m.editor.onDidCreateModel(watch);
  m.editor.onWillDisposeModel((model) => model.uri.path.toLowerCase().endsWith(".cs") && check());
}
