"""Languages on the compiler page (/compiler). The Challenge and the problem of the week stay
Python-only: nothing here is used by their judging.

Judge0 names the file you run itself (`main_file`) and unpacks the other files next to it.
Its compile command is "<compiler> <compiler_options> <main_file>", so for C, C++, C#, Go,
Java and Kotlin the other source files go in as compiler options to be compiled together.
Rust (`mod x;`), TypeScript (`import`), Python and JavaScript find the other files themselves.

Ids and names are Judge0 CE 1.13.1's. The real ids are looked up from GET /languages by
name, newest version first, so another Judge0 version still works.
"""

import re
from dataclasses import dataclass


@dataclass(frozen=True)
class Language:
    key: str
    label: str
    extensions: tuple[str, ...]
    judge0_name: str  # regex matched against the start of Judge0's language name
    default_id: int
    main_file: str
    compile_together: bool = False  # pass the other source files to the compiler
    options: str = ""
    memory_kb: int = 256_000


LANGUAGES: tuple[Language, ...] = (
    Language("python", "Python", (".py",), r"Python \(3\.", 71, "script.py"),
    Language("cpp", "C++", (".cpp", ".cc", ".cxx", ".hpp", ".h"), r"C\+\+ \(GCC", 54, "main.cpp", True, "-std=c++17 -O2"),
    Language("java", "Java", (".java",), r"Java \(", 62, "Main.java", True, "", 512_000),
    Language("javascript", "JavaScript", (".js",), r"JavaScript \(Node", 63, "script.js"),
    Language("c", "C", (".c",), r"C \(GCC", 50, "main.c", True, "-O2"),
    Language("csharp", "C#", (".cs",), r"C# \(Mono", 51, "Main.cs", True),
    Language("go", "Go", (".go",), r"Go \(", 60, "main.go", True),
    Language("rust", "Rust", (".rs",), r"Rust \(", 73, "main.rs"),
    Language("kotlin", "Kotlin", (".kt",), r"Kotlin \(", 78, "Main.kt", True, "", 512_000),
    Language("typescript", "TypeScript", (".ts",), r"TypeScript \(", 74, "script.ts", False, "--target ES2019 --module commonjs"),
)
BY_KEY = {lang.key: lang for lang in LANGUAGES}

# Judge0's TypeScript has no @types/node, so `require("fs")` wouldn't compile. This goes in
# with every TypeScript run, and the editor uses it for JavaScript/TypeScript IntelliSense.
# console and setTimeout come from TypeScript's own default library.
NODE_GLOBALS_FILE = "node-globals.d.ts"
NODE_GLOBALS_DTS = """interface NodeFs {
  readFileSync(path: number | string, encoding: "utf8" | "utf-8"): string;
  readFileSync(path: number | string): { toString(): string };
  writeFileSync(path: string, data: string): void;
  existsSync(path: string): boolean;
  readdirSync(path: string): string[];
}
interface NodeReadlineInterface {
  on(event: "line", listener: (line: string) => void): NodeReadlineInterface;
  on(event: "close", listener: () => void): NodeReadlineInterface;
  question(query: string, callback: (answer: string) => void): void;
  close(): void;
}
interface NodeReadline {
  createInterface(options: { input: unknown; output?: unknown; terminal?: boolean }): NodeReadlineInterface;
}
declare function require(name: "fs"): NodeFs;
declare function require(name: "readline"): NodeReadline;
declare function require(name: string): any;
declare var module: { exports: any };
declare var __dirname: string;
declare var __filename: string;
declare var process: {
  argv: string[];
  env: { [name: string]: string | undefined };
  exit(code?: number): never;
  stdin: any;
  stdout: { write(text: string): boolean };
  stderr: { write(text: string): boolean };
  hrtime: { (time?: [number, number]): [number, number]; bigint(): bigint };
  memoryUsage(): { rss: number; heapUsed: number; heapTotal: number };
};
"""

# Extensions that can be run. .h/.hpp are C++ headers: included, never run or compiled alone.
HEADER_EXTENSIONS = (".h", ".hpp")


def language_for(filename: str) -> Language | None:
    name = filename.lower()
    if name.endswith(HEADER_EXTENSIONS):
        return None
    for lang in LANGUAGES:
        if name.endswith(lang.extensions):
            return lang
    return None


def _version_key(name: str) -> tuple:
    return tuple(int(n) for n in re.findall(r"\d+", name))


def resolve(judge0_languages: list[dict]) -> dict[str, tuple[int, str]]:
    """{key: (id, Judge0's name)} for every language Judge0 has, newest version of each."""
    out: dict[str, tuple[int, str]] = {}
    for lang in LANGUAGES:
        matches = [
            (int(j["id"]), str(j["name"]))
            for j in judge0_languages
            if isinstance(j, dict) and "id" in j and re.match(lang.judge0_name, str(j.get("name", "")))
        ]
        if matches:
            out[lang.key] = max(matches, key=lambda m: (_version_key(m[1]), m[0]))
    return out
