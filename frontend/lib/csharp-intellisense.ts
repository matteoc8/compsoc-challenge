// The FALLBACK C# IntelliSense, used when the Roslyn service (csharp-ls) can't be reached:
// a table of the
// .NET API that programs here actually use (Console, Math, string, List, Dictionary, LINQ…),
// your own classes read from your files, and light type inference (declarations, var, foreach,
// lambdas, method chains). It gives member completion after ".", parameter hints, and hovers.
// Errors still come from the real compiler when you run.

import type * as Monaco from "monaco-editor";

type Kind = "method" | "property" | "field" | "const" | "event";

interface Member {
  name: string;
  kind: Kind;
  returns: string; // may use T / K / V for the receiver's type arguments
  sigs: string[]; // parameter lists, "(string value)"; empty for properties
  doc: string;
  isStatic?: boolean;
}

interface TypeInfo {
  name: string;
  doc: string;
  members: Member[];
  ctors?: string[];
  enumerable?: boolean;
  user?: boolean;
}

const M = (name: string, kind: Kind, returns: string, sigs: string[], doc: string, isStatic = false): Member => ({ name, kind, returns, sigs, doc, isStatic });
const S = (name: string, returns: string, sigs: string[], doc: string) => M(name, "method", returns, sigs, doc, true);
const I = (name: string, returns: string, sigs: string[], doc: string) => M(name, "method", returns, sigs, doc);
const P = (name: string, returns: string, doc: string, isStatic = false) => M(name, "property", returns, [], doc, isStatic);
const C = (name: string, returns: string, doc: string) => M(name, "const", returns, [], doc, true);

const OBJECT: Member[] = [
  I("ToString", "string", ["()"], "Returns a string that represents the value."),
  I("Equals", "bool", ["(object obj)"], "Whether this equals another object."),
  I("GetHashCode", "int", ["()"], "A hash code for the value."),
  I("GetType", "Type", ["()"], "The runtime type of the value."),
];

const LINQ_NOTE = "\n\nNeeds `using System.Linq;`";
const LINQ: Member[] = [
  I("Where", "IEnumerable<T>", ["(Func<T, bool> predicate)"], "The items for which `predicate` is true." + LINQ_NOTE),
  I("Select", "IEnumerable<?>", ["(Func<T, TResult> selector)"], "Turns each item into something else." + LINQ_NOTE),
  I("SelectMany", "IEnumerable<?>", ["(Func<T, IEnumerable<TResult>> selector)"], "Maps each item to a sequence and flattens them." + LINQ_NOTE),
  I("OrderBy", "IEnumerable<T>", ["(Func<T, TKey> keySelector)"], "Sorts ascending by a key." + LINQ_NOTE),
  I("OrderByDescending", "IEnumerable<T>", ["(Func<T, TKey> keySelector)"], "Sorts descending by a key." + LINQ_NOTE),
  I("ThenBy", "IEnumerable<T>", ["(Func<T, TKey> keySelector)"], "A second sort key, after OrderBy." + LINQ_NOTE),
  I("ThenByDescending", "IEnumerable<T>", ["(Func<T, TKey> keySelector)"], "A second sort key, descending." + LINQ_NOTE),
  I("First", "T", ["()", "(Func<T, bool> predicate)"], "The first item (that matches). Throws if there is none." + LINQ_NOTE),
  I("FirstOrDefault", "T", ["()", "(Func<T, bool> predicate)"], "The first item (that matches), or the default value (0, null…)." + LINQ_NOTE),
  I("Last", "T", ["()", "(Func<T, bool> predicate)"], "The last item (that matches)." + LINQ_NOTE),
  I("LastOrDefault", "T", ["()", "(Func<T, bool> predicate)"], "The last item (that matches), or the default value." + LINQ_NOTE),
  I("Single", "T", ["()", "(Func<T, bool> predicate)"], "The only item (that matches). Throws unless there is exactly one." + LINQ_NOTE),
  I("Any", "bool", ["()", "(Func<T, bool> predicate)"], "Whether there are any items (that match)." + LINQ_NOTE),
  I("All", "bool", ["(Func<T, bool> predicate)"], "Whether every item matches." + LINQ_NOTE),
  I("Count", "int", ["()", "(Func<T, bool> predicate)"], "How many items (match)." + LINQ_NOTE),
  I("Sum", "T", ["()", "(Func<T, int> selector)"], "The total." + LINQ_NOTE),
  I("Min", "T", ["()", "(Func<T, TResult> selector)"], "The smallest value." + LINQ_NOTE),
  I("Max", "T", ["()", "(Func<T, TResult> selector)"], "The largest value." + LINQ_NOTE),
  I("Average", "double", ["()", "(Func<T, double> selector)"], "The mean." + LINQ_NOTE),
  I("Aggregate", "T", ["(Func<T, T, T> func)", "(TAccumulate seed, Func<TAccumulate, T, TAccumulate> func)"], "Combines the items one by one (a fold)." + LINQ_NOTE),
  I("Distinct", "IEnumerable<T>", ["()"], "The items without duplicates." + LINQ_NOTE),
  I("Reverse", "IEnumerable<T>", ["()"], "The items in reverse order." + LINQ_NOTE),
  I("Skip", "IEnumerable<T>", ["(int count)"], "All but the first `count` items." + LINQ_NOTE),
  I("Take", "IEnumerable<T>", ["(int count)"], "The first `count` items." + LINQ_NOTE),
  I("SkipWhile", "IEnumerable<T>", ["(Func<T, bool> predicate)"], "Skips items while the predicate is true." + LINQ_NOTE),
  I("TakeWhile", "IEnumerable<T>", ["(Func<T, bool> predicate)"], "Takes items while the predicate is true." + LINQ_NOTE),
  I("Contains", "bool", ["(T value)"], "Whether the sequence contains the value." + LINQ_NOTE),
  I("Concat", "IEnumerable<T>", ["(IEnumerable<T> second)"], "This sequence followed by another." + LINQ_NOTE),
  I("Zip", "IEnumerable<?>", ["(IEnumerable<TSecond> second, Func<T, TSecond, TResult> resultSelector)"], "Pairs items up with another sequence." + LINQ_NOTE),
  I("GroupBy", "IEnumerable<?>", ["(Func<T, TKey> keySelector)"], "Groups items by a key; each group has `.Key`." + LINQ_NOTE),
  I("ToList", "List<T>", ["()"], "Copies the items into a new List." + LINQ_NOTE),
  I("ToArray", "T[]", ["()"], "Copies the items into a new array." + LINQ_NOTE),
  I("ToDictionary", "Dictionary<?, ?>", ["(Func<T, TKey> keySelector)", "(Func<T, TKey> keySelector, Func<T, TValue> elementSelector)"], "Builds a Dictionary from the items." + LINQ_NOTE),
  I("ToHashSet", "HashSet<T>", ["()"], "Copies the items into a new HashSet." + LINQ_NOTE),
  I("SequenceEqual", "bool", ["(IEnumerable<T> second)"], "Whether both sequences have equal items in the same order." + LINQ_NOTE),
  I("ElementAt", "T", ["(int index)"], "The item at a position." + LINQ_NOTE),
  I("DefaultIfEmpty", "IEnumerable<T>", ["()"], "The items, or one default value if there are none." + LINQ_NOTE),
];

const NUMBER = (name: string, alias: string, doc: string, extra: Member[] = []): TypeInfo => ({
  name,
  doc,
  members: [
    S("Parse", alias, ["(string s)"], `Converts text to ${alias}. Throws a FormatException if it isn't a number.`),
    S("TryParse", "bool", [`(string s, out ${alias} result)`], `Converts text to ${alias}; returns false instead of throwing. \`int.TryParse(s, out int n)\``),
    C("MaxValue", alias, `The largest ${alias}.`),
    C("MinValue", alias, `The smallest ${alias}.`),
    I("CompareTo", "int", [`(${alias} value)`], "Negative, zero or positive: less than, equal to, or greater than `value`."),
    I("ToString", "string", ["()", "(string format)"], 'As text. Formats: "N2" (2 decimals with commas), "F3", "D5" (pad with zeros), "X" (hex).'),
    ...extra,
  ],
});

const COLLECTION = (members: Member[]) => [...members, ...OBJECT];

const BUILTIN: TypeInfo[] = [
  {
    name: "Console",
    doc: "Standard input and output (System). Input comes from the INPUT tab.",
    members: [
      S("WriteLine", "void", ["()", "(string value)", "(object value)", "(string format, params object[] args)"], "Writes the value and a new line to the output."),
      S("Write", "void", ["(string value)", "(object value)", "(string format, params object[] args)"], "Writes the value to the output, with no new line."),
      S("ReadLine", "string", ["()"], "Reads the next line of input, or null when there's no more."),
      S("Read", "int", ["()"], "Reads the next character's code, or -1 at the end of the input."),
      P("Out", "TextWriter", "The standard output stream.", true),
      P("In", "TextReader", "The standard input stream. `Console.In.ReadToEnd()` reads all of it.", true),
      P("Error", "TextWriter", "The standard error stream.", true),
      S("SetOut", "void", ["(TextWriter newOut)"], "Redirects the output (e.g. to a buffered StreamWriter for speed)."),
      S("OpenStandardOutput", "Stream", ["()"], "The raw output stream."),
      S("OpenStandardInput", "Stream", ["()"], "The raw input stream."),
    ],
  },
  {
    name: "TextReader",
    doc: "Reads text (System.IO).",
    members: COLLECTION([
      I("ReadLine", "string", ["()"], "The next line, or null at the end."),
      I("ReadToEnd", "string", ["()"], "Everything that's left."),
      I("Read", "int", ["()"], "The next character's code, or -1."),
      I("Peek", "int", ["()"], "The next character's code without reading it, or -1."),
    ]),
  },
  {
    name: "TextWriter",
    doc: "Writes text (System.IO).",
    members: COLLECTION([
      I("WriteLine", "void", ["()", "(string value)", "(object value)"], "Writes the value and a new line."),
      I("Write", "void", ["(string value)", "(object value)"], "Writes the value."),
      I("Flush", "void", ["()"], "Sends anything buffered."),
    ]),
  },
  {
    name: "Math",
    doc: "Maths functions and constants (System).",
    members: [
      S("Abs", "T", ["(int value)", "(long value)", "(double value)"], "The absolute value."),
      S("Max", "T", ["(int a, int b)", "(long a, long b)", "(double a, double b)"], "The larger of two numbers."),
      S("Min", "T", ["(int a, int b)", "(long a, long b)", "(double a, double b)"], "The smaller of two numbers."),
      S("Pow", "double", ["(double x, double y)"], "x to the power y."),
      S("Sqrt", "double", ["(double d)"], "The square root."),
      S("Cbrt", "double", ["(double d)"], "The cube root."),
      S("Floor", "double", ["(double d)"], "Rounds down."),
      S("Ceiling", "double", ["(double d)"], "Rounds up."),
      S("Round", "double", ["(double d)", "(double d, int decimals)"], "Rounds to the nearest (banker's rounding: 2.5 → 2)."),
      S("Truncate", "double", ["(double d)"], "Drops the fractional part."),
      S("Sign", "int", ["(double value)"], "-1, 0 or 1."),
      S("Log", "double", ["(double d)", "(double a, double newBase)"], "The natural logarithm (or in a given base)."),
      S("Log10", "double", ["(double d)"], "The base-10 logarithm."),
      S("Log2", "double", ["(double d)"], "The base-2 logarithm."),
      S("Exp", "double", ["(double d)"], "e to the power d."),
      S("Sin", "double", ["(double a)"], "Sine (radians)."),
      S("Cos", "double", ["(double a)"], "Cosine (radians)."),
      S("Tan", "double", ["(double a)"], "Tangent (radians)."),
      S("Atan2", "double", ["(double y, double x)"], "The angle of the point (x, y)."),
      S("Clamp", "T", ["(int value, int min, int max)", "(double value, double min, double max)"], "Keeps the value between min and max."),
      S("DivRem", "int", ["(int a, int b, out int result)"], "Quotient, with the remainder in `result`."),
      C("PI", "double", "π = 3.14159…"),
      C("E", "double", "e = 2.71828…"),
    ],
  },
  {
    name: "String",
    doc: "Text: an immutable sequence of chars. `string` is the same type.",
    enumerable: true,
    ctors: ["(char c, int count)", "(char[] value)"],
    members: [
      S("Join", "string", ["(string separator, IEnumerable<T> values)", "(string separator, params object[] values)"], 'Joins values with a separator: `string.Join(" ", nums)`.'),
      S("Concat", "string", ["(params object[] args)", "(IEnumerable<string> values)"], "Joins values with nothing between."),
      S("Format", "string", ["(string format, params object[] args)"], 'Fills in {0}, {1}…: `string.Format("{0} + {1}", a, b)`. Or use $"{a} + {b}".'),
      S("IsNullOrEmpty", "bool", ["(string value)"], "Whether the string is null or \"\"."),
      S("IsNullOrWhiteSpace", "bool", ["(string value)"], "Whether the string is null, empty or only spaces."),
      S("Compare", "int", ["(string a, string b)"], "Orders two strings: negative, zero or positive."),
      C("Empty", "string", 'The empty string "".'),
      P("Length", "int", "The number of characters."),
      I("Split", "string[]", ["(params char[] separator)", "(char separator, StringSplitOptions options)", "(string[] separator, StringSplitOptions options)"], "Splits at the separators. `s.Split(' ', StringSplitOptions.RemoveEmptyEntries)` drops empty parts."),
      I("Trim", "string", ["()", "(params char[] trimChars)"], "Removes spaces (or the given characters) from both ends."),
      I("TrimStart", "string", ["()", "(params char[] trimChars)"], "Removes spaces from the start."),
      I("TrimEnd", "string", ["()", "(params char[] trimChars)"], "Removes spaces from the end."),
      I("ToUpper", "string", ["()"], "In capitals."),
      I("ToLower", "string", ["()"], "In lower case."),
      I("Substring", "string", ["(int startIndex)", "(int startIndex, int length)"], "Part of the string from startIndex (for length characters)."),
      I("IndexOf", "int", ["(char value)", "(string value)", "(char value, int startIndex)"], "Where the value first appears, or -1."),
      I("LastIndexOf", "int", ["(char value)", "(string value)"], "Where the value last appears, or -1."),
      I("Contains", "bool", ["(string value)", "(char value)"], "Whether the value appears in the string."),
      I("StartsWith", "bool", ["(string value)"], "Whether the string starts with the value."),
      I("EndsWith", "bool", ["(string value)"], "Whether the string ends with the value."),
      I("Replace", "string", ["(string oldValue, string newValue)", "(char oldChar, char newChar)"], "Every oldValue replaced with newValue."),
      I("ToCharArray", "char[]", ["()"], "The characters as an array (which you can change)."),
      I("PadLeft", "string", ["(int totalWidth)", "(int totalWidth, char paddingChar)"], "Right-aligns by adding spaces (or a char) on the left."),
      I("PadRight", "string", ["(int totalWidth)", "(int totalWidth, char paddingChar)"], "Left-aligns by adding spaces on the right."),
      I("Insert", "string", ["(int startIndex, string value)"], "A copy with value inserted."),
      I("Remove", "string", ["(int startIndex)", "(int startIndex, int count)"], "A copy with characters removed."),
      I("CompareTo", "int", ["(string other)"], "Orders this against another string."),
      I("Equals", "bool", ["(string value)", "(string value, StringComparison comparisonType)"], "Whether the strings are equal."),
      ...OBJECT.filter((m) => m.name !== "Equals"),
    ],
  },
  NUMBER("Int32", "int", "A 32-bit whole number (−2,147,483,648 to 2,147,483,647). `int` is the same type."),
  NUMBER("Int64", "long", "A 64-bit whole number (about ±9.2 × 10¹⁸). `long` is the same type."),
  NUMBER("Double", "double", "A 64-bit floating-point number. `double` is the same type.", [
    S("IsNaN", "bool", ["(double d)"], "Whether d is not a number."),
    S("IsInfinity", "bool", ["(double d)"], "Whether d is ±infinity."),
    C("PositiveInfinity", "double", "+∞"),
    C("NegativeInfinity", "double", "−∞"),
    C("Epsilon", "double", "The smallest positive double."),
  ]),
  {
    name: "Char",
    doc: "One UTF-16 character. `char` is the same type.",
    members: [
      S("IsDigit", "bool", ["(char c)"], "Whether c is 0–9."),
      S("IsLetter", "bool", ["(char c)"], "Whether c is a letter."),
      S("IsLetterOrDigit", "bool", ["(char c)"], "Whether c is a letter or digit."),
      S("IsWhiteSpace", "bool", ["(char c)"], "Whether c is a space, tab or new line."),
      S("IsUpper", "bool", ["(char c)"], "Whether c is a capital."),
      S("IsLower", "bool", ["(char c)"], "Whether c is lower case."),
      S("IsPunctuation", "bool", ["(char c)"], "Whether c is punctuation."),
      S("ToUpper", "char", ["(char c)"], "The capital of c."),
      S("ToLower", "char", ["(char c)"], "The lower case of c."),
      S("GetNumericValue", "double", ["(char c)"], "'7' → 7."),
      ...OBJECT,
    ],
  },
  { name: "Boolean", doc: "true or false. `bool` is the same type.", members: [S("Parse", "bool", ["(string value)"], '"true"/"false" → bool.'), ...OBJECT] },
  {
    name: "Convert",
    doc: "Converts between types (System).",
    members: [
      S("ToInt32", "int", ["(string value)", "(double value)", "(char value)", "(string value, int fromBase)"], "To an int (from text, a number, or text in another base)."),
      S("ToInt64", "long", ["(string value)", "(double value)"], "To a long."),
      S("ToDouble", "double", ["(string value)", "(int value)"], "To a double."),
      S("ToString", "string", ["(object value)", "(int value, int toBase)"], "To text (optionally in base 2, 8, 10 or 16)."),
      S("ToChar", "char", ["(int value)"], "A character code to a char."),
      S("ToBoolean", "bool", ["(string value)"], "To a bool."),
    ],
  },
  {
    name: "Array",
    doc: "Helpers for arrays (System). Arrays have a fixed length: `int[] a = new int[n];`",
    enumerable: true,
    members: [
      P("Length", "int", "The number of elements."),
      I("Clone", "object", ["()"], "A shallow copy (cast it back: `(int[])a.Clone()`)."),
      I("CopyTo", "void", ["(Array array, int index)"], "Copies the elements into another array."),
      S("Sort", "void", ["(T[] array)", "(T[] array, Comparison<T> comparison)", "(T[] array, int index, int length)"], "Sorts the array in place."),
      S("Reverse", "void", ["(T[] array)"], "Reverses the array in place."),
      S("IndexOf", "int", ["(T[] array, T value)"], "Where value first appears, or -1."),
      S("BinarySearch", "int", ["(T[] array, T value)"], "Finds value in a sorted array (negative if missing)."),
      S("Fill", "void", ["(T[] array, T value)"], "Sets every element to value."),
      S("Resize", "void", ["(ref T[] array, int newSize)"], "Changes the array's length (makes a new array)."),
      S("Copy", "void", ["(Array source, Array destination, int length)"], "Copies elements between arrays."),
      S("Exists", "bool", ["(T[] array, Predicate<T> match)"], "Whether any element matches."),
      S("Find", "T", ["(T[] array, Predicate<T> match)"], "The first element that matches."),
      S("FindAll", "T[]", ["(T[] array, Predicate<T> match)"], "All the elements that match."),
      S("ConvertAll", "?[]", ["(T[] array, Converter<T, TOutput> converter)"], "Converts each element: `Array.ConvertAll(parts, int.Parse)`."),
      S("Empty", "T[]", ["()"], "An empty array."),
      ...OBJECT,
    ],
  },
  {
    name: "List",
    doc: "A resizable list (System.Collections.Generic). `var list = new List<int>();`",
    enumerable: true,
    ctors: ["()", "(int capacity)", "(IEnumerable<T> collection)"],
    members: COLLECTION([
      P("Count", "int", "The number of items."),
      I("Add", "void", ["(T item)"], "Adds an item to the end."),
      I("AddRange", "void", ["(IEnumerable<T> collection)"], "Adds several items to the end."),
      I("Insert", "void", ["(int index, T item)"], "Inserts an item at a position."),
      I("Remove", "bool", ["(T item)"], "Removes the first occurrence; false if it wasn't there."),
      I("RemoveAt", "void", ["(int index)"], "Removes the item at a position."),
      I("RemoveAll", "int", ["(Predicate<T> match)"], "Removes every item that matches; returns how many."),
      I("RemoveRange", "void", ["(int index, int count)"], "Removes several items."),
      I("Clear", "void", ["()"], "Removes everything."),
      I("Contains", "bool", ["(T item)"], "Whether the list contains the item."),
      I("IndexOf", "int", ["(T item)"], "Where the item first appears, or -1."),
      I("LastIndexOf", "int", ["(T item)"], "Where the item last appears, or -1."),
      I("Sort", "void", ["()", "(Comparison<T> comparison)"], "Sorts in place. `list.Sort((a, b) => b.CompareTo(a))` sorts descending."),
      I("Reverse", "void", ["()"], "Reverses in place."),
      I("ToArray", "T[]", ["()"], "Copies the items into an array."),
      I("Find", "T", ["(Predicate<T> match)"], "The first item that matches (or the default)."),
      I("FindAll", "List<T>", ["(Predicate<T> match)"], "Every item that matches."),
      I("FindIndex", "int", ["(Predicate<T> match)"], "The position of the first match, or -1."),
      I("Exists", "bool", ["(Predicate<T> match)"], "Whether any item matches."),
      I("TrueForAll", "bool", ["(Predicate<T> match)"], "Whether every item matches."),
      I("ForEach", "void", ["(Action<T> action)"], "Runs the action on each item."),
      I("GetRange", "List<T>", ["(int index, int count)"], "A copy of part of the list."),
      I("BinarySearch", "int", ["(T item)"], "Finds an item in a sorted list (negative if missing)."),
      I("ConvertAll", "List<?>", ["(Converter<T, TOutput> converter)"], "Converts each item into a new list."),
    ]),
  },
  {
    name: "Dictionary",
    doc: "Key → value lookup (System.Collections.Generic). `var d = new Dictionary<string, int>();`  Read with `d[key]`.",
    enumerable: true,
    ctors: ["()", "(IDictionary<K, V> dictionary)"],
    members: COLLECTION([
      P("Count", "int", "The number of entries."),
      P("Keys", "IEnumerable<K>", "All the keys."),
      P("Values", "IEnumerable<V>", "All the values."),
      I("Add", "void", ["(K key, V value)"], "Adds an entry; throws if the key exists (use `d[key] = value` to add or replace)."),
      I("Remove", "bool", ["(K key)"], "Removes an entry; false if the key wasn't there."),
      I("ContainsKey", "bool", ["(K key)"], "Whether there's an entry for the key."),
      I("ContainsValue", "bool", ["(V value)"], "Whether any entry has the value."),
      I("TryGetValue", "bool", ["(K key, out V value)"], "Looks a key up without throwing: `if (d.TryGetValue(k, out var v)) …`"),
      I("TryAdd", "bool", ["(K key, V value)"], "Adds unless the key exists."),
      I("GetValueOrDefault", "V", ["(K key)", "(K key, V defaultValue)"], "The value, or a default if the key is missing."),
      I("Clear", "void", ["()"], "Removes everything."),
    ]),
  },
  {
    name: "KeyValuePair",
    doc: "One entry of a Dictionary.",
    members: COLLECTION([P("Key", "K", "The entry's key."), P("Value", "V", "The entry's value.")]),
  },
  {
    name: "HashSet",
    doc: "A set of unique items with fast lookup (System.Collections.Generic).",
    enumerable: true,
    ctors: ["()", "(IEnumerable<T> collection)"],
    members: COLLECTION([
      P("Count", "int", "The number of items."),
      I("Add", "bool", ["(T item)"], "Adds an item; false if it was already there."),
      I("Remove", "bool", ["(T item)"], "Removes an item; false if it wasn't there."),
      I("Contains", "bool", ["(T item)"], "Whether the set contains the item (fast)."),
      I("Clear", "void", ["()"], "Removes everything."),
      I("UnionWith", "void", ["(IEnumerable<T> other)"], "Adds every item of other."),
      I("IntersectWith", "void", ["(IEnumerable<T> other)"], "Keeps only items also in other."),
      I("ExceptWith", "void", ["(IEnumerable<T> other)"], "Removes every item of other."),
      I("IsSubsetOf", "bool", ["(IEnumerable<T> other)"], "Whether every item is in other."),
      I("IsSupersetOf", "bool", ["(IEnumerable<T> other)"], "Whether every item of other is here."),
      I("Overlaps", "bool", ["(IEnumerable<T> other)"], "Whether they share any item."),
    ]),
  },
  {
    name: "Queue",
    doc: "First in, first out (System.Collections.Generic). Good for breadth-first search.",
    enumerable: true,
    ctors: ["()", "(IEnumerable<T> collection)"],
    members: COLLECTION([
      P("Count", "int", "The number of items."),
      I("Enqueue", "void", ["(T item)"], "Adds an item at the back."),
      I("Dequeue", "T", ["()"], "Removes and returns the front item."),
      I("Peek", "T", ["()"], "The front item, without removing it."),
      I("Clear", "void", ["()"], "Removes everything."),
      I("Contains", "bool", ["(T item)"], "Whether the queue contains the item."),
    ]),
  },
  {
    name: "Stack",
    doc: "Last in, first out (System.Collections.Generic). Good for depth-first search and brackets.",
    enumerable: true,
    ctors: ["()", "(IEnumerable<T> collection)"],
    members: COLLECTION([
      P("Count", "int", "The number of items."),
      I("Push", "void", ["(T item)"], "Puts an item on top."),
      I("Pop", "T", ["()"], "Removes and returns the top item."),
      I("Peek", "T", ["()"], "The top item, without removing it."),
      I("Clear", "void", ["()"], "Removes everything."),
      I("Contains", "bool", ["(T item)"], "Whether the stack contains the item."),
    ]),
  },
  {
    name: "SortedSet",
    doc: "A set kept in order (System.Collections.Generic).",
    enumerable: true,
    ctors: ["()", "(IEnumerable<T> collection)"],
    members: COLLECTION([
      P("Count", "int", "The number of items."),
      P("Min", "T", "The smallest item."),
      P("Max", "T", "The largest item."),
      I("Add", "bool", ["(T item)"], "Adds an item; false if it was already there."),
      I("Remove", "bool", ["(T item)"], "Removes an item."),
      I("Contains", "bool", ["(T item)"], "Whether the set contains the item."),
      I("GetViewBetween", "SortedSet<T>", ["(T lowerValue, T upperValue)"], "The items between two values."),
    ]),
  },
  {
    name: "StringBuilder",
    doc: "Builds a string piece by piece, much faster than += in a loop (System.Text).",
    ctors: ["()", "(string value)", "(int capacity)"],
    members: COLLECTION([
      P("Length", "int", "The current length."),
      I("Append", "StringBuilder", ["(string value)", "(char value)", "(int value)", "(object value)"], "Adds text to the end."),
      I("AppendLine", "StringBuilder", ["()", "(string value)"], "Adds text and a new line."),
      I("Insert", "StringBuilder", ["(int index, string value)"], "Inserts text."),
      I("Remove", "StringBuilder", ["(int startIndex, int length)"], "Removes characters."),
      I("Replace", "StringBuilder", ["(string oldValue, string newValue)"], "Replaces text."),
      I("Clear", "StringBuilder", ["()"], "Removes everything."),
    ]),
  },
  {
    name: "Random",
    doc: "Random numbers (System). Make one and reuse it.",
    ctors: ["()", "(int seed)"],
    members: COLLECTION([
      I("Next", "int", ["()", "(int maxValue)", "(int minValue, int maxValue)"], "A random int; maxValue is excluded."),
      I("NextDouble", "double", ["()"], "A random double from 0 (inclusive) to 1 (exclusive)."),
    ]),
  },
  {
    name: "Enumerable",
    doc: "Makes sequences (System.Linq).",
    members: [
      S("Range", "IEnumerable<int>", ["(int start, int count)"], "count numbers from start: `Enumerable.Range(1, 5)` is 1 to 5." + LINQ_NOTE),
      S("Repeat", "IEnumerable<?>", ["(TResult element, int count)"], "The same value count times." + LINQ_NOTE),
      S("Empty", "IEnumerable<?>", ["()"], "An empty sequence." + LINQ_NOTE),
    ],
  },
  { name: "IEnumerable", doc: "A sequence you can foreach over (and use LINQ on).", enumerable: true, members: OBJECT },
  {
    name: "Environment",
    doc: "About the program and the computer (System).",
    members: [P("NewLine", "string", "The new-line string.", true), S("Exit", "void", ["(int exitCode)"], "Stops the program now."), P("TickCount", "int", "Milliseconds since the computer started.", true)],
  },
  {
    name: "Stopwatch",
    doc: "Times code (System.Diagnostics).",
    ctors: ["()"],
    members: COLLECTION([
      S("StartNew", "Stopwatch", ["()"], "Makes and starts a stopwatch."),
      I("Start", "void", ["()"], "Starts timing."),
      I("Stop", "void", ["()"], "Stops timing."),
      I("Restart", "void", ["()"], "Resets and starts."),
      P("ElapsedMilliseconds", "long", "Time so far, in ms."),
    ]),
  },
];

const ALIASES: Record<string, string> = {
  string: "String",
  int: "Int32",
  long: "Int64",
  double: "Double",
  float: "Double",
  decimal: "Double",
  char: "Char",
  bool: "Boolean",
  IList: "List",
  ICollection: "List",
  IReadOnlyList: "List",
  IDictionary: "Dictionary",
  SortedDictionary: "Dictionary",
  ISet: "HashSet",
  LinkedList: "List",
};

const ENUMERABLE_ELEMENT = new Set(["List", "HashSet", "Queue", "Stack", "SortedSet", "IEnumerable"]);
const PRIMITIVES = ["int", "long", "double", "float", "decimal", "char", "bool", "string", "byte", "short", "object", "var"];

// ------------------------------------------------------------------ type strings

interface ParsedType {
  base: string;
  args: string[];
  array: number;
}

/** Splits at `sep` outside brackets and strings. `angles`: count <…> too (types, not expressions). */
function splitTop(s: string, sep: string, angles = false): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  let str: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (str) {
      cur += c;
      if (c === "\\") {
        cur += s[++i] ?? "";
      } else if (c === str) str = null;
      continue;
    }
    if (c === '"' || c === "'") str = c;
    if ((angles ? "<([{" : "([{").includes(c)) depth++;
    if ((angles ? ">)]}" : ")]}").includes(c)) depth--;
    if (c === sep && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out;
}

function parseType(t: string): ParsedType {
  let s = t.replace(/\s+/g, "").replace(/^(System\.Collections\.Generic\.|System\.Text\.|System\.)/, "");
  let array = 0;
  while (/\[,*\]$/.test(s)) {
    s = s.replace(/\[,*\]$/, "");
    array++;
  }
  s = s.replace(/\?$/, "");
  const lt = s.indexOf("<");
  if (lt < 0) return { base: s, args: [], array };
  return { base: s.slice(0, lt), args: splitTop(s.slice(lt + 1, s.lastIndexOf(">")), ",", true), array };
}

const canonical = (base: string) => ALIASES[base] ?? base;

function elementType(t: string): string | null {
  const p = parseType(t);
  if (p.array > 0) return t.replace(/\s*\[,*\]\s*$/, "");
  const b = canonical(p.base);
  if (b === "String") return "char";
  if (ENUMERABLE_ELEMENT.has(b)) return p.args[0] ?? null;
  if (b === "Dictionary") return `KeyValuePair<${p.args[0] ?? "?"}, ${p.args[1] ?? "?"}>`;
  return null;
}

function indexType(t: string): string | null {
  const p = parseType(t);
  if (p.array === 0 && canonical(p.base) === "Dictionary") return p.args[1] ?? null;
  return elementType(t);
}

/** The member's return type with T / K / V filled in from the receiver. */
function substitute(ret: string, receiver: string | null): string {
  if (!receiver) return ret;
  const p = parseType(receiver);
  const b = canonical(p.base);
  let T = elementType(receiver) ?? "?";
  let K = "?";
  let V = "?";
  if (p.array === 0 && b === "Dictionary") {
    K = p.args[0] ?? "?";
    V = p.args[1] ?? "?";
  }
  if (p.array === 0 && b === "KeyValuePair") {
    K = p.args[0] ?? "?";
    V = p.args[1] ?? "?";
  }
  if (["Int32", "Int64", "Double", "Char"].includes(b) && p.array === 0) T = receiver;
  return ret.replace(/\bT\b/g, T).replace(/\bK\b/g, K).replace(/\bV\b/g, V);
}

// ------------------------------------------------------------------ your own classes

function userTypes(texts: string[]): TypeInfo[] {
  const out: TypeInfo[] = [];
  for (const raw of texts) {
    const text = stripComments(raw);
    const re = /\b(class|struct|record|interface|enum)\s+([A-Za-z_]\w*)[^{;]*\{/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const open = m.index + m[0].length - 1;
      let depth = 0;
      let end = open;
      for (let i = open; i < text.length; i++) {
        if (text[i] === "{") depth++;
        else if (text[i] === "}" && --depth === 0) {
          end = i;
          break;
        }
      }
      let body = text.slice(open + 1, end);
      // keep only this class's own level: empty every nested block
      for (let prev = ""; prev !== body; ) {
        prev = body;
        body = body.replace(/\{[^{}]*\}/g, "{}");
      }
      const members: Member[] = [];
      if (m[1] === "enum") {
        for (const v of body.split(",").map((x) => x.trim().split(/[\s=]/)[0]).filter((x) => /^[A-Za-z_]\w*$/.test(x))) members.push(C(v, m[2], `${m[2]}.${v}`));
      } else {
        const method = /((?:(?:public|private|protected|internal|static|override|virtual|abstract|async|sealed|new|unsafe|extern)\s+)*)([\w<>[\],.?]+(?:\s*<[^>]*>)?(?:\[\])*)\s+([A-Za-z_]\w*)\s*(?:<[^>]*>)?\s*\(([^)]*)\)\s*(?:\{|=>|;)/g;
        let mm: RegExpExecArray | null;
        while ((mm = method.exec(body))) {
          if (["return", "new", "else", "if", "while", "for", "foreach", "switch", "using", "catch"].includes(mm[2])) continue;
          const existing = members.find((x) => x.name === mm![3] && x.kind === "method");
          const sig = `(${mm[4].trim().replace(/\s+/g, " ")})`;
          if (existing) existing.sigs.push(sig);
          else members.push({ ...I(mm[3], mm[2], [sig], `Declared in your code (class ${m[2]}).`), isStatic: /\bstatic\b/.test(mm[1]) });
        }
        // constructors: Name(…) with no return type
        const ctors: string[] = [];
        const ctorRe = new RegExp(`(?:public|private|protected|internal)?\\s*\\b${m[2]}\\s*\\(([^)]*)\\)\\s*(?::[^{]*)?\\{`, "g");
        let cm: RegExpExecArray | null;
        while ((cm = ctorRe.exec(body))) ctors.push(`(${cm[1].trim().replace(/\s+/g, " ")})`);
        const field = /((?:(?:public|private|protected|internal|static|readonly|const|volatile|new)\s+)*)([\w<>[\],.?]+(?:\s*<[^>]*>)?(?:\[\])*)\s+([A-Za-z_]\w*)\s*(?:;|=[^>]|\{\s*get|=>)/g;
        let fm: RegExpExecArray | null;
        while ((fm = field.exec(body))) {
          if (["return", "new", "else", "using", "class", "struct", "enum"].includes(fm[2]) || members.some((x) => x.name === fm![3])) continue;
          const isConst = /\bconst\b/.test(fm[1]);
          members.push({ ...M(fm[3], /\{\s*get|=>/.test(fm[0]) ? "property" : isConst ? "const" : "field", fm[2], [], `Declared in your code (class ${m[2]}).`), isStatic: isConst || /\bstatic\b/.test(fm[1]) });
        }
        out.push({ name: m[2], doc: `Your ${m[1]}.`, members: [...members, ...OBJECT], ctors: ctors.length ? ctors : ["()"], user: true });
        continue;
      }
      out.push({ name: m[2], doc: `Your ${m[1]}.`, members, user: true });
    }
  }
  return out;
}

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " ")).replace(/\/\/[^\n]*/g, (c) => " ".repeat(c.length));
}

// ------------------------------------------------------------------ the analysis of one file

class Context {
  types = new Map<string, TypeInfo>();
  vars = new Map<string, string>();
  text: string;

  constructor(text: string, others: string[], upTo: number) {
    for (const t of BUILTIN) this.types.set(t.name, t);
    for (const t of userTypes([text, ...others])) this.types.set(t.name, t);
    this.text = stripComments(text);
    this.collectVars(this.text.slice(0, upTo));
  }

  typeInfo(t: string): TypeInfo | null {
    const p = parseType(t);
    if (p.array > 0) return this.types.get("Array") ?? null;
    return this.types.get(canonical(p.base)) ?? null;
  }

  isEnumerable(t: string): boolean {
    const p = parseType(t);
    if (p.array > 0) return true;
    return !!this.types.get(canonical(p.base))?.enumerable;
  }

  members(t: string, statics: boolean): Member[] {
    const info = this.typeInfo(t);
    const own = (info?.members ?? []).filter((m) => !!m.isStatic === statics);
    if (statics) return own;
    const extra = this.isEnumerable(t) ? LINQ.filter((l) => !own.some((o) => o.name === l.name)) : [];
    const base = own.length || extra.length ? [] : OBJECT;
    return [...own, ...extra, ...base];
  }

  private collectVars(text: string) {
    // declarations with a type: "List<int> nums =", "string[] args)", "int n;", "out int x)"
    const typed = new RegExp(
      `(?<![\\w.])((?:[A-Z]\\w*|${PRIMITIVES.filter((p) => p !== "var").join("|")})(?:\\s*<[^;=(){}]*?>)?(?:\\s*\\[\\s*,*\\s*\\])*\\??)\\s+([A-Za-z_]\\w*)\\s*(?==[^=>]|;|,|\\)|\\bin\\b)`,
      "g",
    );
    const varDecl = /\bvar\s+([A-Za-z_]\w*)\s*=\s*([^;]+);/g;
    const foreachDecl = /foreach\s*\(\s*([\w<>[\],\s.?]+?)\s+([A-Za-z_]\w*)\s+in\s+/g;
    const found: { at: number; apply: () => void }[] = [];
    let m: RegExpExecArray | null;
    while ((m = typed.exec(text))) {
      const [type, name] = [m[1], m[2]];
      if (["return", "new", "else", "using", "namespace", "class", "struct", "case", "goto", "throw", "await", "yield", "is", "as", "in", "out", "ref"].includes(type)) continue;
      found.push({ at: m.index, apply: () => this.vars.set(name, type.replace(/\s+/g, "")) });
    }
    while ((m = varDecl.exec(text))) {
      const [name, init] = [m[1], m[2]];
      found.push({
        at: m.index,
        apply: () => {
          const t = this.typeOf(init);
          if (t) this.vars.set(name, t);
        },
      });
    }
    while ((m = foreachDecl.exec(text))) {
      const [type, name] = [m[1].trim(), m[2]];
      const rest = text.slice(m.index + m[0].length);
      const coll = takeBalanced(rest);
      found.push({
        at: m.index,
        apply: () => {
          if (type !== "var") this.vars.set(name, type);
          else {
            const ct = this.typeOf(coll);
            const el = ct ? elementType(ct) : null;
            if (el) this.vars.set(name, el);
          }
        },
      });
    }
    found.sort((a, b) => a.at - b.at).forEach((f) => f.apply());
  }

  /** The type of a lambda parameter, from the call it's passed to: nums.Where(x => x.…,
   *  list.Sort((a, b) => …), dict.Select(kv => …). It's an element of the receiver. */
  lambdaParam(name: string, before: string): string | null {
    const re = /\(([\w\s,]*)\)\s*=>|\b([A-Za-z_]\w*)\s*=>/g;
    let at = -1;
    let m: RegExpExecArray | null;
    while ((m = re.exec(before))) {
      const names = m[1] !== undefined ? m[1].split(",").map((x) => x.trim()) : [m[2]];
      if (names.includes(name)) at = m.index;
    }
    if (at < 0) return null;
    // the unclosed "(" of the call the lambda is an argument of
    let depth = 0;
    let open = -1;
    for (let i = at - 1; i >= 0; i--) {
      const c = before[i];
      if (c === ")" || c === "]") depth++;
      else if (c === "(" || c === "[") {
        if (depth === 0) {
          open = i;
          break;
        }
        depth--;
      }
    }
    if (open < 0) return null;
    const callee = extractExpression(before.slice(0, open));
    const dot = callee.lastIndexOf(".");
    if (dot < 0) return null;
    const recv = this.typeOf(callee.slice(0, dot), before.slice(0, open));
    return recv ? elementType(recv) : null;
  }

  /** The static type of an expression, or null when it can't tell. */
  typeOf(expr: string, before?: string): string | null {
    let e = expr.trim();
    if (!e) return null;
    const cast = /^\(\s*([\w<>[\],]+)\s*\)\s*[\w(]/.exec(e);
    if (cast && (PRIMITIVES.includes(cast[1]) || this.types.has(canonical(parseType(cast[1]).base)))) return cast[1];
    if (/^\$?@?"/.test(e) && /"$/.test(e)) return "string";
    if (/^'.*'$/.test(e)) return "char";
    if (/^-?\d+[lL]$/.test(e)) return "long";
    if (/^-?\d+$/.test(e)) return "int";
    if (/^-?\d*\.\d+[dDfFmM]?$/.test(e)) return "double";
    if (/^(true|false)$/.test(e)) return "bool";
    const nw = /^new\s+([\w.]+(?:\s*<.*?>)?)\s*(\[[^\]]*\])?\s*(?:\(.*\)|\{.*\}|)?$/s.exec(e);
    if (nw && !nw[0].includes(").")) return nw[1].replace(/\s+/g, "") + (nw[2] ? "[]" : "");
    if (/^new\s*\[\s*\]/.test(e)) return null;
    // strip a leading "new X(...)" in a chain: (new List<int>()).…
    const parenNew = /^\((new\s+[^)]*\([^)]*\))\)\.(.*)$/s.exec(e);
    if (parenNew) e = `__new__.${parenNew[2]}`;
    const segments = splitTop(e, ".").map((s) => s.trim());
    if (segments.some((s) => !s)) return null;
    let cur: string | null = null;
    let statics = false;
    for (let i = 0; i < segments.length; i++) {
      const seg = /^(\$?@?"(?:[^"\\]|\\.)*"|[A-Za-z_]\w*)\s*(<[^>]*>)?\s*(\((?:.*)\))?\s*((?:\[[^\]]*\])*)$/s.exec(segments[i]);
      if (!seg) return null;
      const [, name, , call, idx] = seg;
      if (i === 0) {
        if (name === "__new__" && parenNew) cur = this.typeOf(parenNew[1]);
        else if (name.startsWith('"') || name.startsWith("$") || name.startsWith("@")) cur = "string";
        else if (this.vars.has(name) && !call) cur = this.vars.get(name)!;
        else if (before && !call && this.lambdaParam(name, before)) cur = this.lambdaParam(name, before);
        else if (call) {
          const own = this.ownMethod(name);
          cur = own ? own.returns : null;
        } else if (PRIMITIVES.includes(name) || this.types.has(canonical(name))) {
          cur = name;
          statics = true;
        } else return null;
      } else {
        if (!cur) return null;
        const mem = this.members(cur, statics).find((m) => m.name === name);
        if (!mem) return null;
        cur = substitute(mem.returns, statics ? null : cur);
        if (cur.includes("?") && !/[<[]/.test(cur)) return null;
        statics = false;
      }
      if (idx && cur) {
        for (let k = 0; k < (idx.match(/\[/g) ?? []).length; k++) cur = cur ? indexType(cur) : null;
        statics = false;
      }
    }
    return cur;
  }

  /** A method declared in your own code with no class in front (Main's helpers). */
  ownMethod(name: string): Member | null {
    for (const t of this.types.values()) {
      if (!t.user) continue;
      const m = t.members.find((x) => x.name === name && x.kind === "method");
      if (m) return m;
    }
    return null;
  }
}

/** The expression before a cursor: `nums.Where(x => x > 1).ToList()` from a longer line. */
function extractExpression(text: string): string {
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
    } else if (c === '"') {
      i--;
      while (i >= 0 && !(text[i] === '"' && text[i - 1] !== "\\")) i--;
      i--;
      while (i >= 0 && (text[i] === "$" || text[i] === "@")) i--;
    } else if (c === ">" && /\w\s*$/.test(text.slice(0, text.lastIndexOf("<", i)))) {
      const lt = text.lastIndexOf("<", i);
      if (lt < 0) break;
      i = lt - 1;
    } else if (/[\w.]/.test(c)) i--;
    else break;
  }
  let start = i + 1;
  const pre = text.slice(0, start);
  const nw = /new\s+$/.exec(pre);
  if (nw) start = nw.index;
  return text.slice(start, end).trim();
}

/** The text up to the matching close bracket (for `foreach (… in xs)`). */
function takeBalanced(rest: string): string {
  let depth = 0;
  for (let i = 0; i < rest.length; i++) {
    const c = rest[i];
    if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") {
      if (depth === 0) return rest.slice(0, i);
      depth--;
    }
  }
  return rest;
}

// ------------------------------------------------------------------ Monaco providers

const sigLabel = (owner: string, m: Member, sig: string, recv: string | null) => `${substitute(m.returns, recv)} ${owner}.${m.name}${substitute(sig, recv)}`;

function params(sig: string): string[] {
  const inner = sig.trim().replace(/^\(/, "").replace(/\)$/, "").trim();
  return inner ? splitTop(inner, ",", true).map((p) => p.trim()) : [];
}

export interface CSharpProviders {
  completion: Monaco.languages.CompletionItemProvider;
  signature: Monaco.languages.SignatureHelpProvider;
  hover: Monaco.languages.HoverProvider;
}

/** The built-in providers (not registered: lib/csharp-roslyn.ts uses them when Roslyn is down). */
export function curatedCSharp(m: typeof Monaco, extras: { keywords: string[]; builtins: string[]; snippets: [string, string, string][] }): CSharpProviders {
  const K = m.languages.CompletionItemKind;
  const kindOf = (k: Kind) => (k === "method" ? K.Method : k === "property" ? K.Property : k === "const" ? K.Constant : k === "event" ? K.Event : K.Field);

  const contextFor = (model: Monaco.editor.ITextModel, offset: number) => {
    const others = m.editor
      .getModels()
      .filter((x) => x !== model && x.getLanguageId() === "csharp")
      .map((x) => x.getValue());
    return new Context(model.getValue(), others, offset);
  };

  const completion: Monaco.languages.CompletionItemProvider = {
    triggerCharacters: ["."],
    provideCompletionItems(model, position) {
      const word = model.getWordUntilPosition(position);
      const range = new m.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
      const offset = model.getOffsetAt(position);
      const before = model.getValue().slice(0, offset - word.word.length);
      const ctx = contextFor(model, offset);

      // after a dot: the members of whatever's in front
      if (/\.\s*$/.test(before) && !/\d\.\s*$/.test(before)) {
        const expr = extractExpression(before.replace(/\.\s*$/, ""));
        const t = ctx.typeOf(expr, before);
        const isStatic = !!t && (PRIMITIVES.includes(expr) || (ctx.types.has(canonical(expr)) && !ctx.vars.has(expr)));
        if (!t) return { suggestions: [] };
        const owner = isStatic ? expr : t;
        return {
          suggestions: ctx.members(t, isStatic).map((mem, i) => ({
            label: { label: mem.name, description: substitute(mem.returns, isStatic ? null : t) },
            kind: kindOf(mem.kind),
            insertText: mem.name,
            range,
            detail: mem.sigs.length ? sigLabel(owner, mem, mem.sigs[0], isStatic ? null : t) + (mem.sigs.length > 1 ? `  (+${mem.sigs.length - 1} overload${mem.sigs.length > 2 ? "s" : ""})` : "") : `${substitute(mem.returns, isStatic ? null : t)} ${owner}.${mem.name}`,
            documentation: { value: mem.doc + (mem.sigs.length > 1 ? "\n\n" + mem.sigs.map((s) => "`" + mem.name + substitute(s, isStatic ? null : t) + "`").join("  \n") : "") },
            sortText: (mem.isStatic || LINQ.includes(mem) ? "1" : "0") + String(i).padStart(3, "0"),
          })),
        };
      }

      // otherwise: your variables, types, methods, then keywords and snippets
      const items: Monaco.languages.CompletionItem[] = [];
      const seen = new Set<string>();
      const add = (item: Monaco.languages.CompletionItem) => {
        const l = typeof item.label === "string" ? item.label : item.label.label;
        if (seen.has(l) || l === word.word) return;
        seen.add(l);
        items.push(item);
      };
      ctx.vars.forEach((type, name) => add({ label: { label: name, description: type }, kind: K.Variable, insertText: name, range, detail: `(variable) ${type} ${name}`, sortText: "0" + name }));
      for (const t of ctx.types.values()) {
        if (t.user) {
          add({ label: t.name, kind: K.Class, insertText: t.name, range, detail: `class ${t.name}`, documentation: t.doc, sortText: "1" + t.name });
          for (const mem of t.members.filter((x) => x.kind === "method" && !OBJECT.includes(x)))
            add({ label: { label: mem.name, description: mem.returns }, kind: K.Method, insertText: mem.name, range, detail: `${mem.returns} ${t.name}.${mem.name}${mem.sigs[0]}`, documentation: mem.doc, sortText: "1" + mem.name });
        } else if (!["TextReader", "TextWriter", "KeyValuePair", "IEnumerable"].includes(t.name))
          add({ label: t.name, kind: K.Class, insertText: t.name, range, detail: `class ${t.name}`, documentation: t.doc, sortText: "2" + t.name });
      }
      for (const [label, body, detail] of extras.snippets)
        items.push({ label, kind: K.Snippet, insertText: body, insertTextRules: m.languages.CompletionItemInsertTextRule.InsertAsSnippet, range, detail, documentation: body.replace(/\$\{\d+:([^}]*)\}/g, "$1").replace(/\$\d/g, ""), sortText: "3" + label });
      extras.keywords.forEach((k) => add({ label: k, kind: K.Keyword, insertText: k, range, sortText: "4" + k }));
      for (const w of model.getValue().match(/[A-Za-z_][A-Za-z0-9_]{2,}/g) ?? []) add({ label: w, kind: K.Text, insertText: w, range, sortText: "5" + w });
      return { suggestions: items };
    },
  };

  const signature: Monaco.languages.SignatureHelpProvider = {
    signatureHelpTriggerCharacters: ["(", ","],
    signatureHelpRetriggerCharacters: [")"],
    provideSignatureHelp(model, position) {
      const offset = model.getOffsetAt(position);
      const text = model.getValue().slice(Math.max(0, offset - 3000), offset);
      // the unclosed "(" before the cursor, and which argument we're on
      let depth = 0;
      let commas = 0;
      let open = -1;
      let str: string | null = null;
      for (let i = text.length - 1; i >= 0; i--) {
        const c = text[i];
        if (str) {
          if (c === str && text[i - 1] !== "\\") str = null;
          continue;
        }
        if (c === '"' || c === "'") str = c;
        else if (c === ")" || c === "]" || c === "}") depth++;
        else if (c === "(" || c === "[" || c === "{") {
          if (depth === 0) {
            if (c !== "(") return null;
            open = i;
            break;
          }
          depth--;
        } else if (c === "," && depth === 0) commas++;
        else if (c === ";" && depth === 0) return null;
      }
      if (open < 0) return null;
      const callee = extractExpression(text.slice(0, open));
      const ctx = contextFor(model, offset);
      let sigs: { label: string; doc: string; ps: string[] }[] = [];
      const nw = /^new\s+([\w.]+(?:<.*>)?)$/s.exec(callee);
      if (nw) {
        const info = ctx.typeInfo(nw[1]);
        sigs = (info?.ctors ?? []).map((s) => ({ label: `new ${nw[1]}${substitute(s, nw[1])}`, doc: info?.doc ?? "", ps: params(substitute(s, nw[1])) }));
      } else {
        const dot = callee.lastIndexOf(".");
        const name = dot >= 0 ? callee.slice(dot + 1) : callee;
        if (dot >= 0) {
          const recvExpr = callee.slice(0, dot);
          const t = ctx.typeOf(recvExpr, text.slice(0, open));
          if (t) {
            const isStatic = PRIMITIVES.includes(recvExpr) || (ctx.types.has(canonical(recvExpr)) && !ctx.vars.has(recvExpr));
            const mem = ctx.members(t, isStatic).find((x) => x.name === name);
            if (mem) sigs = mem.sigs.map((s) => ({ label: sigLabel(isStatic ? recvExpr : t, mem, s, isStatic ? null : t), doc: mem.doc, ps: params(substitute(s, isStatic ? null : t)) }));
          }
        } else {
          const own = ctx.ownMethod(name);
          if (own) sigs = own.sigs.map((s) => ({ label: `${own.returns} ${name}${s}`, doc: own.doc, ps: params(s) }));
        }
      }
      if (!sigs.length) return null;
      const active = Math.max(0, sigs.findIndex((s) => s.ps.length > commas || s.ps.some((p) => p.startsWith("params "))));
      return {
        value: {
          signatures: sigs.map((s) => ({ label: s.label, documentation: { value: s.doc }, parameters: s.ps.map((p) => ({ label: p })) })),
          activeSignature: active,
          activeParameter: Math.min(commas, Math.max(0, sigs[active].ps.length - 1)),
        },
        dispose() {},
      };
    },
  };

  const hover: Monaco.languages.HoverProvider = {
    provideHover(model, position) {
      const word = model.getWordAtPosition(position);
      if (!word) return null;
      const lineStart = model.getOffsetAt({ lineNumber: position.lineNumber, column: word.startColumn });
      const before = model.getValue().slice(0, lineStart);
      const ctx = contextFor(model, lineStart);
      const range = new m.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
      const code = (s: string) => ({ value: "```csharp\n" + s + "\n```" });
      if (/\.\s*$/.test(before)) {
        const recvExpr = extractExpression(before.replace(/\.\s*$/, ""));
        const t = ctx.typeOf(recvExpr, before);
        if (!t) return null;
        const isStatic = PRIMITIVES.includes(recvExpr) || (ctx.types.has(canonical(recvExpr)) && !ctx.vars.has(recvExpr));
        const mem = ctx.members(t, isStatic).find((x) => x.name === word.word);
        if (!mem) return null;
        const owner = isStatic ? recvExpr : t;
        const lines = mem.sigs.length ? mem.sigs.map((s) => sigLabel(owner, mem, s, isStatic ? null : t)) : [`${substitute(mem.returns, isStatic ? null : t)} ${owner}.${mem.name}`];
        return { range, contents: [code(lines.join("\n")), { value: mem.doc }] };
      }
      if (ctx.vars.has(word.word)) return { range, contents: [code(`(variable) ${ctx.vars.get(word.word)} ${word.word}`)] };
      const info = ctx.types.get(canonical(word.word));
      if (info) return { range, contents: [code(`class ${info.name}`), { value: info.doc }] };
      const own = ctx.ownMethod(word.word);
      if (own) return { range, contents: [code(own.sigs.map((s) => `${own.returns} ${own.name}${s}`).join("\n")), { value: own.doc }] };
      return null;
    },
  };
  return { completion, signature, hover };
}

// exported for tests
export const _internal = { Context, extractExpression, parseType, elementType, substitute };
