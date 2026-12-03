// IntelliSense for Python, Java, C++, C, Go, Rust and Kotlin, worked out in the browser (no
// server): members after "." / "::" with types followed through declarations, literals and
// method chains, parameter hints, and hovers, from tables of each language's standard library.
// C# has the real compiler (lib/csharp-roslyn.ts); JavaScript/TypeScript have Monaco's own.
//
// Table rows are written "name(params) -> returns | doc". A name may appear more than once
// (overloads). Return types may use T (the receiver's element type), K and V (a map's key and
// value). "self" returns the receiver's own type.

import type * as Monaco from "monaco-editor";

interface Entry {
  name: string;
  params: string | null; // null = a property / constant / field
  ret: string;
  doc: string;
}

interface Lib {
  monaco: string;
  label: string;
  seps: string[]; // member access: ".", "::", "->"
  modules: Record<string, Entry[]>; // namespaces and static members: math., Math., std::, fmt.
  types: Record<string, Entry[]>; // instance members by type key
  inherit?: Record<string, string[]>;
  globals: Entry[]; // free functions, for hovers and parameter hints
  typeKey: (t: string) => string;
  literal: (expr: string) => string | null;
  declarations: (text: string) => Decl[];
  call?: (name: string) => string | null; // the type a bare call makes: list(...) → list
}

type Decl = { at: number; name: string } & ({ type: string } | { expr: string } | { elemOf: string });

function parseRows(rows: string): Entry[] {
  const out: Entry[] = [];
  for (const raw of rows.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^([\w:!$<>]+?)(\(.*?\))?\s*->\s*([^|]*?)\s*\|\s*(.*)$/.exec(line);
    if (m) out.push({ name: m[1], params: m[2] ?? null, ret: m[3].trim(), doc: m[4].trim() });
  }
  return out;
}

const table = (src: Record<string, string>) => Object.fromEntries(Object.entries(src).map(([k, v]) => [k, parseRows(v)]));

// ------------------------------------------------------------------ type strings

function typeArgs(t: string): string[] {
  const open = t.search(/[<[]/);
  if (open < 0) return [];
  const inner = t.slice(open + 1, t.length - 1);
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const c of inner) {
    if ("<[(".includes(c)) depth++;
    if (">])".includes(c)) depth--;
    if (c === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function substitute(ret: string, recv: string | null, lib: Lib): string {
  if (!recv) return ret;
  if (ret === "self") return recv;
  const args = typeArgs(recv);
  const key = lib.typeKey(recv);
  const isMap = /map|dict|Map|HashMap|BTreeMap|TreeMap|Counter|defaultdict/.test(key);
  const T = (isMap ? args[0] : args[0]) ?? elemDefault(key);
  const K = args[0] ?? "?";
  const V = args[1] ?? "?";
  return ret.replace(/\bT\b/g, T ?? "?").replace(/\bK\b/g, K).replace(/\bV\b/g, V);
}

function elemDefault(key: string): string | null {
  if (key === "str" || key === "String" || key === "string") return key === "str" ? "str" : key === "string" ? "char" : "Char";
  return null;
}

function elementOf(t: string, lib: Lib): string | null {
  const key = lib.typeKey(t);
  if (/\[\]$/.test(t)) return t.slice(0, -2);
  const args = typeArgs(t);
  if (/^(dict|Map|HashMap|TreeMap|LinkedHashMap|map|unordered_map|HashMap|BTreeMap|MutableMap|Counter|defaultdict)$/.test(key)) {
    if (lib.monaco === "python") return args[0] ?? null;
    if (lib.monaco === "java") return `Map.Entry<${args[0] ?? "?"}, ${args[1] ?? "?"}>`;
    if (lib.monaco === "cpp") return `pair<${args[0] ?? "?"}, ${args[1] ?? "?"}>`;
    return args[0] ?? null;
  }
  if (args.length) return args[0];
  return elemDefault(key);
}

function indexOf(t: string, lib: Lib): string | null {
  const key = lib.typeKey(t);
  const args = typeArgs(t);
  if (/^(dict|Map|HashMap|TreeMap|map|unordered_map|MutableMap|Counter|defaultdict|BTreeMap)$/.test(key)) return args[1] ?? null;
  return elementOf(t, lib);
}

// ------------------------------------------------------------------ expressions

function splitTop(s: string, seps: string[]): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  let str: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (str) {
      cur += c;
      if (c === "\\") cur += s[++i] ?? "";
      else if (c === str) str = null;
      continue;
    }
    if (c === '"' || c === "'") str = c;
    if ("([{".includes(c)) depth++;
    if (")]}".includes(c)) depth--;
    const sep = depth === 0 ? seps.find((x) => s.startsWith(x, i)) : undefined;
    if (sep && !(sep === "." && /\d$/.test(cur) && /\d/.test(s[i + 1] ?? ""))) {
      out.push(cur);
      cur = "";
      i += sep.length - 1;
    } else cur += c;
  }
  out.push(cur);
  return out;
}

/** The expression ending at the end of `text`, e.g. `s.strip().split(",")`. */
function extractChain(text: string, seps: string[]): string {
  let i = text.length - 1;
  while (i >= 0 && /\s/.test(text[i])) i--;
  const end = i + 1;
  while (i >= 0) {
    const c = text[i];
    if (c === ")" || c === "]") {
      const open = c === ")" ? "(" : "[";
      let depth = 0;
      for (; i >= 0; i--) {
        if (text[i] === c) depth++;
        else if (text[i] === open && --depth === 0) break;
      }
      i--;
    } else if (c === '"' || c === "'") {
      const q = c;
      i--;
      while (i >= 0 && !(text[i] === q && text[i - 1] !== "\\")) i--;
      i--;
      while (i >= 0 && /[fbrFBR]/.test(text[i]) && !/\w/.test(text[i - 1] ?? "")) i--;
    } else if (c === "!" && /\w/.test(text[i - 1] ?? "")) i--; // Rust macros: vec![…], Kotlin !!
    else if (/\w/.test(c)) i--;
    else {
      const sep = seps.find((sp) => text.slice(i - sp.length + 1, i + 1) === sp);
      if (sep) i -= sep.length;
      else break;
    }
  }
  return text.slice(i + 1, end).trim();
}

class Analysis {
  vars = new Map<string, string>();
  constructor(
    readonly lib: Lib,
    text: string,
  ) {
    const decls = lib.declarations(text).sort((a, b) => a.at - b.at);
    for (const d of decls) {
      let t: string | null = null;
      if ("type" in d) t = d.type;
      else if ("expr" in d) t = this.typeOf(d.expr);
      else {
        const ct = this.typeOf(d.elemOf);
        t = ct ? elementOf(ct, lib) : null;
      }
      if (t) this.vars.set(d.name, t.replace(/\s+/g, " ").trim());
    }
  }

  members(type: string): Entry[] {
    const lib = this.lib;
    const key = lib.typeKey(type);
    const seen = new Set<string>();
    const out: Entry[] = [];
    const add = (k: string) => {
      if (seen.has(k)) return;
      seen.add(k);
      for (const e of lib.types[k] ?? []) out.push(e);
      for (const parent of lib.inherit?.[k] ?? []) add(parent);
    };
    add(key);
    return out;
  }

  /** [type or module name, is it a module?] for an expression, or null. */
  resolve(expr: string): [string, boolean] | null {
    const lib = this.lib;
    const e = expr.trim();
    if (!e) return null;
    const lit = lib.literal(e);
    if (lit) return [lit, false];
    if (lib.modules[e]) return [e, true];
    const segs = splitTop(e, lib.seps).map((x) => x.trim());
    let cur: string | null = null;
    let mod: string | null = null;
    for (let i = 0; i < segs.length; i++) {
      const m = /^([\w$]+!?)\s*(<[^()]*>)?\s*(\(.*\)|\{.*\})?\s*((?:\[[^\]]*\])*)\s*(!!|\?)?$/s.exec(segs[i]);
      if (!m) {
        const l = lib.literal(segs[i]);
        if (i === 0 && l) {
          cur = l;
          continue;
        }
        return null;
      }
      const [, name, , call, idx] = m;
      if (i === 0) {
        const lit0 = lib.literal(segs[i]);
        if (lit0) cur = lit0;
        else if (!call && this.vars.has(name)) cur = this.vars.get(name)!;
        else if (lib.modules[name] && !call) mod = name;
        else if (call) {
          const g = lib.globals.find((x) => x.name === name);
          cur = g ? g.ret : (lib.call?.(name) ?? null);
          if (!cur) return null;
        } else return null;
      } else if (mod) {
        const qualified: string = `${mod}${lib.seps.includes("::") && lib.modules[`${mod}::${name}`] ? "::" : "."}${name}`;
        if (!call && lib.modules[qualified]) {
          mod = qualified;
          continue;
        }
        const entry: Entry | undefined = lib.modules[mod].find((x) => x.name === name);
        if (!entry) {
          if (lib.modules[name]) {
            mod = name;
            continue;
          }
          return null;
        }
        if (!call && entry.params === null && lib.modules[entry.ret] && !lib.types[lib.typeKey(entry.ret)]) {
          mod = entry.ret;
          continue;
        }
        cur = entry.ret;
        mod = null;
      } else {
        if (!cur) return null;
        const entry = this.members(cur).find((x) => x.name === name);
        if (!entry) return null;
        cur = substitute(entry.ret, cur, lib);
      }
      if (idx && cur) for (let k = 0; k < (idx.match(/\[/g) ?? []).length; k++) cur = cur ? indexOf(cur, lib) : null;
      if (cur && cur.includes("?") && !/[<[]/.test(cur)) return null;
    }
    if (mod) return [mod, true];
    return cur ? [cur, false] : null;
  }

  typeOf(expr: string): string | null {
    const r = this.resolve(expr);
    return r && !r[1] ? r[0] : null;
  }
}

// ------------------------------------------------------------------ the libraries

const pyLiteral = (e: string): string | null => {
  if (/^[fFbBrR]{0,2}("""[\s\S]*"""|'''[\s\S]*'''|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')$/.test(e)) return /^[bB]/.test(e) ? "bytes" : "str";
  if (/^-?\d+$/.test(e)) return "int";
  if (/^-?\d*\.\d+(e-?\d+)?$/.test(e)) return "float";
  if (/^(True|False)$/.test(e)) return "bool";
  if (/^\[.*\]$/s.test(e)) {
    const inner = e.slice(1, -1).trim();
    const first = inner.split(",")[0]?.trim();
    const t = first && !/ for /.test(inner) ? pyLiteral(first) : null;
    return t ? `list[${t}]` : "list";
  }
  if (/^\{\s*\}$/.test(e)) return "dict";
  if (/^\{.*:.*\}$/s.test(e)) return "dict";
  if (/^\{.*\}$/s.test(e)) return "set";
  if (/^\(.*\)$/s.test(e) && e.includes(",")) return "tuple";
  return null;
};

const PY_STR = `
capitalize() -> str | First character upper case, the rest lower.
lower() -> str | In lower case.
upper() -> str | In capitals.
title() -> str | Each word capitalised.
swapcase() -> str | Upper ↔ lower case.
strip(chars=None) -> str | Removes spaces (or the given characters) from both ends.
lstrip(chars=None) -> str | Removes spaces from the start.
rstrip(chars=None) -> str | Removes spaces from the end.
split(sep=None, maxsplit=-1) -> list[str] | Splits at sep (default: any run of whitespace). "1 2 3".split() → ['1', '2', '3']
rsplit(sep=None, maxsplit=-1) -> list[str] | Splits from the right.
splitlines(keepends=False) -> list[str] | Splits into lines.
join(iterable) -> str | Joins strings with this one between them: ", ".join(names)
replace(old, new, count=-1) -> str | Every old replaced with new.
find(sub, start=0, end=len) -> int | Where sub first appears, or -1.
rfind(sub, start=0, end=len) -> int | Where sub last appears, or -1.
index(sub, start=0, end=len) -> int | Where sub first appears; ValueError if missing.
count(sub, start=0, end=len) -> int | How many times sub appears (not overlapping).
startswith(prefix, start=0, end=len) -> bool | Whether the string starts with prefix (or one of a tuple).
endswith(suffix, start=0, end=len) -> bool | Whether the string ends with suffix.
isdigit() -> bool | Whether every character is a digit (and there is at least one).
isalpha() -> bool | Whether every character is a letter.
isalnum() -> bool | Whether every character is a letter or digit.
isspace() -> bool | Whether every character is whitespace.
isupper() -> bool | Whether all cased characters are capitals.
islower() -> bool | Whether all cased characters are lower case.
zfill(width) -> str | Pads with zeros on the left: "7".zfill(3) → "007"
center(width, fillchar=' ') -> str | Centres in a field of width.
ljust(width, fillchar=' ') -> str | Left-aligns in a field of width.
rjust(width, fillchar=' ') -> str | Right-aligns in a field of width.
format(*args, **kwargs) -> str | Fills in {} fields. Or use f-strings: f"{x}"
encode(encoding='utf-8') -> bytes | As bytes.
partition(sep) -> tuple | (before, sep, after) at the first sep.
`;

const PY_LIST = `
append(x) -> None | Adds x to the end.
extend(iterable) -> None | Adds every item of iterable to the end.
insert(i, x) -> None | Inserts x before position i.
remove(x) -> None | Removes the first x; ValueError if missing.
pop(i=-1) -> T | Removes and returns the item at i (default: the last).
clear() -> None | Removes everything.
index(x, start=0, end=len) -> int | Where x first appears; ValueError if missing.
count(x) -> int | How many times x appears.
sort(key=None, reverse=False) -> None | Sorts in place. sort(key=len), sort(reverse=True)
reverse() -> None | Reverses in place.
copy() -> self | A shallow copy.
`;

const PY_DICT = `
get(key, default=None) -> V | The value for key, or default if it's missing.
keys() -> list[K] | A view of the keys.
values() -> list[V] | A view of the values.
items() -> list[tuple] | A view of (key, value) pairs: for k, v in d.items():
pop(key, default) -> V | Removes key and returns its value.
popitem() -> tuple | Removes and returns the last (key, value) pair.
setdefault(key, default=None) -> V | d[key], setting it to default first if missing.
update(other) -> None | Adds or replaces entries from another dict.
clear() -> None | Removes everything.
copy() -> self | A shallow copy.
`;

const PY_SET = `
add(x) -> None | Adds x.
remove(x) -> None | Removes x; KeyError if missing.
discard(x) -> None | Removes x if present.
pop() -> T | Removes and returns any element.
clear() -> None | Removes everything.
union(*others) -> self | Everything in either: a | b
intersection(*others) -> self | Only what's in both: a & b
difference(*others) -> self | In this but not the others: a - b
symmetric_difference(other) -> self | In exactly one: a ^ b
issubset(other) -> bool | Whether every element is in other: a <= b
issuperset(other) -> bool | Whether every element of other is here: a >= b
isdisjoint(other) -> bool | Whether they share nothing.
update(*others) -> None | Adds everything from the others.
copy() -> self | A shallow copy.
`;

const PY_MODULES: Record<string, string> = {
  math: `
pi -> float | π = 3.14159…
e -> float | e = 2.71828…
inf -> float | Infinity.
sqrt(x) -> float | The square root.
isqrt(n) -> int | The integer square root (rounded down).
floor(x) -> int | Rounds down.
ceil(x) -> int | Rounds up.
gcd(a, b) -> int | Greatest common divisor.
factorial(n) -> int | n!
comb(n, k) -> int | n choose k.
perm(n, k=None) -> int | Ways to arrange k of n items.
pow(x, y) -> float | x to the power y (as a float).
log(x, base=e) -> float | Logarithm (natural, or in base).
log2(x) -> float | Base-2 logarithm.
log10(x) -> float | Base-10 logarithm.
exp(x) -> float | e to the power x.
sin(x) -> float | Sine (radians).
cos(x) -> float | Cosine (radians).
tan(x) -> float | Tangent (radians).
atan2(y, x) -> float | The angle of the point (x, y).
hypot(*coordinates) -> float | The distance from the origin.
dist(p, q) -> float | The distance between two points.
radians(x) -> float | Degrees to radians.
degrees(x) -> float | Radians to degrees.
fabs(x) -> float | The absolute value as a float.
isclose(a, b, rel_tol=1e-09) -> bool | Whether two floats are nearly equal.
`,
  sys: `
stdin -> TextIO | Standard input. sys.stdin.readline() is faster than input().
stdout -> TextIO | Standard output.
argv -> list[str] | Command-line arguments.
setrecursionlimit(limit) -> None | Allows deeper recursion (default about 1000).
exit(status=0) -> None | Stops the program.
maxsize -> int | The largest list index.
`,
  random: `
random() -> float | A random float in [0, 1).
randint(a, b) -> int | A random int with a <= n <= b.
randrange(start, stop, step=1) -> int | A random int from range(start, stop, step).
choice(seq) -> T | A random element.
choices(population, k=1) -> list | k random elements, with replacement.
sample(population, k) -> list | k different random elements.
shuffle(x) -> None | Shuffles a list in place.
uniform(a, b) -> float | A random float between a and b.
seed(a=None) -> None | Makes the random numbers repeatable.
`,
  collections: `
deque(iterable=(), maxlen=None) -> deque | A double-ended queue: fast appends and pops at both ends.
Counter(iterable) -> Counter | Counts things: Counter("hello")['l'] == 2
defaultdict(default_factory) -> defaultdict | A dict that makes missing values: defaultdict(list)
OrderedDict() -> dict | A dict that remembers insertion order.
namedtuple(typename, field_names) -> type | A tuple with named fields.
`,
  itertools: `
permutations(iterable, r=None) -> list[tuple] | Every ordering (of r items).
combinations(iterable, r) -> list[tuple] | Every choice of r items, in order.
combinations_with_replacement(iterable, r) -> list[tuple] | Choices of r items that may repeat.
product(*iterables, repeat=1) -> list[tuple] | Cartesian product: every combination.
accumulate(iterable, func=operator.add) -> list | Running totals.
chain(*iterables) -> list | One iterable after another.
count(start=0, step=1) -> list[int] | start, start+step, … forever.
cycle(iterable) -> list | Repeats forever.
groupby(iterable, key=None) -> list[tuple] | Runs of equal keys.
islice(iterable, stop) -> list | A slice of any iterable.
zip_longest(*iterables, fillvalue=None) -> list[tuple] | zip that pads the shorter ones.
`,
  heapq: `
heappush(heap, item) -> None | Adds an item to a min-heap (a list).
heappop(heap) -> T | Removes and returns the smallest item.
heapify(x) -> None | Turns a list into a heap in place.
heappushpop(heap, item) -> T | Push then pop, faster.
nlargest(n, iterable, key=None) -> list | The n largest items.
nsmallest(n, iterable, key=None) -> list | The n smallest items.
`,
  bisect: `
bisect_left(a, x) -> int | Where to insert x in sorted a, before equal items.
bisect_right(a, x) -> int | Where to insert x in sorted a, after equal items.
bisect(a, x) -> int | Same as bisect_right.
insort(a, x) -> None | Inserts x into sorted a, keeping it sorted.
`,
  functools: `
lru_cache(maxsize=128) -> decorator | Remembers results: @lru_cache(maxsize=None) for memoised recursion.
reduce(function, iterable, initial) -> T | Combines items one by one: reduce(lambda a, b: a*b, nums)
cmp_to_key(func) -> key | Turns a compare(a, b) function into a sort key.
`,
  string: `
ascii_lowercase -> str | 'abcdefghijklmnopqrstuvwxyz'
ascii_uppercase -> str | 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
ascii_letters -> str | Both cases.
digits -> str | '0123456789'
punctuation -> str | ASCII punctuation characters.
`,
  re: `
match(pattern, string) -> Match | A match at the start of the string, or None.
search(pattern, string) -> Match | The first match anywhere, or None.
fullmatch(pattern, string) -> Match | A match of the whole string, or None.
findall(pattern, string) -> list[str] | Every match.
sub(pattern, repl, string, count=0) -> str | Replaces matches.
split(pattern, string) -> list[str] | Splits at matches.
compile(pattern) -> Pattern | A compiled pattern.
`,
  time: `
time() -> float | Seconds since 1970, as a float.
perf_counter() -> float | A precise clock for timing code.
sleep(secs) -> None | Waits.
`,
  json: `
loads(s) -> dict | Parses JSON text.
dumps(obj, indent=None) -> str | Turns a value into JSON text.
`,
  os: `
listdir(path='.') -> list[str] | The names of the files in a folder.
getcwd() -> str | The current folder.
`,
};

const PY_GLOBALS = `
print(*values, sep=' ', end='\\n', file=sys.stdout) -> None | Prints the values, separated by sep, followed by end.
input(prompt='') -> str | Reads a line of input (from the INPUT tab), without the new line.
len(obj) -> int | The number of items.
range(start, stop, step=1) -> range | start, start+step, … up to (not including) stop. range(n) is 0…n-1.
int(x=0, base=10) -> int | Converts to an int: int("42"), int("ff", 16)
float(x=0) -> float | Converts to a float.
str(object='') -> str | Converts to text.
bool(x) -> bool | Converts to True/False.
list(iterable=()) -> list | A new list.
dict(**kwargs) -> dict | A new dict.
set(iterable=()) -> set | A new set.
tuple(iterable=()) -> tuple | A new tuple.
sorted(iterable, key=None, reverse=False) -> list | A new sorted list.
reversed(seq) -> list | The items in reverse order.
enumerate(iterable, start=0) -> list[tuple] | (index, item) pairs: for i, x in enumerate(xs):
zip(*iterables) -> list[tuple] | Pairs items up: for a, b in zip(xs, ys):
map(function, iterable) -> list | Applies function to each item: list(map(int, input().split()))
filter(function, iterable) -> list | The items for which function is true.
sum(iterable, start=0) -> int | The total.
min(iterable, key=None) -> T | The smallest item (or smallest argument).
max(iterable, key=None) -> T | The largest item (or largest argument).
abs(x) -> int | The absolute value.
round(number, ndigits=None) -> int | Rounds (to ndigits decimals). Ties go to even: round(2.5) == 2.
pow(base, exp, mod=None) -> int | base ** exp, optionally % mod (fast).
divmod(a, b) -> tuple | (a // b, a % b)
ord(c) -> int | The code of a character: ord('a') == 97
chr(i) -> str | The character with a code: chr(97) == 'a'
hex(x) -> str | In hexadecimal: '0xff'
bin(x) -> str | In binary: '0b101'
any(iterable) -> bool | Whether any item is true.
all(iterable) -> bool | Whether every item is true.
isinstance(obj, classinfo) -> bool | Whether obj is of a type.
open(file, mode='r', encoding=None) -> TextIO | Opens a file: with open("data.txt") as f:
type(object) -> type | The type of an object.
id(object) -> int | A unique number for an object.
hash(object) -> int | The hash of an object.
iter(object) -> iterator | An iterator.
next(iterator, default) -> T | The next item.
`;

const PY_FILE = `
read(size=-1) -> str | Reads everything (or size characters).
readline() -> str | Reads one line, with its new line.
readlines() -> list[str] | Reads every line into a list.
write(s) -> int | Writes text.
close() -> None | Closes the file.
`;

const python: Lib = {
  monaco: "python",
  label: "Python",
  seps: ["."],
  modules: table(PY_MODULES),
  types: table({
    str: PY_STR,
    list: PY_LIST,
    dict: PY_DICT,
    defaultdict: PY_DICT,
    Counter: PY_DICT + "\nmost_common(n=None) -> list[tuple] | The n most common (element, count) pairs.\nelements() -> list | Each element repeated by its count.\ntotal() -> int | The sum of the counts.",
    set: PY_SET,
    deque: PY_LIST + "\nappendleft(x) -> None | Adds x at the front.\npopleft() -> T | Removes and returns the first item.\nextendleft(iterable) -> None | Adds items at the front.\nrotate(n=1) -> None | Rotates n steps to the right.",
    TextIO: PY_FILE,
    int: "bit_length() -> int | How many bits the number needs.\nto_bytes(length, byteorder) -> bytes | As bytes.",
    float: "is_integer() -> bool | Whether it has no fractional part.\nas_integer_ratio() -> tuple | A fraction equal to it.",
    tuple: "count(x) -> int | How many times x appears.\nindex(x) -> int | Where x first appears.",
    Match: "group(n=0) -> str | The text matched (or by group n).\ngroups() -> tuple | Every group's text.\nstart() -> int | Where the match starts.\nend() -> int | Where it ends.",
  }),
  globals: parseRows(PY_GLOBALS),
  typeKey: (t) => t.replace(/\[.*$/, "").trim(),
  literal: pyLiteral,
  call: (n) => (["list", "dict", "set", "str", "int", "float", "tuple", "deque", "Counter", "defaultdict"].includes(n) ? n : null),
  declarations(text) {
    const out: Decl[] = [];
    let m: RegExpExecArray | null;
    const assign = /^[ \t]*([A-Za-z_]\w*)\s*(?::\s*([\w[\], ]+))?\s*=(?!=)\s*(.+)$/gm;
    while ((m = assign.exec(text))) out.push(m[2] ? { at: m.index, name: m[1], type: m[2] } : { at: m.index, name: m[1], expr: m[3].trim() });
    const param = /def\s+\w+\s*\(([^)]*)\)/g;
    while ((m = param.exec(text)))
      for (const p of m[1].split(",")) {
        const pm = /^\s*(\w+)\s*:\s*([\w[\], ]+?)\s*(=.*)?$/.exec(p);
        if (pm) out.push({ at: m.index, name: pm[1], type: pm[2] });
      }
    const forLoop = /^[ \t]*for\s+([A-Za-z_]\w*)\s+in\s+(.+):\s*$/gm;
    while ((m = forLoop.exec(text))) out.push({ at: m.index, name: m[1], elemOf: m[2] });
    const withOpen = /with\s+open\(.*?\)\s+as\s+(\w+)/g;
    while ((m = withOpen.exec(text))) out.push({ at: m.index, name: m[1], type: "TextIO" });
    return out;
  },
};

// ---- Java

const JAVA_COLLECTION = `
size() -> int | The number of elements.
isEmpty() -> boolean | Whether there are no elements.
contains(Object o) -> boolean | Whether the collection contains o.
add(E e) -> boolean | Adds an element.
remove(Object o) -> boolean | Removes one instance of o.
clear() -> void | Removes everything.
addAll(Collection c) -> boolean | Adds every element of c.
stream() -> Stream<T> | A stream over the elements: list.stream().filter(...).collect(...)
forEach(Consumer action) -> void | Runs the action on each element.
toArray() -> Object[] | The elements as an array.
`;

const java: Lib = {
  monaco: "java",
  label: "Java",
  seps: ["."],
  modules: table({
    Math: `
abs(int a) -> int | The absolute value.
max(int a, int b) -> int | The larger value.
min(int a, int b) -> int | The smaller value.
pow(double a, double b) -> double | a to the power b.
sqrt(double a) -> double | The square root.
cbrt(double a) -> double | The cube root.
floor(double a) -> double | Rounds down.
ceil(double a) -> double | Rounds up.
round(double a) -> long | Rounds to the nearest.
random() -> double | A random double in [0, 1).
floorMod(int x, int y) -> int | Modulo that is never negative.
floorDiv(int x, int y) -> int | Division rounding down.
log(double a) -> double | The natural logarithm.
log10(double a) -> double | The base-10 logarithm.
hypot(double x, double y) -> double | sqrt(x² + y²).
PI -> double | π
E -> double | e
`,
    Integer: `
parseInt(String s) -> int | Text to an int. NumberFormatException if it isn't one.
parseInt(String s, int radix) -> int | Text in a base to an int.
valueOf(int i) -> Integer | The boxed Integer.
toString(int i) -> String | An int as text.
toBinaryString(int i) -> String | In binary.
toHexString(int i) -> String | In hexadecimal.
bitCount(int i) -> int | How many 1 bits.
compare(int x, int y) -> int | Negative, zero or positive.
MAX_VALUE -> int | 2147483647
MIN_VALUE -> int | -2147483648
`,
    Long: `
parseLong(String s) -> long | Text to a long.
toString(long i) -> String | A long as text.
MAX_VALUE -> long | 9223372036854775807
MIN_VALUE -> long | -9223372036854775808
`,
    Double: `
parseDouble(String s) -> double | Text to a double.
toString(double d) -> String | A double as text.
compare(double a, double b) -> int | Negative, zero or positive.
MAX_VALUE -> double | The largest double.
`,
    Character: `
isDigit(char ch) -> boolean | Whether ch is a digit.
isLetter(char ch) -> boolean | Whether ch is a letter.
isLetterOrDigit(char ch) -> boolean | Whether ch is a letter or digit.
isWhitespace(char ch) -> boolean | Whether ch is whitespace.
isUpperCase(char ch) -> boolean | Whether ch is a capital.
isLowerCase(char ch) -> boolean | Whether ch is lower case.
toUpperCase(char ch) -> char | The capital of ch.
toLowerCase(char ch) -> char | The lower case of ch.
getNumericValue(char ch) -> int | '7' → 7
`,
    String: `
valueOf(Object obj) -> String | Any value as text.
join(CharSequence delimiter, Iterable elements) -> String | Joins with a delimiter: String.join(", ", list)
format(String format, Object... args) -> String | printf-style formatting: String.format("%.2f", x)
`,
    Arrays: `
sort(int[] a) -> void | Sorts the array in place.
sort(T[] a, Comparator c) -> void | Sorts with a comparator.
fill(int[] a, int val) -> void | Sets every element to val.
toString(int[] a) -> String | "[1, 2, 3]"
asList(T... a) -> List<T> | A fixed-size list view of the values.
copyOf(int[] original, int newLength) -> int[] | A copy, cut or padded.
copyOfRange(int[] original, int from, int to) -> int[] | A copy of part of the array.
binarySearch(int[] a, int key) -> int | Finds key in a sorted array (negative if missing).
equals(int[] a, int[] b) -> boolean | Whether the arrays have equal elements.
stream(int[] array) -> IntStream | A stream over the array.
`,
    Collections: `
sort(List list) -> void | Sorts the list in place.
reverse(List list) -> void | Reverses the list in place.
max(Collection coll) -> T | The largest element.
min(Collection coll) -> T | The smallest element.
shuffle(List list) -> void | Shuffles the list.
swap(List list, int i, int j) -> void | Swaps two elements.
frequency(Collection c, Object o) -> int | How many times o appears.
reverseOrder() -> Comparator | A comparator for descending order.
unmodifiableList(List list) -> List<T> | A read-only view.
`,
    System: `
out -> PrintStream | Standard output: System.out.println(x)
in -> InputStream | Standard input: new Scanner(System.in)
err -> PrintStream | Standard error.
currentTimeMillis() -> long | The time in ms since 1970.
nanoTime() -> long | A precise clock for timing code.
exit(int status) -> void | Stops the program.
arraycopy(Object src, int srcPos, Object dest, int destPos, int length) -> void | Copies part of an array.
`,
    List: "of(E... elements) -> List<E> | An unmodifiable list of the elements.",
    Map: "of(K k1, V v1) -> Map<K, V> | An unmodifiable map.\nEntry -> Map.Entry | A key-value pair.",
  }),
  types: table({
    String: `
length() -> int | The number of characters.
charAt(int index) -> char | The character at index.
substring(int beginIndex) -> String | From beginIndex to the end.
substring(int beginIndex, int endIndex) -> String | From beginIndex up to (not including) endIndex.
indexOf(String str) -> int | Where str first appears, or -1.
lastIndexOf(String str) -> int | Where str last appears, or -1.
contains(CharSequence s) -> boolean | Whether s appears.
equals(Object other) -> boolean | Whether the text is equal. Use this, not ==.
equalsIgnoreCase(String other) -> boolean | Equal ignoring case.
compareTo(String other) -> int | Orders alphabetically: negative, zero or positive.
startsWith(String prefix) -> boolean | Whether it starts with prefix.
endsWith(String suffix) -> boolean | Whether it ends with suffix.
toUpperCase() -> String | In capitals.
toLowerCase() -> String | In lower case.
trim() -> String | Without spaces at either end.
split(String regex) -> String[] | Splits at a regex: line.split(" ") or line.split("\\\\s+")
replace(CharSequence target, CharSequence replacement) -> String | Every target replaced.
toCharArray() -> char[] | The characters as an array.
isEmpty() -> boolean | Whether the length is 0.
repeat(int count) -> String | The string count times (Java 11+).
chars() -> IntStream | The characters as a stream.
`,
    StringBuilder: `
append(Object obj) -> StringBuilder | Adds to the end.
insert(int offset, Object obj) -> StringBuilder | Inserts at offset.
reverse() -> StringBuilder | Reverses in place.
length() -> int | The current length.
charAt(int index) -> char | The character at index.
setCharAt(int index, char ch) -> void | Changes one character.
deleteCharAt(int index) -> StringBuilder | Removes one character.
toString() -> String | The text built so far.
`,
    Scanner: `
nextInt() -> int | Reads the next int.
nextLong() -> long | Reads the next long.
nextDouble() -> double | Reads the next double.
next() -> String | Reads the next word.
nextLine() -> String | Reads the rest of the line.
hasNext() -> boolean | Whether there's more input.
hasNextInt() -> boolean | Whether the next token is an int.
hasNextLine() -> boolean | Whether there's another line.
close() -> void | Closes the scanner.
`,
    BufferedReader: "readLine() -> String | Reads a line, or null at the end.\nread() -> int | Reads one character.\nclose() -> void | Closes the reader.",
    PrintStream: `
println(Object x) -> void | Prints x and a new line.
print(Object x) -> void | Prints x.
printf(String format, Object... args) -> PrintStream | Formatted output: printf("%d %.2f%n", n, x)
flush() -> void | Sends anything buffered.
`,
    List: `
get(int index) -> T | The element at index.
set(int index, E element) -> T | Replaces the element at index.
add(int index, E element) -> void | Inserts at index.
remove(int index) -> T | Removes and returns the element at index.
indexOf(Object o) -> int | Where o first appears, or -1.
lastIndexOf(Object o) -> int | Where o last appears, or -1.
subList(int from, int to) -> List<T> | A view of part of the list.
sort(Comparator c) -> void | Sorts in place: list.sort(null) for natural order.
` + JAVA_COLLECTION,
    Set: JAVA_COLLECTION,
    Collection: JAVA_COLLECTION,
    Map: `
get(Object key) -> V | The value for key, or null.
put(K key, V value) -> V | Adds or replaces an entry.
getOrDefault(Object key, V defaultValue) -> V | The value, or defaultValue if missing.
containsKey(Object key) -> boolean | Whether there's an entry for key.
containsValue(Object value) -> boolean | Whether any entry has value.
remove(Object key) -> V | Removes an entry.
size() -> int | The number of entries.
isEmpty() -> boolean | Whether there are no entries.
keySet() -> Set<K> | The keys.
values() -> Collection<V> | The values.
entrySet() -> Set<Map.Entry<K, V>> | The entries: for (var e : map.entrySet())
merge(K key, V value, BiFunction f) -> V | Combines with the existing value: map.merge(k, 1, Integer::sum)
putIfAbsent(K key, V value) -> V | Adds only if the key is missing.
`,
    "Map.Entry": "getKey() -> K | The entry's key.\ngetValue() -> V | The entry's value.\nsetValue(V value) -> V | Changes the value.",
    Deque: `
push(E e) -> void | Adds at the front (stack push).
pop() -> T | Removes the front (stack pop).
peek() -> T | The front element, or null.
offer(E e) -> boolean | Adds at the back (queue).
poll() -> T | Removes the front, or null (queue).
addFirst(E e) -> void | Adds at the front.
addLast(E e) -> void | Adds at the back.
pollFirst() -> T | Removes the front.
pollLast() -> T | Removes the back.
peekFirst() -> T | The front element.
peekLast() -> T | The back element.
` + JAVA_COLLECTION,
    PriorityQueue: "offer(E e) -> boolean | Adds an element.\npoll() -> T | Removes the smallest (head).\npeek() -> T | The smallest, without removing it.\n" + JAVA_COLLECTION,
    Stream: `
filter(Predicate p) -> Stream<T> | The elements that match.
map(Function f) -> Stream<?> | Transforms each element.
mapToInt(ToIntFunction f) -> IntStream | Transforms to ints.
sorted() -> Stream<T> | In sorted order.
distinct() -> Stream<T> | Without duplicates.
limit(long n) -> Stream<T> | The first n.
collect(Collector c) -> List<T> | Gathers the results: .collect(Collectors.toList())
toList() -> List<T> | Into a list (Java 16+).
count() -> long | How many elements.
forEach(Consumer action) -> void | Runs an action on each.
anyMatch(Predicate p) -> boolean | Whether any element matches.
allMatch(Predicate p) -> boolean | Whether every element matches.
reduce(T identity, BinaryOperator op) -> T | Combines the elements.
`,
    IntStream: "sum() -> int | The total.\nmax() -> OptionalInt | The largest.\nmin() -> OptionalInt | The smallest.\naverage() -> OptionalDouble | The mean.\ntoArray() -> int[] | As an array.\ncount() -> long | How many.\nboxed() -> Stream<Integer> | As a Stream<Integer>.",
    array: "length -> int | The number of elements (a field, no brackets).\nclone() -> self | A copy of the array.",
    Integer: "intValue() -> int | As an int.\ncompareTo(Integer other) -> int | Orders two Integers.\nequals(Object o) -> boolean | Whether equal (use this, not ==, for Integers).",
  }),
  inherit: { ArrayList: ["List"], LinkedList: ["List", "Deque"], HashSet: ["Set"], TreeSet: ["Set"], LinkedHashSet: ["Set"], HashMap: ["Map"], TreeMap: ["Map"], LinkedHashMap: ["Map"], ArrayDeque: ["Deque"], Queue: ["Deque"], Stack: ["List", "Deque"] },
  globals: [],
  typeKey: (t) => (/\[\]$/.test(t.trim()) ? "array" : t.replace(/<.*$/, "").trim()),
  literal: (e) => (/^"(?:[^"\\]|\\.)*"$/.test(e) ? "String" : /^'.'$/.test(e) ? "char" : /^-?\d+$/.test(e) ? "int" : null),
  declarations(text) {
    const out: Decl[] = [];
    let m: RegExpExecArray | null;
    const typed = /(?<![\w.])((?:[A-Z][\w.]*|int|long|double|char|boolean|float|short|byte)(?:\s*<[^;=(){}]*?>)?(?:\s*\[\s*\])*)\s+([A-Za-z_]\w*)\s*(?==[^=]|;|,|\)|:)/g;
    while ((m = typed.exec(text))) if (!["return", "new", "else", "class", "throws"].includes(m[1])) out.push({ at: m.index, name: m[2], type: m[1].replace(/\s+/g, "") });
    const varDecl = /\bvar\s+(\w+)\s*=\s*new\s+([\w.]+(?:<[^>]*>)?)/g;
    while ((m = varDecl.exec(text))) out.push({ at: m.index, name: m[1], type: m[2] });
    return out;
  },
};

// ---- C++

const CPP_SEQ = `
size() -> size_t | The number of elements.
empty() -> bool | Whether there are no elements.
clear() -> void | Removes everything.
begin() -> iterator | An iterator to the first element.
end() -> iterator | An iterator past the last element.
`;

const cpp: Lib = {
  monaco: "cpp",
  label: "C++",
  seps: [".", "::", "->"],
  modules: table({
    std: `
sort(RandomIt first, RandomIt last) -> void | Sorts a range: sort(v.begin(), v.end())
sort(RandomIt first, RandomIt last, Compare comp) -> void | Sorts with a comparison: greater<int>()
reverse(BidirIt first, BidirIt last) -> void | Reverses a range.
max(const T& a, const T& b) -> T | The larger value.
min(const T& a, const T& b) -> T | The smaller value.
swap(T& a, T& b) -> void | Swaps two values.
abs(int n) -> int | The absolute value.
find(InputIt first, InputIt last, const T& value) -> iterator | The first match, or last.
count(InputIt first, InputIt last, const T& value) -> long | How many times value appears.
accumulate(InputIt first, InputIt last, T init) -> T | The total (needs <numeric>).
lower_bound(ForwardIt first, ForwardIt last, const T& value) -> iterator | The first element >= value in a sorted range.
upper_bound(ForwardIt first, ForwardIt last, const T& value) -> iterator | The first element > value.
binary_search(ForwardIt first, ForwardIt last, const T& value) -> bool | Whether value is in a sorted range.
max_element(ForwardIt first, ForwardIt last) -> iterator | An iterator to the largest element.
min_element(ForwardIt first, ForwardIt last) -> iterator | An iterator to the smallest element.
unique(ForwardIt first, ForwardIt last) -> iterator | Removes consecutive duplicates.
next_permutation(BidirIt first, BidirIt last) -> bool | The next ordering; false after the last.
fill(ForwardIt first, ForwardIt last, const T& value) -> void | Sets every element.
getline(istream& in, string& str) -> istream | Reads a whole line into str.
to_string(int value) -> string | A number as text.
stoi(const string& str) -> int | Text to an int.
stoll(const string& str) -> long long | Text to a long long.
stod(const string& str) -> double | Text to a double.
gcd(M m, N n) -> int | Greatest common divisor (C++17).
make_pair(T1 a, T2 b) -> pair | A pair.
sqrt(double x) -> double | The square root.
pow(double base, double exp) -> double | base to the power exp.
cin -> istream | Standard input: cin >> x
cout -> ostream | Standard output: cout << x << endl
cerr -> ostream | Standard error.
endl -> manipulator | A new line, and flushes. '\\n' is faster.
string -> string | Text.
vector -> vector | A resizable array.
map -> map | A sorted key → value map.
unordered_map -> unordered_map | A hash map.
set -> set | A sorted set.
unordered_set -> unordered_set | A hash set.
pair -> pair | Two values: .first and .second
queue -> queue | First in, first out.
stack -> stack | Last in, first out.
priority_queue -> priority_queue | A max-heap.
deque -> deque | A double-ended queue.
ios -> ios | ios::sync_with_stdio(false) makes cin/cout faster.
`,
  }),
  types: table({
    string: `
length() -> size_t | The number of characters.
substr(size_t pos, size_t len) -> string | Part of the string.
find(const string& str) -> size_t | Where str first appears, or string::npos.
rfind(const string& str) -> size_t | Where str last appears, or string::npos.
push_back(char c) -> void | Adds a character.
pop_back() -> void | Removes the last character.
append(const string& str) -> string | Adds text to the end.
insert(size_t pos, const string& str) -> string | Inserts text.
erase(size_t pos, size_t len) -> string | Removes characters.
replace(size_t pos, size_t len, const string& str) -> string | Replaces part.
c_str() -> const char* | As a C string.
compare(const string& str) -> int | Orders against str.
front() -> char | The first character.
back() -> char | The last character.
` + CPP_SEQ,
    vector: `
push_back(const T& value) -> void | Adds to the end.
emplace_back(Args... args) -> void | Builds an element at the end.
pop_back() -> void | Removes the last element.
back() -> T | The last element.
front() -> T | The first element.
at(size_t pos) -> T | The element at pos, with bounds checking.
resize(size_t count) -> void | Changes the size.
reserve(size_t cap) -> void | Reserves room.
insert(iterator pos, const T& value) -> iterator | Inserts before pos.
erase(iterator pos) -> iterator | Removes the element at pos.
assign(size_t count, const T& value) -> void | Replaces the contents.
` + CPP_SEQ,
    map: `
insert(const pair& value) -> pair | Inserts an entry.
find(const K& key) -> iterator | The entry for key, or end().
count(const K& key) -> size_t | 1 if key is present, else 0.
erase(const K& key) -> size_t | Removes key.
at(const K& key) -> V | The value for key (throws if missing).
lower_bound(const K& key) -> iterator | The first entry with key >= key.
upper_bound(const K& key) -> iterator | The first entry with key > key.
contains(const K& key) -> bool | Whether key is present (C++20).
` + CPP_SEQ,
    set: `
insert(const T& value) -> pair | Inserts a value.
find(const T& value) -> iterator | The value, or end().
count(const T& value) -> size_t | 1 if present, else 0.
erase(const T& value) -> size_t | Removes value.
lower_bound(const T& value) -> iterator | The first element >= value.
upper_bound(const T& value) -> iterator | The first element > value.
` + CPP_SEQ,
    pair: "first -> K | The first value.\nsecond -> V | The second value.",
    queue: "push(const T& value) -> void | Adds at the back.\npop() -> void | Removes the front.\nfront() -> T | The front element.\nback() -> T | The back element.\nsize() -> size_t | The number of elements.\nempty() -> bool | Whether it's empty.",
    stack: "push(const T& value) -> void | Puts on top.\npop() -> void | Removes the top.\ntop() -> T | The top element.\nsize() -> size_t | The number of elements.\nempty() -> bool | Whether it's empty.",
    priority_queue: "push(const T& value) -> void | Adds an element.\npop() -> void | Removes the top (largest).\ntop() -> T | The largest element.\nsize() -> size_t | The number of elements.\nempty() -> bool | Whether it's empty.",
    deque: "push_back(const T& value) -> void | Adds at the back.\npush_front(const T& value) -> void | Adds at the front.\npop_back() -> void | Removes the back.\npop_front() -> void | Removes the front.\nfront() -> T | The front.\nback() -> T | The back.\n" + CPP_SEQ,
    istream: "ignore() -> istream | Skips a character (e.g. the new line before getline).\neof() -> bool | Whether the input ended.",
    ostream: "flush() -> ostream | Sends anything buffered.",
    ios: "sync_with_stdio(bool sync) -> bool | ios::sync_with_stdio(false) makes cin/cout much faster.",
  }),
  inherit: { unordered_map: ["map"], multimap: ["map"], unordered_set: ["set"], multiset: ["set"] },
  globals: [],
  typeKey: (t) => t.replace(/^std::/, "").replace(/<.*$/, "").replace(/[&*\s]|const/g, "").trim(),
  literal: (e) => (/^"(?:[^"\\]|\\.)*"s?$/.test(e) ? "string" : null),
  declarations(text) {
    const out: Decl[] = [];
    let m: RegExpExecArray | null;
    const typed = /(?<![\w.])((?:std::)?(?:string|vector|map|unordered_map|set|unordered_set|multiset|multimap|pair|queue|stack|priority_queue|deque)(?:\s*<[^;=(){}]*?>)?)\s*[&*]?\s+([A-Za-z_]\w*)\s*(?=[=;,()\[{]|$)/gm;
    while ((m = typed.exec(text))) out.push({ at: m.index, name: m[2], type: m[1].replace(/\s+/g, "") });
    const rangeFor = /for\s*\(\s*(?:const\s+)?auto\s*&?\s*([A-Za-z_]\w*)\s*:\s*([^)]+)\)/g;
    while ((m = rangeFor.exec(text))) out.push({ at: m.index, name: m[1], elemOf: m[2] });
    return out;
  },
};

// ---- C (functions only: C has no members)

const cLib: Lib = {
  monaco: "c",
  label: "C",
  seps: [".", "->"],
  modules: {},
  types: {},
  globals: parseRows(`
printf(const char *format, ...) -> int | Prints formatted output: printf("%d %s\\n", n, s). %d int, %ld long, %lld long long, %f double, %c char, %s string.
scanf(const char *format, ...) -> int | Reads formatted input: scanf("%d", &n). Returns how many were read.
fgets(char *str, int n, FILE *stream) -> char* | Reads a line (with its new line) into str: fgets(buf, sizeof buf, stdin)
puts(const char *s) -> int | Prints s and a new line.
putchar(int c) -> int | Prints one character.
getchar() -> int | Reads one character, or EOF.
sprintf(char *str, const char *format, ...) -> int | printf into a string.
strlen(const char *s) -> size_t | The length of a string (not counting the '\\0').
strcpy(char *dest, const char *src) -> char* | Copies a string.
strncpy(char *dest, const char *src, size_t n) -> char* | Copies at most n characters.
strcat(char *dest, const char *src) -> char* | Appends src to dest.
strcmp(const char *a, const char *b) -> int | Compares strings: 0 if equal.
strncmp(const char *a, const char *b, size_t n) -> int | Compares the first n characters.
strchr(const char *s, int c) -> char* | The first c in s, or NULL.
strstr(const char *haystack, const char *needle) -> char* | The first needle in haystack, or NULL.
strcspn(const char *s, const char *reject) -> size_t | The length of the start of s with none of reject: s[strcspn(s, "\\n")] = 0 strips the new line.
memset(void *s, int c, size_t n) -> void* | Sets n bytes to c: memset(arr, 0, sizeof arr)
memcpy(void *dest, const void *src, size_t n) -> void* | Copies n bytes.
malloc(size_t size) -> void* | Allocates memory: int *a = malloc(n * sizeof(int));
calloc(size_t count, size_t size) -> void* | Allocates zeroed memory.
realloc(void *ptr, size_t size) -> void* | Resizes an allocation.
free(void *ptr) -> void | Frees memory from malloc.
qsort(void *base, size_t n, size_t size, int (*cmp)(const void*, const void*)) -> void | Sorts an array with a comparison function.
abs(int n) -> int | The absolute value.
atoi(const char *s) -> int | Text to an int.
atol(const char *s) -> long | Text to a long.
atof(const char *s) -> double | Text to a double.
rand() -> int | A random int from 0 to RAND_MAX.
srand(unsigned seed) -> void | Seeds rand(): srand(time(NULL))
exit(int status) -> void | Stops the program.
sqrt(double x) -> double | The square root (math.h).
pow(double x, double y) -> double | x to the power y (math.h).
fabs(double x) -> double | The absolute value of a double.
floor(double x) -> double | Rounds down.
ceil(double x) -> double | Rounds up.
isdigit(int c) -> int | Whether c is a digit (ctype.h).
isalpha(int c) -> int | Whether c is a letter.
isspace(int c) -> int | Whether c is whitespace.
isupper(int c) -> int | Whether c is a capital.
islower(int c) -> int | Whether c is lower case.
toupper(int c) -> int | The capital of c.
tolower(int c) -> int | The lower case of c.
`),
  typeKey: (t) => t,
  literal: () => null,
  declarations: () => [],
};

// ---- Go

const goLib: Lib = {
  monaco: "go",
  label: "Go",
  seps: ["."],
  modules: table({
    fmt: `
Println(a ...interface{}) -> (int, error) | Prints the values with spaces between and a new line.
Printf(format string, a ...interface{}) -> (int, error) | Formatted output: fmt.Printf("%d %s\\n", n, s). %v prints anything.
Print(a ...interface{}) -> (int, error) | Prints the values.
Sprintf(format string, a ...interface{}) -> string | Formats into a string.
Sprint(a ...interface{}) -> string | The values as a string.
Scan(a ...interface{}) -> (int, error) | Reads space-separated values: fmt.Scan(&n)
Scanln(a ...interface{}) -> (int, error) | Reads values from one line.
Scanf(format string, a ...interface{}) -> (int, error) | Formatted input.
Fprintln(w io.Writer, a ...interface{}) -> (int, error) | Println to a writer (e.g. a bufio.Writer).
Fprintf(w io.Writer, format string, a ...interface{}) -> (int, error) | Printf to a writer.
Errorf(format string, a ...interface{}) -> error | A formatted error.
`,
    strings: `
Split(s, sep string) -> []string | Splits at sep.
Fields(s string) -> []string | Splits at runs of whitespace.
Join(elems []string, sep string) -> string | Joins with sep between.
TrimSpace(s string) -> string | Without whitespace at either end.
Trim(s, cutset string) -> string | Without the given characters at either end.
Contains(s, substr string) -> bool | Whether substr appears.
Index(s, substr string) -> int | Where substr first appears, or -1.
HasPrefix(s, prefix string) -> bool | Whether s starts with prefix.
HasSuffix(s, suffix string) -> bool | Whether s ends with suffix.
Replace(s, old, new string, n int) -> string | Replaces n times (-1 for all).
ReplaceAll(s, old, new string) -> string | Replaces every old.
ToUpper(s string) -> string | In capitals.
ToLower(s string) -> string | In lower case.
Repeat(s string, count int) -> string | s count times.
Count(s, substr string) -> int | How many times substr appears.
Builder -> strings.Builder | Builds a string efficiently: var sb strings.Builder
`,
    strconv: `
Atoi(s string) -> (int, error) | Text to an int: n, err := strconv.Atoi(s)
Itoa(i int) -> string | An int as text.
ParseInt(s string, base int, bitSize int) -> (int64, error) | Text to an int64.
ParseFloat(s string, bitSize int) -> (float64, error) | Text to a float64.
FormatInt(i int64, base int) -> string | An int64 as text in a base.
Quote(s string) -> string | A quoted Go string literal.
`,
    sort: `
Ints(x []int) -> void | Sorts ints ascending in place.
Strings(x []string) -> void | Sorts strings in place.
Float64s(x []float64) -> void | Sorts float64s in place.
Slice(x interface{}, less func(i, j int) bool) -> void | Sorts with a less function: sort.Slice(a, func(i, j int) bool { return a[i] < a[j] })
SearchInts(a []int, x int) -> int | Where x is or would be in sorted a.
Sort(data sort.Interface) -> void | Sorts a sort.Interface.
`,
    math: `
Sqrt(x float64) -> float64 | The square root.
Pow(x, y float64) -> float64 | x to the power y.
Abs(x float64) -> float64 | The absolute value.
Max(x, y float64) -> float64 | The larger value.
Min(x, y float64) -> float64 | The smaller value.
Floor(x float64) -> float64 | Rounds down.
Ceil(x float64) -> float64 | Rounds up.
Round(x float64) -> float64 | Rounds to the nearest.
Log(x float64) -> float64 | The natural logarithm.
Inf(sign int) -> float64 | +∞ or -∞.
MaxInt64 -> int64 | The largest int64.
MinInt64 -> int64 | The smallest int64.
MaxInt32 -> int32 | The largest int32.
Pi -> float64 | π
`,
    os: `
Stdin -> *os.File | Standard input.
Stdout -> *os.File | Standard output.
Exit(code int) -> void | Stops the program.
Args -> []string | Command-line arguments.
ReadFile(name string) -> ([]byte, error) | Reads a whole file (Go 1.16+; on Judge0's Go 1.13 use ioutil.ReadFile).
Open(name string) -> (*os.File, error) | Opens a file.
`,
    bufio: `
NewScanner(r io.Reader) -> *bufio.Scanner | Reads input line by line: sc := bufio.NewScanner(os.Stdin)
NewReader(rd io.Reader) -> *bufio.Reader | A buffered reader.
NewWriter(w io.Writer) -> *bufio.Writer | A buffered writer: much faster output. Remember Flush().
ScanWords -> SplitFunc | sc.Split(bufio.ScanWords) reads word by word.
ScanLines -> SplitFunc | The default: line by line.
`,
    unicode: `
IsDigit(r rune) -> bool | Whether r is a digit.
IsLetter(r rune) -> bool | Whether r is a letter.
IsSpace(r rune) -> bool | Whether r is whitespace.
IsUpper(r rune) -> bool | Whether r is a capital.
ToUpper(r rune) -> rune | The capital of r.
ToLower(r rune) -> rune | The lower case of r.
`,
  }),
  types: table({
    Scanner: "Scan() -> bool | Reads the next line (or word); false at the end: for sc.Scan() {…}\nText() -> string | The line just read.\nSplit(split SplitFunc) -> void | How to split: sc.Split(bufio.ScanWords)\nBuffer(buf []byte, max int) -> void | Allows longer lines: sc.Buffer(make([]byte, 1024*1024), 1024*1024)\nErr() -> error | The first error, if any.",
    Reader: "ReadString(delim byte) -> (string, error) | Reads up to and including delim: r.ReadString('\\n')\nReadRune() -> (rune, int, error) | Reads one character.",
    Writer: "WriteString(s string) -> (int, error) | Writes text.\nFlush() -> error | Sends everything buffered. defer w.Flush()",
    Builder: "WriteString(s string) -> (int, error) | Adds text.\nWriteByte(c byte) -> error | Adds a byte.\nWriteRune(r rune) -> (int, error) | Adds a character.\nString() -> string | The text built so far.\nLen() -> int | The length so far.\nReset() -> void | Empties it.",
  }),
  globals: parseRows(`
len(v Type) -> int | The length of a string, slice, array, map or channel.
cap(v Type) -> int | The capacity of a slice.
append(slice []Type, elems ...Type) -> []Type | A slice with elems added: s = append(s, x)
make(t Type, size ...IntegerType) -> Type | Makes a slice, map or channel: make([]int, n), make(map[string]int)
copy(dst, src []Type) -> int | Copies elements; returns how many.
delete(m map[Type]Type1, key Type) -> void | Removes a map entry.
panic(v interface{}) -> void | Stops the program with an error.
new(Type) -> *Type | A pointer to a new zero value.
`),
  typeKey: (t) => t.replace(/^\*/, "").replace(/^\w+\./, "").replace(/^\(([^,]+),.*\)$/, "$1").trim(),
  literal: (e) => (/^"(?:[^"\\]|\\.)*"$|^`[^`]*`$/.test(e) ? "string" : null),
  declarations(text) {
    const out: Decl[] = [];
    let m: RegExpExecArray | null;
    const short = /([A-Za-z_]\w*)(?:\s*,\s*\w+)?\s*:=\s*([^\n;]+)/g;
    while ((m = short.exec(text))) out.push({ at: m.index, name: m[1], expr: m[2].trim() });
    const varDecl = /\bvar\s+([A-Za-z_]\w*)\s+([\w.*[\]]+)/g;
    while ((m = varDecl.exec(text))) out.push({ at: m.index, name: m[1], type: m[2] });
    return out;
  },
};

// ---- Rust

const RUST_ITER = `
map(f) -> Iter | Transforms each item: .map(|x| x * 2)
filter(predicate) -> Iter | The items that match: .filter(|x| *x > 0)
enumerate() -> Iter | (index, item) pairs.
zip(other) -> Iter | Pairs items up with another iterator.
rev() -> Iter | In reverse.
skip(n) -> Iter | All but the first n.
take(n) -> Iter | The first n.
chain(other) -> Iter | Followed by another iterator.
collect() -> Vec | Gathers the items: .collect::<Vec<_>>() or let v: Vec<i32> = ….collect();
sum() -> T | The total: .sum::<i64>()
count() -> usize | How many items.
max() -> Option | The largest item.
min() -> Option | The smallest item.
any(f) -> bool | Whether any item matches.
all(f) -> bool | Whether every item matches.
find(predicate) -> Option | The first match.
position(predicate) -> Option | The index of the first match.
fold(init, f) -> T | Combines the items: .fold(0, |acc, x| acc + x)
for_each(f) -> () | Runs f on each item.
next() -> Option | The next item.
`;

const rustLib: Lib = {
  monaco: "rust",
  label: "Rust",
  seps: [".", "::"],
  modules: table({
    "std::io": "stdin() -> Stdin | Standard input: io::stdin().read_line(&mut s)\nstdout() -> Stdout | Standard output.\nBufRead -> trait | Import it for .lines() on a locked stdin.\nWrite -> trait | Import it for writeln!.",
    io: "stdin() -> Stdin | Standard input: io::stdin().read_line(&mut s)\nstdout() -> Stdout | Standard output.\nBufRead -> trait | Import it for .lines() on a locked stdin.\nWrite -> trait | Import it for writeln!.",
    std: "io -> std::io | Input and output.\ncmp -> std::cmp | max, min, Ordering, Reverse.\ncollections -> std::collections | HashMap, HashSet, VecDeque, BTreeMap, BinaryHeap.\nmem -> std::mem | swap, replace.",
    "std::cmp": "max(a, b) -> T | The larger value.\nmin(a, b) -> T | The smaller value.\nReverse -> Reverse | Wraps a value to reverse its order (e.g. in a BinaryHeap).\nOrdering -> Ordering | Less, Equal or Greater.",
    "std::collections": "HashMap -> HashMap | A hash map.\nHashSet -> HashSet | A hash set.\nVecDeque -> VecDeque | A double-ended queue.\nBTreeMap -> BTreeMap | A sorted map.\nBinaryHeap -> BinaryHeap | A max-heap.",
    String: "new() -> String | An empty String.\nfrom(s: &str) -> String | A String from text.\nwith_capacity(capacity: usize) -> String | An empty String with room.",
    Vec: "new() -> Vec | An empty Vec.\nwith_capacity(capacity: usize) -> Vec | An empty Vec with room.",
    HashMap: "new() -> HashMap | An empty HashMap.",
    HashSet: "new() -> HashSet | An empty HashSet.",
    VecDeque: "new() -> VecDeque | An empty VecDeque.",
    BinaryHeap: "new() -> BinaryHeap | An empty max-heap.",
  }),
  types: table({
    String: `
len() -> usize | The length in bytes.
is_empty() -> bool | Whether it's empty.
push(ch: char) -> () | Adds a character.
push_str(s: &str) -> () | Adds text.
pop() -> Option | Removes the last character.
trim() -> &str | Without whitespace at either end.
split_whitespace() -> Iter | Splits at whitespace: s.split_whitespace().map(|x| x.parse::<i64>().unwrap())
split(pat) -> Iter | Splits at a pattern.
lines() -> Iter | The lines.
chars() -> Iter | The characters.
bytes() -> Iter | The bytes.
parse() -> Result | Parses: s.trim().parse::<i32>().unwrap()
contains(pat) -> bool | Whether the pattern appears.
starts_with(pat) -> bool | Whether it starts with the pattern.
ends_with(pat) -> bool | Whether it ends with the pattern.
replace(from, to) -> String | Every from replaced.
to_uppercase() -> String | In capitals.
to_lowercase() -> String | In lower case.
to_string() -> String | An owned String.
as_str() -> &str | As a &str.
clear() -> () | Empties it.
find(pat) -> Option | Where the pattern first appears.
repeat(n: usize) -> String | The text n times.
`,
    Vec: `
push(value: T) -> () | Adds to the end.
pop() -> Option | Removes the last element.
len() -> usize | The number of elements.
is_empty() -> bool | Whether it's empty.
iter() -> Iter | An iterator over references.
iter_mut() -> Iter | An iterator over mutable references.
into_iter() -> Iter | An iterator that takes the elements.
sort() -> () | Sorts in place.
sort_unstable() -> () | Sorts in place, faster.
sort_by(compare) -> () | Sorts with a comparison: v.sort_by(|a, b| b.cmp(a))
sort_by_key(f) -> () | Sorts by a key.
reverse() -> () | Reverses in place.
contains(x: &T) -> bool | Whether x is present.
insert(index: usize, element: T) -> () | Inserts at index.
remove(index: usize) -> T | Removes and returns the element at index.
clear() -> () | Removes everything.
first() -> Option | The first element.
last() -> Option | The last element.
dedup() -> () | Removes consecutive duplicates.
binary_search(x: &T) -> Result | Finds x in a sorted Vec.
join(sep: &str) -> String | Joins strings with sep.
extend(iter) -> () | Adds every item.
truncate(len: usize) -> () | Keeps the first len elements.
swap(a: usize, b: usize) -> () | Swaps two elements.
`,
    HashMap: `
insert(k: K, v: V) -> Option | Adds or replaces an entry.
get(k: &K) -> Option | The value for k.
get_mut(k: &K) -> Option | A mutable reference to the value.
contains_key(k: &K) -> bool | Whether k is present.
remove(k: &K) -> Option | Removes an entry.
entry(key: K) -> Entry | For counting: *map.entry(k).or_insert(0) += 1;
len() -> usize | The number of entries.
is_empty() -> bool | Whether it's empty.
keys() -> Iter | The keys.
values() -> Iter | The values.
iter() -> Iter | (key, value) pairs.
`,
    HashSet: "insert(value: T) -> bool | Adds a value; false if it was there.\ncontains(value: &T) -> bool | Whether value is present.\nremove(value: &T) -> bool | Removes a value.\nlen() -> usize | The number of elements.\niter() -> Iter | The elements.",
    VecDeque: "push_back(value: T) -> () | Adds at the back.\npush_front(value: T) -> () | Adds at the front.\npop_front() -> Option | Removes the front.\npop_back() -> Option | Removes the back.\nfront() -> Option | The front element.\nlen() -> usize | The number of elements.\nis_empty() -> bool | Whether it's empty.",
    BinaryHeap: "push(item: T) -> () | Adds an item.\npop() -> Option | Removes the largest.\npeek() -> Option | The largest, without removing it.\nlen() -> usize | The number of elements.",
    Iter: RUST_ITER,
    Option: "unwrap() -> T | The value; panics if None.\nunwrap_or(default: T) -> T | The value, or default.\nis_some() -> bool | Whether there's a value.\nis_none() -> bool | Whether it's None.\nmap(f) -> Option | Transforms the value.\nexpect(msg: &str) -> T | The value; panics with msg if None.",
    Result: "unwrap() -> T | The value; panics on an error.\nexpect(msg: &str) -> T | The value; panics with msg on an error.\nis_ok() -> bool | Whether it succeeded.\nunwrap_or(default: T) -> T | The value, or default on an error.",
    Stdin: "read_line(buf: &mut String) -> Result | Reads a line (with its new line) into buf.\nlock() -> StdinLock | A locked handle: stdin.lock().lines()\nlines() -> Iter | The lines of input.",
    StdinLock: "lines() -> Iter | The lines of input (needs use std::io::BufRead).",
    Entry: "or_insert(default: V) -> V | The value, inserting default first if missing.\nor_default() -> V | The value, inserting the default first.",
    i32: "abs() -> i32 | The absolute value.\npow(exp: u32) -> i32 | To a power.\nmax(other: i32) -> i32 | The larger.\nmin(other: i32) -> i32 | The smaller.\nto_string() -> String | As text.\ncmp(other: &i32) -> Ordering | Compares.",
    i64: "abs() -> i64 | The absolute value.\npow(exp: u32) -> i64 | To a power.\nmax(other: i64) -> i64 | The larger.\nmin(other: i64) -> i64 | The smaller.\nto_string() -> String | As text.",
    f64: "sqrt() -> f64 | The square root.\npowi(n: i32) -> f64 | To an integer power.\nabs() -> f64 | The absolute value.\nfloor() -> f64 | Rounds down.\nceil() -> f64 | Rounds up.\nround() -> f64 | Rounds to the nearest.",
  }),
  inherit: { "&str": ["String"], str: ["String"], StdinLock: ["StdinLock"] },
  globals: [],
  typeKey: (t) => {
    const k = t.replace(/^&(mut\s+)?/, "").replace(/<.*$/, "").replace(/^std::\w+::/, "").trim();
    return k === "str" ? "String" : k;
  },
  literal: (e) => (/^"(?:[^"\\]|\\.)*"$/.test(e) ? "String" : /^vec!\[.*\]$/s.test(e) ? "Vec" : /^-?\d+$/.test(e) ? "i32" : /^-?\d+\.\d+$/.test(e) ? "f64" : null),
  declarations(text) {
    const out: Decl[] = [];
    let m: RegExpExecArray | null;
    const typed = /\blet\s+(?:mut\s+)?([A-Za-z_]\w*)\s*:\s*([^=;]+?)\s*(?:=|;)/g;
    while ((m = typed.exec(text))) out.push({ at: m.index, name: m[1], type: m[2] });
    const inferred = /\blet\s+(?:mut\s+)?([A-Za-z_]\w*)\s*=\s*([^;]+);/g;
    while ((m = inferred.exec(text))) out.push({ at: m.index, name: m[1], expr: m[2].trim() });
    const param = /fn\s+\w+\s*\(([^)]*)\)/g;
    while ((m = param.exec(text)))
      for (const p of m[1].split(",")) {
        const pm = /^\s*(?:mut\s+)?(\w+)\s*:\s*(.+?)\s*$/.exec(p);
        if (pm) out.push({ at: m.index, name: pm[1], type: pm[2] });
      }
    return out;
  },
};

// ---- Kotlin

const KT_COLLECTION = `
size -> Int | The number of elements.
isEmpty() -> Boolean | Whether there are no elements.
isNotEmpty() -> Boolean | Whether there are elements.
contains(element: T) -> Boolean | Whether element is present (or: x in list).
first() -> T | The first element.
last() -> T | The last element.
indexOf(element: T) -> Int | Where element first appears, or -1.
map(transform: (T) -> R) -> List | Transforms each element.
filter(predicate: (T) -> Boolean) -> List<T> | The elements that match.
forEach(action: (T) -> Unit) -> Unit | Runs the action on each element.
sorted() -> List<T> | A sorted copy.
sortedDescending() -> List<T> | A copy sorted high to low.
sortedBy(selector: (T) -> R) -> List<T> | Sorted by a key.
reversed() -> List<T> | A reversed copy.
sum() -> Int | The total.
sumOf(selector: (T) -> Int) -> Int | The total of a value from each element.
maxOrNull() -> T | The largest, or null.
minOrNull() -> T | The smallest, or null.
count() -> Int | How many elements.
any(predicate: (T) -> Boolean) -> Boolean | Whether any element matches.
all(predicate: (T) -> Boolean) -> Boolean | Whether every element matches.
joinToString(separator: String = ", ") -> String | Joins the elements: list.joinToString(" ")
distinct() -> List<T> | Without duplicates.
toMutableList() -> MutableList<T> | A changeable copy.
toSet() -> Set<T> | As a set.
indices -> IntRange | 0 until size.
withIndex() -> List | (index, value) pairs.
take(n: Int) -> List<T> | The first n.
drop(n: Int) -> List<T> | All but the first n.
groupBy(keySelector: (T) -> K) -> Map | Groups by a key.
`;

const kotlinLib: Lib = {
  monaco: "kotlin",
  label: "Kotlin",
  seps: ["."],
  modules: table({
    Math: "sqrt(a: Double) -> Double | The square root.\npow(a: Double, b: Double) -> Double | a to the power b.\nabs(a: Int) -> Int | The absolute value.\nmax(a: Int, b: Int) -> Int | The larger value.\nmin(a: Int, b: Int) -> Int | The smaller value.",
    Int: "MAX_VALUE -> Int | 2147483647\nMIN_VALUE -> Int | -2147483648",
    Long: "MAX_VALUE -> Long | The largest Long.\nMIN_VALUE -> Long | The smallest Long.",
  }),
  types: table({
    String: `
length -> Int | The number of characters.
split(vararg delimiters: String) -> List<String> | Splits: readLine()!!.split(" ")
trim() -> String | Without whitespace at either end.
toInt() -> Int | Text to an Int.
toLong() -> Long | Text to a Long.
toDouble() -> Double | Text to a Double.
toIntOrNull() -> Int | Text to an Int, or null.
uppercase() -> String | In capitals (toUpperCase() on Kotlin 1.3).
lowercase() -> String | In lower case (toLowerCase() on Kotlin 1.3).
toUpperCase() -> String | In capitals.
toLowerCase() -> String | In lower case.
substring(startIndex: Int, endIndex: Int) -> String | Part of the string.
contains(other: String) -> Boolean | Whether other appears.
startsWith(prefix: String) -> Boolean | Whether it starts with prefix.
endsWith(suffix: String) -> Boolean | Whether it ends with suffix.
replace(oldValue: String, newValue: String) -> String | Every oldValue replaced.
reversed() -> String | Reversed.
toCharArray() -> CharArray | The characters as an array.
lines() -> List<String> | The lines.
repeat(n: Int) -> String | The string n times.
indexOf(string: String) -> Int | Where it first appears, or -1.
isBlank() -> Boolean | Whether it's empty or only whitespace.
padStart(length: Int, padChar: Char = ' ') -> String | Pads on the left.
`,
    List: "get(index: Int) -> T | The element at index (or list[index]).\n" + KT_COLLECTION,
    MutableList: "add(element: T) -> Boolean | Adds to the end.\nremoveAt(index: Int) -> T | Removes the element at index.\nremove(element: T) -> Boolean | Removes element.\nclear() -> Unit | Removes everything.\nsort() -> Unit | Sorts in place.\nset(index: Int, element: T) -> T | Replaces (or list[index] = x).",
    Set: KT_COLLECTION,
    MutableSet: "add(element: T) -> Boolean | Adds an element.\nremove(element: T) -> Boolean | Removes an element.",
    Map: "get(key: K) -> V | The value for key, or null (or map[key]).\ngetOrDefault(key: K, defaultValue: V) -> V | The value, or defaultValue.\ncontainsKey(key: K) -> Boolean | Whether key is present.\nkeys -> Set<K> | The keys.\nvalues -> List<V> | The values.\nentries -> Set | The entries: for ((k, v) in map)\nsize -> Int | The number of entries.",
    MutableMap: "put(key: K, value: V) -> V | Adds or replaces (or map[key] = v).\nremove(key: K) -> V | Removes an entry.\ngetOrPut(key: K, defaultValue: () -> V) -> V | The value, adding it first if missing.",
    Int: "toString() -> String | As text.\ntoLong() -> Long | As a Long.\ntoDouble() -> Double | As a Double.\ncoerceIn(min: Int, max: Int) -> Int | Kept between min and max.\ncoerceAtLeast(min: Int) -> Int | At least min.\ncoerceAtMost(max: Int) -> Int | At most max.",
    Array: "size -> Int | The number of elements.\nsort() -> Unit | Sorts in place.\nindices -> IntRange | 0 until size.\n" + KT_COLLECTION,
  }),
  inherit: { MutableList: ["List"], ArrayList: ["MutableList", "List"], MutableSet: ["Set"], HashSet: ["MutableSet", "Set"], MutableMap: ["Map"], HashMap: ["MutableMap", "Map"], IntArray: ["Array"], LongArray: ["Array"], CharArray: ["Array"] },
  globals: parseRows(`
println(message: Any?) -> Unit | Prints the message and a new line.
print(message: Any?) -> Unit | Prints the message.
readLine() -> String | Reads a line of input, or null at the end: readLine()!!
listOf(vararg elements: T) -> List | A read-only list.
mutableListOf(vararg elements: T) -> MutableList | A changeable list.
arrayListOf(vararg elements: T) -> ArrayList | A changeable list.
setOf(vararg elements: T) -> Set | A read-only set.
mutableSetOf(vararg elements: T) -> MutableSet | A changeable set.
mapOf(vararg pairs: Pair<K, V>) -> Map | A read-only map: mapOf("a" to 1)
mutableMapOf(vararg pairs: Pair<K, V>) -> MutableMap | A changeable map.
hashMapOf(vararg pairs: Pair<K, V>) -> HashMap | A hash map.
arrayOf(vararg elements: T) -> Array | An array.
IntArray(size: Int) -> IntArray | An array of ints, all 0.
maxOf(a: Int, b: Int) -> Int | The larger value.
minOf(a: Int, b: Int) -> Int | The smaller value.
repeat(times: Int, action: (Int) -> Unit) -> Unit | Runs action times times.
require(value: Boolean) -> Unit | Throws if value is false.
`),
  typeKey: (t) => t.replace(/<.*$/, "").replace(/\?$/, "").trim(),
  literal: (e) => (/^"(?:[^"\\]|\\.)*"$/.test(e) ? "String" : /^-?\d+$/.test(e) ? "Int" : /^-?\d+\.\d+$/.test(e) ? "Double" : null),
  declarations(text) {
    const out: Decl[] = [];
    let m: RegExpExecArray | null;
    const typed = /\b(?:val|var)\s+([A-Za-z_]\w*)\s*:\s*([\w<>, ?]+?)\s*(?==|$)/gm;
    while ((m = typed.exec(text))) out.push({ at: m.index, name: m[1], type: m[2] });
    const inferred = /\b(?:val|var)\s+([A-Za-z_]\w*)\s*=\s*(.+)$/gm;
    while ((m = inferred.exec(text))) out.push({ at: m.index, name: m[1], expr: m[2].trim() });
    const forLoop = /for\s*\(\s*([A-Za-z_]\w*)\s+in\s+([^)]+)\)/g;
    while ((m = forLoop.exec(text))) out.push({ at: m.index, name: m[1], elemOf: m[2] });
    return out;
  },
};

// `using namespace std;` is near-universal in competitive C++: std's functions work bare too
cpp.globals = cpp.modules.std.filter((e) => e.params !== null);

export const LIBS: Record<string, Lib> = { python, java, cpp, c: cLib, go: goLib, rust: rustLib, kotlin: kotlinLib };

// ------------------------------------------------------------------ Monaco providers

const label = (e: Entry, owner?: string) => `${owner ? owner + (owner.endsWith("::") ? "" : ".") : ""}${e.name}${e.params ?? ""}${e.ret && e.ret !== "void" && e.ret !== "None" && e.ret !== "()" && e.ret !== "Unit" ? ` → ${e.ret}` : ""}`;

function params(p: string): string[] {
  const inner = p.trim().replace(/^\(/, "").replace(/\)$/, "");
  if (!inner.trim()) return [];
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const c of inner) {
    if ("<[(".includes(c)) depth++;
    if (">])".includes(c)) depth--;
    if (c === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += c;
  }
  out.push(cur.trim());
  return out;
}

/** What's before a separator at the cursor: the members to offer, or null. */
export function memberCompletions(m: typeof Monaco, model: Monaco.editor.ITextModel, position: Monaco.Position): Monaco.languages.CompletionItem[] | null {
  const lib = LIBS[model.getLanguageId()];
  if (!lib) return null;
  const word = model.getWordUntilPosition(position);
  const before = model.getValue().slice(0, model.getOffsetAt(position) - word.word.length);
  const sep = lib.seps.find((s) => before.endsWith(s));
  if (!sep || (sep === "." && /\d\.$/.test(before))) return null;
  const a = new Analysis(lib, before);
  const target = extractChain(before.slice(0, -sep.length), lib.seps);
  const r = a.resolve(target);
  if (!r) return null;
  const [name, isModule] = r;
  const qualified = isModule && sep === "::" ? target : name;
  const entries = isModule ? (lib.modules[qualified] ?? lib.modules[name] ?? []) : a.members(name);
  if (!entries.length) return null;
  const range = new m.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
  const K = m.languages.CompletionItemKind;
  const seen = new Set<string>();
  const items: Monaco.languages.CompletionItem[] = [];
  entries.forEach((e, i) => {
    const overloads = entries.filter((x) => x.name === e.name);
    if (seen.has(e.name)) return;
    seen.add(e.name);
    const kind = e.params !== null ? K.Method : lib.modules[e.ret] || lib.modules[`${qualified}::${e.name}`] ? K.Module : /^[A-Z_\d]+$/.test(e.name) ? K.Constant : /^[A-Z]/.test(e.name) && e.ret === e.name ? K.Class : K.Property;
    const recv = isModule ? null : name;
    items.push({
      label: { label: e.name, description: substitute(e.ret, recv, lib) },
      kind,
      insertText: e.name,
      range,
      detail: label({ ...e, ret: substitute(e.ret, recv, lib) }, isModule ? qualified : name) + (overloads.length > 1 ? `  (+${overloads.length - 1} overload${overloads.length > 2 ? "s" : ""})` : ""),
      documentation: { value: e.doc + (overloads.length > 1 ? "\n\n" + overloads.map((o) => "`" + o.name + (o.params ?? "") + "`").join("  \n") : "") },
      sortText: String(i).padStart(4, "0"),
    });
  });
  return items;
}

/** The function or method being called at the cursor, with its overloads. */
function callAt(lib: Lib, text: string): { entries: Entry[]; owner?: string; recv: string | null; arg: number } | null {
  let depth = 0;
  let commas = 0;
  let str: string | null = null;
  for (let i = text.length - 1; i >= 0 && i > text.length - 3000; i--) {
    const c = text[i];
    if (str) {
      if (c === str && text[i - 1] !== "\\") str = null;
      continue;
    }
    if (c === '"' || c === "'") str = c;
    else if (c === ")" || c === "]" || c === "}") depth++;
    else if (c === "(" || c === "[" || c === "{") {
      if (depth > 0) {
        depth--;
        continue;
      }
      if (c !== "(") return null;
      const head = text.slice(0, i);
      const callee = extractChain(head, lib.seps);
      if (!callee) return null;
      const a = new Analysis(lib, head);
      const sep = [...lib.seps].sort((x, y) => y.length - x.length).find((s) => callee.lastIndexOf(s) >= 0 && callee.lastIndexOf(s) === callee.length - callee.split(s).pop()!.length - s.length);
      if (!sep) {
        const entries = lib.globals.filter((g) => g.name === callee);
        return entries.length ? { entries, recv: null, arg: commas } : null;
      }
      const cut = callee.lastIndexOf(sep);
      const name = callee.slice(cut + sep.length);
      const r = a.resolve(callee.slice(0, cut));
      if (!r) return null;
      const [t, isModule] = r;
      const owner = isModule && sep === "::" ? callee.slice(0, cut) : t;
      const pool = isModule ? (lib.modules[owner] ?? lib.modules[t] ?? []) : a.members(t);
      const entries = pool.filter((e) => e.name === name && e.params !== null);
      return entries.length ? { entries, owner: isModule ? owner : t, recv: isModule ? null : t, arg: commas } : null;
    } else if (c === "," && depth === 0) commas++;
    else if ((c === ";" || c === "\n") && depth === 0 && lib.monaco !== "python") {
      if (c === ";") return null;
    }
  }
  return null;
}

export function registerLangIntellisense(m: typeof Monaco) {
  for (const lib of Object.values(LIBS)) {
    m.languages.registerSignatureHelpProvider(lib.monaco, {
      signatureHelpTriggerCharacters: ["(", ","],
      signatureHelpRetriggerCharacters: [")"],
      provideSignatureHelp(model, position) {
        const text = model.getValue().slice(0, model.getOffsetAt(position));
        const call = callAt(lib, text);
        if (!call) return null;
        const sigs = call.entries.map((e) => {
          const ps = params(substitute(e.params ?? "()", call.recv, lib));
          return { label: label({ ...e, params: `(${ps.join(", ")})`, ret: substitute(e.ret, call.recv, lib) }, call.owner), documentation: { value: e.doc }, parameters: ps.map((p) => ({ label: p })) };
        });
        const active = Math.max(0, sigs.findIndex((s) => s.parameters.length > call.arg || s.parameters.some((p) => /^(\*|\.\.\.|vararg)|\.\.\./.test(p.label))));
        return {
          value: { signatures: sigs, activeSignature: active, activeParameter: Math.min(call.arg, Math.max(0, sigs[active].parameters.length - 1)) },
          dispose() {},
        };
      },
    });

    m.languages.registerHoverProvider(lib.monaco, {
      provideHover(model, position) {
        const word = model.getWordAtPosition(position);
        if (!word) return null;
        const start = model.getOffsetAt({ lineNumber: position.lineNumber, column: word.startColumn });
        const before = model.getValue().slice(0, start);
        const range = new m.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
        const code = (s: string) => ({ value: "```" + lib.monaco + "\n" + s + "\n```" });
        const sep = lib.seps.find((s) => before.endsWith(s));
        const a = new Analysis(lib, before);
        if (sep) {
          const target = extractChain(before.slice(0, -sep.length), lib.seps);
          const r = a.resolve(target);
          if (!r) return null;
          const [t, isModule] = r;
          const owner = isModule && sep === "::" ? target : t;
          const pool = isModule ? (lib.modules[owner] ?? lib.modules[t] ?? []) : a.members(t);
          const entries = pool.filter((e) => e.name === word.word);
          if (!entries.length) return null;
          const recv = isModule ? null : t;
          return { range, contents: [code(entries.map((e) => label({ ...e, params: e.params ? substitute(e.params, recv, lib) : null, ret: substitute(e.ret, recv, lib) }, owner)).join("\n")), { value: entries[0].doc }] };
        }
        const after = model.getValue().slice(start + word.word.length);
        if (/^\s*\(/.test(after)) {
          const g = lib.globals.filter((x) => x.name === word.word);
          if (g.length) return { range, contents: [code(g.map((e) => label(e)).join("\n")), { value: g[0].doc }] };
        }
        const t = a.vars.get(word.word);
        if (t) return { range, contents: [code(`${word.word}: ${t}`)] };
        if (lib.modules[word.word]) return { range, contents: [code(`${lib.monaco === "python" ? "module" : "namespace"} ${word.word}`)] };
        const g = lib.globals.filter((x) => x.name === word.word);
        if (g.length) return { range, contents: [code(g.map((e) => label(e)).join("\n")), { value: g[0].doc }] };
        return null;
      },
    });
  }
}

// exported for tests
export const _internal = { Analysis, extractChain, LIBS, callAt };
