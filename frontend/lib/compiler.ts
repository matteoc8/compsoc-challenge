// The compiler page's languages, starter programs, autocomplete words and error parsing.
// The backend's list (backend/app/judge/languages.py) decides what can actually run.

export type LangKey = "python" | "cpp" | "java" | "javascript" | "c" | "csharp" | "go" | "rust" | "kotlin" | "typescript";

export interface LangInfo {
  key: LangKey;
  label: string;
  monaco: string; // Monaco's language id
  ext: string; // extension for new files
  extensions: string[];
  color: string; // the file icon's colour
  badge: string; // the file icon's text
  defaultName: string;
  template: (name: string) => string;
}

const javaClass = (file: string) => file.replace(/\.java$/, "").replace(/[^A-Za-z0-9_$]/g, "_") || "Main";

export const LANGS: LangInfo[] = [
  {
    key: "python",
    label: "Python",
    monaco: "python",
    ext: ".py",
    extensions: [".py"],
    color: "#3b82f6",
    badge: "py",
    defaultName: "main.py",
    template: () => `# Type the program's input in the INPUT tab, then press Run (Ctrl+Enter).
name = input()
print(f"Hello, {name}!")
`,
  },
  {
    key: "cpp",
    label: "C++",
    monaco: "cpp",
    ext: ".cpp",
    extensions: [".cpp", ".cc", ".cxx", ".hpp", ".h"],
    color: "#a855f7",
    badge: "C++",
    defaultName: "main.cpp",
    template: () => `#include <iostream>
#include <string>
using namespace std;

int main() {
    string name;
    getline(cin, name);
    cout << "Hello, " << name << "!" << endl;
    return 0;
}
`,
  },
  {
    key: "java",
    label: "Java",
    monaco: "java",
    ext: ".java",
    extensions: [".java"],
    color: "#f97316",
    badge: "J",
    defaultName: "Main.java",
    template: (name) => `import java.util.Scanner;

public class ${javaClass(name)} {
    public static void main(String[] args) {
        Scanner in = new Scanner(System.in);
        String name = in.nextLine();
        System.out.println("Hello, " + name + "!");
    }
}
`,
  },
  {
    key: "javascript",
    label: "JavaScript",
    monaco: "javascript",
    ext: ".js",
    extensions: [".js"],
    color: "#eab308",
    badge: "JS",
    defaultName: "main.js",
    template: () => `// Node.js 12: read all of the input at once
const lines = require("fs").readFileSync(0, "utf8").split("\\n");
const name = lines[0];
console.log(\`Hello, \${name}!\`);
`,
  },
  {
    key: "c",
    label: "C",
    monaco: "c",
    ext: ".c",
    extensions: [".c"],
    color: "#64748b",
    badge: "C",
    defaultName: "main.c",
    template: () => `#include <stdio.h>
#include <string.h>

int main(void) {
    char name[100];
    if (fgets(name, sizeof name, stdin)) name[strcspn(name, "\\n")] = 0;
    printf("Hello, %s!\\n", name);
    return 0;
}
`,
  },
  {
    key: "csharp",
    label: "C#",
    monaco: "csharp",
    ext: ".cs",
    extensions: [".cs"],
    color: "#22c55e",
    badge: "C#",
    defaultName: "Main.cs",
    // plain statements: they're wrapped in Main before a run, and C# files get .NET's usual usings
    template: () => `string name = Console.ReadLine();
Console.WriteLine($"Hello, {name}!");
`,
  },
  {
    key: "go",
    label: "Go",
    monaco: "go",
    ext: ".go",
    extensions: [".go"],
    color: "#06b6d4",
    badge: "Go",
    defaultName: "main.go",
    template: () => `package main

import (
	"bufio"
	"fmt"
	"os"
)

func main() {
	reader := bufio.NewScanner(os.Stdin)
	reader.Scan()
	name := reader.Text()
	fmt.Printf("Hello, %s!\\n", name)
}
`,
  },
  {
    key: "rust",
    label: "Rust",
    monaco: "rust",
    ext: ".rs",
    extensions: [".rs"],
    color: "#ea580c",
    badge: "Rs",
    defaultName: "main.rs",
    template: () => `use std::io;

fn main() {
    let mut name = String::new();
    io::stdin().read_line(&mut name).unwrap();
    println!("Hello, {}!", name.trim());
}
`,
  },
  {
    key: "kotlin",
    label: "Kotlin",
    monaco: "kotlin",
    ext: ".kt",
    extensions: [".kt"],
    color: "#8b5cf6",
    badge: "Kt",
    defaultName: "Main.kt",
    template: () => `fun main() {
    val name = readLine() ?: ""
    println("Hello, $name!")
}
`,
  },
  {
    key: "typescript",
    label: "TypeScript",
    monaco: "typescript",
    ext: ".ts",
    extensions: [".ts"],
    color: "#2563eb",
    badge: "TS",
    defaultName: "main.ts",
    template: () => `// TypeScript 3.7, run with Node.js 12
const lines: string[] = require("fs").readFileSync(0, "utf8").split("\\n");
const name: string = lines[0];
console.log(\`Hello, \${name}!\`);

export {}; // makes this file a module, so its names don't clash with other .ts files
`,
  },
];

export const LANG_BY_KEY = Object.fromEntries(LANGS.map((l) => [l.key, l])) as Record<LangKey, LangInfo>;

const HEADERS = [".h", ".hpp"];

/** The language a file runs as (headers and data files run as nothing). */
export function runnableLang(name: string): LangInfo | null {
  const n = name.toLowerCase();
  if (HEADERS.some((h) => n.endsWith(h))) return null;
  return LANGS.find((l) => l.extensions.some((e) => n.endsWith(e))) ?? null;
}

/** For highlighting: headers look like C++, data files by their own type. */
export function monacoLanguage(name: string): string {
  const n = name.toLowerCase();
  if (HEADERS.some((h) => n.endsWith(h))) return "cpp";
  const l = runnableLang(name);
  if (l) return l.monaco;
  if (n.endsWith(".json")) return "json";
  if (n.endsWith(".md")) return "markdown";
  if (n.endsWith(".html")) return "html";
  if (n.endsWith(".css")) return "css";
  if (n.endsWith(".csv") || n.endsWith(".txt") || n.endsWith(".in") || n.endsWith(".out")) return "plaintext";
  if (n.endsWith(".sh")) return "shell";
  if (n.endsWith(".sql")) return "sql";
  if (n.endsWith(".xml")) return "xml";
  if (n.endsWith(".yml") || n.endsWith(".yaml")) return "yaml";
  return "plaintext";
}

export function fileIcon(name: string): { color: string; badge: string } {
  const n = name.toLowerCase();
  if (HEADERS.some((h) => n.endsWith(h))) return { color: "#a855f7", badge: "h" };
  const l = runnableLang(name);
  if (l) return { color: l.color, badge: l.badge };
  if (n.endsWith(".json")) return { color: "#facc15", badge: "{}" };
  if (n.endsWith(".md")) return { color: "#38bdf8", badge: "M↓" };
  return { color: "#9aa4bb", badge: "≡" };
}

// Must match the backend's NAME_RE.
export const FILE_NAME_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/;
export const MAX_FILES = 40;
export const MAX_FILE_BYTES = 200_000;

export function nameProblem(name: string, existing: string[], except?: string): string | null {
  if (!name) return "Type a file name";
  if (!FILE_NAME_RE.test(name)) return "Use letters, digits, _ . and - (no spaces or folders)";
  if (existing.some((e) => e !== except && e.toLowerCase() === name.toLowerCase())) return `${name} already exists`;
  return null;
}

// ------------------------------------------------------------------ the backend's answers

export interface ServerLanguage {
  key: LangKey;
  label: string;
  version: string | null;
  available: boolean;
}

export interface LanguagesResponse {
  enabled: boolean;
  judge: "local" | "judge0";
  node_types: string;
  languages: ServerLanguage[];
}

export interface RunResponse {
  status: string;
  status_id: number;
  ok: boolean;
  stdout: string;
  stdout_truncated: boolean;
  stderr: string;
  compile_output: string;
  message: string;
  exit_code: number | null;
  time_ms: number | null;
  memory_kb: number | null;
  language: string;
  main_file: string;
}

// ------------------------------------------------------------------ errors → editor markers

export interface Problem {
  file: string;
  line: number;
  column: number;
  severity: "error" | "warning";
  message: string;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Judge0 calls the file you ran main.cpp / script.py / …: show its real name instead. */
export function renameMain(text: string, mainFile: string, entry: string): string {
  if (!text || mainFile === entry) return text;
  return text.replace(new RegExp(`(^|[^A-Za-z0-9_.-])(?:/box/)?${esc(mainFile)}(?![A-Za-z0-9_])`, "g"), `$1${entry}`);
}

/** File:line:column problems in compiler and runtime output, for files that exist. */
export function parseProblems(text: string, files: string[]): Problem[] {
  const known = new Set(files);
  const out: Problem[] = [];
  const seen = new Set<string>();
  const add = (file: string, line: string, col: string | undefined, sev: string | undefined, message: string) => {
    const base = file.split("/").pop() || file;
    if (!known.has(base)) return;
    const p: Problem = {
      file: base,
      line: Math.max(1, parseInt(line, 10) || 1),
      column: Math.max(1, parseInt(col || "1", 10) || 1),
      severity: sev && /warn/i.test(sev) ? "warning" : "error",
      message: message.trim() || "Error",
    };
    const k = `${p.file}:${p.line}:${p.column}:${p.message}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(p);
    }
  };
  let m: RegExpExecArray | null;

  // Rust: "error[E0425]: message\n  --> main.rs:3:5"
  const rust = /^(error|warning)(?:\[\w+\])?: (.+)\n\s*--> ([\w./-]+):(\d+):(\d+)/gm;
  while ((m = rust.exec(text))) add(m[3], m[4], m[5], m[1], m[2]);

  // C#, TypeScript: "Main.cs(3,5): error CS0103: message"
  const paren = /([\w./-]+)\((\d+),(\d+)\): (error|warning) \w+: (.+)/g;
  while ((m = paren.exec(text))) add(m[1], m[2], m[3], m[4], m[5]);

  // Java: "Main.java:3: error: message"
  const java = /([\w./-]+\.java):(\d+): (error|warning): (.+)/g;
  while ((m = java.exec(text))) add(m[1], m[2], undefined, m[3], m[4]);

  // GCC, Go, Kotlin: "main.cpp:3:5: error: message" / "./main.go:3:5: message"
  const gcc = /^(?:\.\/)?([\w./-]+):(\d+):(\d+): (?:(fatal error|error|warning|note): )?(.+)$/gm;
  while ((m = gcc.exec(text))) {
    if (m[4] === "note") continue;
    add(m[1], m[2], m[3], m[4], m[5]);
  }

  // Python traceback: the deepest frame in one of the session's files, with the exception line.
  const frames = [...text.matchAll(/File "(?:[^"]*\/)?([\w.-]+)", line (\d+)/g)].filter((f) => known.has(f[1]));
  if (frames.length) {
    const last = frames[frames.length - 1];
    const lines = text.trim().split("\n");
    add(last[1], last[2], undefined, "error", lines[lines.length - 1] || "Error");
  }

  // Node: "/box/script.js:3" on the first line, the error name later on
  if (!out.length) {
    const node = /^(?:\/box\/)?([\w.-]+\.(?:js|ts)):(\d+)\s*$/m.exec(text);
    if (node) {
      const err = /^\w*Error\b.*$/m.exec(text);
      add(node[1], node[2], undefined, "error", err ? err[0] : "Error");
    }
  }
  return out;
}

// ------------------------------------------------------------------ autocomplete words

/** Keywords, common library names and snippets for the languages Monaco has no IntelliSense for. */
export const COMPLETIONS: Partial<Record<LangKey, { keywords: string[]; builtins: string[]; snippets: [string, string, string][] }>> = {
  python: {
    keywords: "False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield".split(" "),
    builtins:
      "abs all any bin bool chr dict dir divmod enumerate filter float format frozenset getattr hasattr hash hex id input int isinstance issubclass iter len list map max min next object oct open ord pow print range repr reversed round set setattr slice sorted str sum super tuple type zip sys math itertools collections functools heapq bisect random string re deque defaultdict Counter lru_cache permutations combinations product accumulate sqrt floor ceil gcd inf".split(
        " ",
      ),
    snippets: [
      ["for", "for ${1:i} in range(${2:n}):\n\t$0", "for loop over a range"],
      ["fore", "for ${1:item} in ${2:items}:\n\t$0", "for each"],
      ["while", "while ${1:condition}:\n\t$0", "while loop"],
      ["if", "if ${1:condition}:\n\t$0", "if statement"],
      ["ifelse", "if ${1:condition}:\n\t$2\nelse:\n\t$0", "if / else"],
      ["def", "def ${1:name}(${2:args}):\n\t$0", "function"],
      ["class", "class ${1:Name}:\n\tdef __init__(self${2:, args}):\n\t\t$0", "class"],
      ["try", "try:\n\t$1\nexcept ${2:Exception} as e:\n\t$0", "try / except"],
      ["main", 'def main():\n\t$0\n\n\nif __name__ == "__main__":\n\tmain()', "main function"],
      ["readints", "${1:nums} = list(map(int, input().split()))", "read a line of integers"],
      ["readall", "import sys\n${1:data} = sys.stdin.read().split()", "read all input"],
      ["with", "with open(${1:\"data.txt\"}) as f:\n\t$0", "open a file"],
    ],
  },
  cpp: {
    keywords:
      "auto bool break case catch char class const constexpr continue default delete do double else enum explicit extern false float for friend if inline int long namespace new nullptr operator private protected public return short signed sizeof static struct switch template this throw true try typedef typename union unsigned using virtual void volatile while".split(
        " ",
      ),
    builtins:
      "std cin cout cerr endl string vector map unordered_map set unordered_set pair make_pair queue priority_queue stack deque array sort reverse min max swap abs accumulate lower_bound upper_bound getline to_string stoi stoll size push_back emplace_back begin end iostream algorithm numeric cmath cstdio".split(
        " ",
      ),
    snippets: [
      ["main", "#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n\tios::sync_with_stdio(false);\n\tcin.tie(nullptr);\n\t$0\n\treturn 0;\n}", "main program"],
      ["for", "for (int ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n\t$0\n}", "for loop"],
      ["fore", "for (auto& ${1:x} : ${2:items}) {\n\t$0\n}", "range for"],
      ["while", "while (${1:condition}) {\n\t$0\n}", "while loop"],
      ["if", "if (${1:condition}) {\n\t$0\n}", "if statement"],
      ["vec", "vector<${1:int}> ${2:v}(${3:n});", "vector"],
      ["cout", "cout << $0 << '\\n';", "print"],
      ["cin", "cin >> $0;", "read"],
      ["class", "class ${1:Name} {\npublic:\n\t$0\n};", "class"],
    ],
  },
  c: {
    keywords:
      "auto break case char const continue default do double else enum extern float for goto if inline int long register return short signed sizeof static struct switch typedef union unsigned void volatile while".split(" "),
    builtins: "printf scanf fgets puts putchar getchar malloc calloc realloc free strlen strcpy strcmp strcat memset memcpy qsort abs sqrt pow stdin stdout stderr NULL size_t".split(" "),
    snippets: [
      ["main", "#include <stdio.h>\n\nint main(void) {\n\t$0\n\treturn 0;\n}", "main program"],
      ["for", "for (int ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n\t$0\n}", "for loop"],
      ["while", "while (${1:condition}) {\n\t$0\n}", "while loop"],
      ["if", "if (${1:condition}) {\n\t$0\n}", "if statement"],
      ["printf", 'printf("${1:%d}\\n", $0);', "print"],
      ["scanf", 'scanf("${1:%d}", &$0);', "read"],
    ],
  },
  java: {
    keywords:
      "abstract boolean break byte case catch char class continue default do double else enum extends final finally float for if implements import instanceof int interface long new null package private protected public return short static super switch this throw throws true false try void while var".split(
        " ",
      ),
    builtins:
      "String System Scanner Math Integer Long Double Boolean Character StringBuilder ArrayList List HashMap Map HashSet Set Arrays Collections LinkedList ArrayDeque PriorityQueue BufferedReader InputStreamReader println print printf nextInt nextLine nextLong hasNext length size add get put".split(
        " ",
      ),
    snippets: [
      ["main", "public static void main(String[] args) {\n\t$0\n}", "main method"],
      ["sout", "System.out.println($0);", "print a line"],
      ["for", "for (int ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n\t$0\n}", "for loop"],
      ["fore", "for (${1:var} ${2:x} : ${3:items}) {\n\t$0\n}", "for each"],
      ["while", "while (${1:condition}) {\n\t$0\n}", "while loop"],
      ["if", "if (${1:condition}) {\n\t$0\n}", "if statement"],
      ["scanner", "Scanner ${1:in} = new Scanner(System.in);", "Scanner on input"],
    ],
  },
  csharp: {
    keywords:
      "abstract as bool break case catch char class const continue decimal default do double else enum false finally float for foreach if in int interface internal is long namespace new null object out override private protected public readonly ref return static string struct switch this throw true try using var void while".split(
        " ",
      ),
    builtins: "Console WriteLine Write ReadLine Math String List Dictionary HashSet Queue Stack Array Linq int.Parse long.Parse Split Trim Length Count Add".split(" "),
    snippets: [
      ["cw", "Console.WriteLine($0);", "print a line"],
      ["for", "for (int ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++)\n{\n\t$0\n}", "for loop"],
      ["foreach", "foreach (var ${1:x} in ${2:items})\n{\n\t$0\n}", "for each"],
      ["if", "if (${1:condition})\n{\n\t$0\n}", "if statement"],
      ["main", "static void Main()\n{\n\t$0\n}", "Main method"],
    ],
  },
  go: {
    keywords: "break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var nil true false".split(" "),
    builtins: "fmt Println Printf Sprintf Scan Scanln bufio os strings strconv sort math append len cap make new copy delete panic Atoi Itoa NewScanner NewReader NewWriter Stdin Stdout".split(" "),
    snippets: [
      ["main", 'package main\n\nimport "fmt"\n\nfunc main() {\n\t$0\n}', "main program"],
      ["for", "for ${1:i} := 0; ${1:i} < ${2:n}; ${1:i}++ {\n\t$0\n}", "for loop"],
      ["forr", "for ${1:_}, ${2:v} := range ${3:items} {\n\t$0\n}", "for range"],
      ["if", "if ${1:condition} {\n\t$0\n}", "if statement"],
      ["iferr", "if err != nil {\n\t${1:panic(err)}\n}", "check an error"],
      ["func", "func ${1:name}(${2}) ${3} {\n\t$0\n}", "function"],
      ["pl", "fmt.Println($0)", "print a line"],
    ],
  },
  rust: {
    keywords: "as break const continue crate else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while".split(" "),
    builtins: "println print format vec String Vec HashMap HashSet BTreeMap VecDeque Option Some None Result Ok Err std io stdin read_line trim parse unwrap expect collect iter map len push".split(" "),
    snippets: [
      ["main", "fn main() {\n\t$0\n}", "main function"],
      ["for", "for ${1:i} in 0..${2:n} {\n\t$0\n}", "for loop"],
      ["if", "if ${1:condition} {\n\t$0\n}", "if statement"],
      ["fn", "fn ${1:name}(${2}) ${3:-> ${4:i32} }{\n\t$0\n}", "function"],
      ["readline", "let mut ${1:line} = String::new();\nstd::io::stdin().read_line(&mut ${1:line}).unwrap();", "read a line"],
      ["match", "match ${1:value} {\n\t${2:_} => $0,\n}", "match"],
    ],
  },
  kotlin: {
    keywords: "as break class continue do else false for fun if in interface is null object package return super this throw true try typealias val var when while data".split(" "),
    builtins: "println print readLine listOf mutableListOf mapOf mutableMapOf setOf arrayOf IntArray String Int Long Double split map filter toInt sorted forEach".split(" "),
    snippets: [
      ["main", "fun main() {\n\t$0\n}", "main function"],
      ["for", "for (${1:i} in 0 until ${2:n}) {\n\t$0\n}", "for loop"],
      ["if", "if (${1:condition}) {\n\t$0\n}", "if statement"],
      ["fun", "fun ${1:name}(${2}): ${3:Unit} {\n\t$0\n}", "function"],
      ["when", "when (${1:value}) {\n\t${2:else} -> $0\n}", "when"],
    ],
  },
};
