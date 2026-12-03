// C# IntelliSense for the compiler page, from Roslyn (the real C# compiler and the engine behind
// C# in VS Code and Visual Studio): completion, hover, parameter hints, errors as you type,
// formatting, go to definition and rename.
//
// One process serves everyone. Each request carries the browser session's .cs files; a session
// keeps its Roslyn workspace for a while so typing only re-checks what changed. Nothing is
// stored on disk and no code is run here.
//
// Language version C# 7.3 and no implicit usings, to match Judge0's Mono compiler, so the
// errors you see as you type are the ones you'd get when you run. The one exception is code
// outside a class (top-level statements), which /lower rewrites into a Main method before a run.

using System.Collections.Concurrent;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.Completion;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.FindSymbols;
using Microsoft.CodeAnalysis.Formatting;
using Microsoft.CodeAnalysis.Host.Mef;
using Microsoft.CodeAnalysis.QuickInfo;
using Microsoft.CodeAnalysis.Rename;
using Microsoft.CodeAnalysis.Text;

var builder = WebApplication.CreateBuilder(args);
builder.WebHost.ConfigureKestrel(k => k.Limits.MaxRequestBodySize = 1_000_000);
builder.Logging.SetMinimumLevel(LogLevel.Warning);
var app = builder.Build();

var sessions = new Sessions();
var gate = new SemaphoreSlim(4); // requests worked on at once
_ = Task.Run(() => sessions.WarmUp()); // JIT Roslyn before the first visitor

app.MapGet("/health", () => Results.Ok(new { ok = true, sessions = sessions.Count, references = References.All.Count, docs = References.HasDocs }));

// Code outside a class (top-level statements, C# 9) for Judge0's Mono compiler, which only knows
// C# 7: wraps the statements in `static class Program { static void Main(string[] args) { ... } }`
// on the same lines, so error line numbers still match the editor.
app.MapPost("/lower", (LowerReq req) =>
{
    if (req.Files is null || req.Files.Length > 60) return Results.BadRequest(new { detail = "bad request" });
    return Results.Ok(new { files = TopLevel.Lower(req.Files) });
});

app.MapPost("/{action}", async (string action, Req req) =>
{
    if (req.Files is null || req.Files.Length > 60 || string.IsNullOrEmpty(req.Session) || req.Session.Length > 64)
        return Results.BadRequest(new { detail = "bad request" });
    if (!await gate.WaitAsync(TimeSpan.FromSeconds(5))) return Results.StatusCode(503);
    try
    {
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(8));
        var s = sessions.Get(req.Session);
        await s.Lock.WaitAsync(cts.Token);
        try
        {
            s.Update(req.Files);
            return action switch
            {
                "completion" => Results.Ok(await Features.Completion(s, req, cts.Token)),
                "resolve" => Results.Ok(await Features.Resolve(s, req, cts.Token)),
                "hover" => Results.Ok(await Features.Hover(s, req, cts.Token)),
                "signature" => Results.Ok(await Features.Signature(s, req, cts.Token)),
                "diagnostics" => Results.Ok(await Features.Diagnostics(s, cts.Token)),
                "format" => Results.Ok(await Features.Format(s, req, cts.Token)),
                "definition" => Results.Ok(await Features.Definition(s, req, cts.Token)),
                "rename" => Results.Ok(await Features.Rename(s, req, cts.Token)),
                _ => Results.NotFound(),
            };
        }
        finally { s.Lock.Release(); }
    }
    catch (OperationCanceledException) { return Results.StatusCode(504); }
    finally { gate.Release(); }
});

app.Run();

public record FileIn(string Name, string Content);
public record LowerReq(FileIn[] Files);

static class TopLevel
{
    /// <summary>What a file looks like once its top-level statements are wrapped in Main.
    /// Inserts are (position in the original text, length added there), to map positions back.</summary>
    public record Lowered(string Text, List<(int At, int Length)> Inserts)
    {
        public int ToOriginal(int pos)
        {
            int shift = 0;
            foreach (var (at, len) in Inserts)
            {
                if (pos < at + shift) break;
                if (pos < at + shift + len) return at; // inside the added text
                shift += len;
            }
            return pos - shift;
        }
    }

    static readonly CSharpParseOptions Latest = new(LanguageVersion.Latest);

    public static string WrapperName(IEnumerable<string> csTexts) =>
        csTexts.SelectMany(t => CSharpSyntaxTree.ParseText(t, Latest).GetRoot().DescendantNodes().OfType<BaseTypeDeclarationSyntax>())
            .Any(d => d.Identifier.Text == "Program") ? "TopLevelProgram" : "Program";

    public static FileIn[] Lower(FileIn[] files)
    {
        static bool IsCs(FileIn f) => f.Name.EndsWith(".cs", StringComparison.OrdinalIgnoreCase);
        var name = WrapperName(files.Where(IsCs).Select(f => f.Content));
        return files.Select(f => IsCs(f) ? new FileIn(f.Name, Lower(f.Content, name)?.Text ?? f.Content) : f).ToArray();
    }

    /// <summary>The usings every file gets without writing them, as in a .NET 6+ project.</summary>
    public static readonly string[] Implicit = { "System", "System.Collections.Generic", "System.IO", "System.Linq", "System.Text", "System.Threading", "System.Threading.Tasks" };
    public const string ImplicitFile = "__implicit_usings.cs";

    /// <summary>The file as Judge0's compiler gets it: the implicit usings it doesn't already have,
    /// and code outside a class wrapped in Main. `#line` keeps the compiler's line numbers the
    /// editor's, and nothing moves sideways. Null when nothing needed changing.</summary>
    public static Lowered? Lower(string text, string name)
    {
        var root = (CompilationUnitSyntax)CSharpSyntaxTree.ParseText(text, Latest).GetRoot();
        var inserts = new List<(int At, string Text)>();
        var sb = new StringBuilder(text);

        var have = root.Usings.Where(u => u.Alias == null && u.StaticKeyword.Span.Length == 0).Select(u => u.Name!.ToString().Replace(" ", "")).ToHashSet();
        var missing = Implicit.Where(u => !have.Contains(u)).ToList();
        if (missing.Count > 0 && root.Externs.Count == 0)
            inserts.Add((0, string.Join(" ", missing.Select(u => $"using {u};")) + "\n#line 1\n"));

        var members = root.Members.ToList();
        var globals = members.OfType<GlobalStatementSyntax>().ToList();
        int first = globals.Count > 0 ? members.IndexOf(globals[0]) : 0, last = globals.Count > 0 ? members.IndexOf(globals[^1]) : -1;
        // statements must come before the types in C#; if they don't, leave it for the compiler to report
        if (globals.Count > 0 && !members.Skip(first).Take(last - first + 1).Any(m => m is not GlobalStatementSyntax))
        {
            static bool Outer(SyntaxNode n) => n is not (LocalFunctionStatementSyntax or AnonymousFunctionExpressionSyntax);
            var nodes = globals.SelectMany(g => g.DescendantNodesAndSelf(Outer)).ToList();
            bool isAsync = nodes.Any(n => n is AwaitExpressionSyntax || n is ForEachStatementSyntax fe && fe.AwaitKeyword.Span.Length > 0 || n is UsingStatementSyntax us && us.AwaitKeyword.Span.Length > 0);
            bool returnsInt = nodes.OfType<ReturnStatementSyntax>().Any(r => r.Expression != null);
            var ret = (isAsync, returnsInt) switch
            {
                (true, true) => "async System.Threading.Tasks.Task<int>",
                (true, false) => "async System.Threading.Tasks.Task",
                (false, true) => "int",
                _ => "void",
            };
            int start = globals[0].SpanStart, end = globals[^1].Span.End;
            // `static` on a local function is C# 8; blank it out (same length, so columns don't move)
            foreach (var t in globals.SelectMany(g => g.DescendantNodesAndSelf().OfType<LocalFunctionStatementSyntax>())
                         .SelectMany(f => f.Modifiers.Where(m => m.IsKind(SyntaxKind.StaticKeyword))))
                sb.Remove(t.SpanStart, t.Span.Length).Insert(t.SpanStart, new string(' ', t.Span.Length));
            var header = $"static class {name} {{ static {ret} Main(string[] args) {{";
            int lineStart = text.LastIndexOf('\n', Math.Max(0, start - 1)) + 1;
            if (start == 0) lineStart = 0;
            if (text[lineStart..start].Trim().Length == 0)
            {
                int line = text[..lineStart].Count(c => c == '\n') + 1;
                inserts.Add((lineStart, $"{header}\n#line {line}\n"));
            }
            else inserts.Add((start, header + " "));
            inserts.Add((end, " } }"));
        }
        if (inserts.Count == 0) return null;
        // apply from the end so earlier positions stay valid (stable for equal positions)
        foreach (var (at, add) in inserts.Select((x, k) => (x, k)).OrderByDescending(x => x.x.At).ThenByDescending(x => x.k).Select(x => x.x))
            sb.Insert(at, add);
        return new Lowered(sb.ToString(), inserts.Select(x => (x.At, x.Text.Length)).ToList());
    }
}
public record Req(string Session, FileIn[] Files, string? File, int Line, int Column, int? Index, string? NewName);

/// <summary>.NET's reference assemblies, with their XML docs when the SDK has them.</summary>
static class References
{
    public static bool HasDocs { get; private set; }
    public static readonly IReadOnlyList<MetadataReference> All = Load();

    static List<MetadataReference> Load()
    {
        var dir = Environment.GetEnvironmentVariable("REF_DIR");
        if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) dir = FindRefPack();
        var refs = new List<MetadataReference>();
        if (dir != null)
        {
            foreach (var dll in Directory.GetFiles(dir, "*.dll"))
            {
                var xml = Path.ChangeExtension(dll, ".xml");
                DocumentationProvider? docs = File.Exists(xml) ? XmlDocumentationProvider.CreateFromFile(xml) : null;
                if (docs != null) HasDocs = true;
                refs.Add(MetadataReference.CreateFromFile(dll, documentation: docs));
            }
            if (refs.Count > 0) return refs;
        }
        // No reference pack: the running runtime's own assemblies (no documentation).
        var tpa = (AppContext.GetData("TRUSTED_PLATFORM_ASSEMBLIES") as string ?? "").Split(Path.PathSeparator);
        foreach (var p in tpa)
        {
            var n = Path.GetFileName(p);
            if (n.StartsWith("System.") || n is "System.dll" or "mscorlib.dll" or "netstandard.dll" or "Microsoft.CSharp.dll" or "Microsoft.Win32.Primitives.dll")
                refs.Add(MetadataReference.CreateFromFile(p));
        }
        return refs;
    }

    /// <summary>dotnet/packs/Microsoft.NETCore.App.Ref/{newest}/ref/net*/</summary>
    static string? FindRefPack()
    {
        var shared = Path.GetDirectoryName(typeof(object).Assembly.Location)!; // dotnet/shared/Microsoft.NETCore.App/8.0.x
        var root = Path.GetFullPath(Path.Combine(shared, "..", "..", ".."));
        var packs = Path.Combine(root, "packs", "Microsoft.NETCore.App.Ref");
        if (!Directory.Exists(packs)) return null;
        var major = Environment.Version.Major;
        var best = Directory.GetDirectories(packs)
            .Select(d => (dir: d, ok: Version.TryParse(Path.GetFileName(d).Split('-')[0], out var v), v))
            .Where(x => x.ok && x.v!.Major == major)
            .OrderByDescending(x => x.v)
            .Select(x => x.dir)
            .FirstOrDefault();
        if (best == null) return null;
        var refDir = Directory.GetDirectories(Path.Combine(best, "ref")).OrderByDescending(d => d).FirstOrDefault();
        return refDir;
    }
}

class Session
{
    public readonly AdhocWorkspace Workspace = new(MefHostServices.DefaultHost);
    public readonly ProjectId ProjectId = ProjectId.CreateNewId();
    public readonly Dictionary<string, DocumentId> Docs = new();
    public readonly SemaphoreSlim Lock = new(1);
    public DateTime Used = DateTime.UtcNow;
    public CompletionList? LastList;
    public Document? LastDoc;

    public Session()
    {
        Workspace.AddProject(ProjectInfo.Create(
            ProjectId, VersionStamp.Create(), "session", "session", LanguageNames.CSharp,
            compilationOptions: new CSharpCompilationOptions(OutputKind.ConsoleApplication, allowUnsafe: true, nullableContextOptions: NullableContextOptions.Disable),
            parseOptions: new CSharpParseOptions(LanguageVersion.CSharp7_3),
            metadataReferences: References.All));
        // completion and hover know the implicit usings through one hidden file (C# 10 global usings)
        ImplicitDoc = DocumentId.CreateNewId(ProjectId);
        Workspace.TryApplyChanges(Workspace.CurrentSolution.AddDocument(ImplicitDoc, TopLevel.ImplicitFile,
            SourceText.From(string.Concat(TopLevel.Implicit.Select(u => $"global using {u};\n"))), filePath: "/session/" + TopLevel.ImplicitFile));
    }

    public readonly DocumentId ImplicitDoc;

    public Solution Solution => Workspace.CurrentSolution;

    /// <summary>Makes the project's documents match the files sent (only .cs files).</summary>
    public void Update(FileIn[] files)
    {
        Used = DateTime.UtcNow;
        var sol = Solution;
        var wanted = files.Where(f => f.Name.EndsWith(".cs", StringComparison.OrdinalIgnoreCase)).GroupBy(f => f.Name).Select(g => g.First()).ToList();
        foreach (var gone in Docs.Keys.Except(wanted.Select(f => f.Name)).ToList())
        {
            sol = sol.RemoveDocument(Docs[gone]);
            Docs.Remove(gone);
        }
        foreach (var f in wanted)
        {
            if (Docs.TryGetValue(f.Name, out var id))
            {
                var doc = sol.GetDocument(id)!;
                if (doc.TryGetText(out var old) && old.ToString() == f.Content) continue;
                sol = sol.WithDocumentText(id, SourceText.From(f.Content, Encoding.UTF8));
            }
            else
            {
                id = DocumentId.CreateNewId(ProjectId, f.Name);
                sol = sol.AddDocument(DocumentInfo.Create(id, f.Name, loader: TextLoader.From(TextAndVersion.Create(SourceText.From(f.Content, Encoding.UTF8), VersionStamp.Create())), filePath: "/session/" + f.Name));
                Docs[f.Name] = id;
            }
        }
        if (sol != Solution) Workspace.TryApplyChanges(sol);
    }

    public Document? Doc(string? name) => name != null && Docs.TryGetValue(name, out var id) ? Solution.GetDocument(id) : null;

    public static int Offset(SourceText text, int line, int column)
    {
        var l = Math.Clamp(line - 1, 0, text.Lines.Count - 1);
        var tl = text.Lines[l];
        return Math.Min(tl.Start + Math.Max(column - 1, 0), tl.End);
    }
}

class Sessions
{
    readonly ConcurrentDictionary<string, Session> all = new();
    const int Max = 40;
    static readonly TimeSpan Idle = TimeSpan.FromMinutes(10);
    public int Count => all.Count;

    public Session Get(string id)
    {
        Sweep();
        return all.GetOrAdd(id, _ => new Session());
    }

    void Sweep()
    {
        var now = DateTime.UtcNow;
        foreach (var (k, s) in all)
            if (now - s.Used > Idle) Drop(k);
        while (all.Count >= Max)
        {
            var oldest = all.OrderBy(kv => kv.Value.Used).First().Key;
            Drop(oldest);
        }
    }

    void Drop(string k)
    {
        if (all.TryRemove(k, out var s)) s.Workspace.Dispose();
    }

    public async Task WarmUp()
    {
        try
        {
            var s = new Session();
            s.Update(new[] { new FileIn("Warm.cs", "using System;\nclass P { static void Main() { Console.WriteLine(\"hi\"); } }") });
            var doc = s.Doc("Warm.cs")!;
            await CompletionService.GetService(doc)!.GetCompletionsAsync(doc, 60);
            _ = (await doc.Project.GetCompilationAsync())!.GetDiagnostics();
            s.Workspace.Dispose();
        }
        catch { /* only a warm-up */ }
    }
}

static class Syntax
{
    public static SyntaxToken Open(this BaseArgumentListSyntax a) => a is ArgumentListSyntax p ? p.OpenParenToken : ((BracketedArgumentListSyntax)a).OpenBracketToken;
    public static SyntaxToken Close(this BaseArgumentListSyntax a) => a is ArgumentListSyntax p ? p.CloseParenToken : ((BracketedArgumentListSyntax)a).CloseBracketToken;
}

static class Features
{
    static object Range(SourceText text, TextSpan span)
    {
        var s = text.Lines.GetLinePosition(span.Start);
        var e = text.Lines.GetLinePosition(span.End);
        return new { startLine = s.Line + 1, startColumn = s.Character + 1, endLine = e.Line + 1, endColumn = e.Character + 1 };
    }

    public static async Task<object> Completion(Session s, Req r, CancellationToken ct)
    {
        var doc = s.Doc(r.File);
        if (doc == null) return new { items = Array.Empty<object>() };
        var text = await doc.GetTextAsync(ct);
        var pos = Session.Offset(text, r.Line, r.Column);
        var service = CompletionService.GetService(doc);
        if (service == null) return new { items = Array.Empty<object>() };
        var list = await service.GetCompletionsAsync(doc, pos, cancellationToken: ct);
        s.LastList = list;
        s.LastDoc = doc;
        var items = list.ItemsList.Select((it, i) => new
        {
            i,
            label = it.DisplayTextPrefix + it.DisplayText + it.DisplayTextSuffix,
            insert = it.Properties.TryGetValue("InsertionText", out var ins) ? ins : it.DisplayText,
            kind = it.Tags.FirstOrDefault() ?? "",
            detail = it.InlineDescription,
            sort = it.SortText,
            filter = it.FilterText,
            preselect = it.Rules.MatchPriority > 0,
        }).ToList();
        return new { items, range = Range(text, list.Span) };
    }

    public static async Task<object> Resolve(Session s, Req r, CancellationToken ct)
    {
        if (s.LastList == null || s.LastDoc == null || r.Index is not int i || i < 0 || i >= s.LastList.ItemsList.Count) return new { };
        var service = CompletionService.GetService(s.LastDoc)!;
        var desc = await service.GetDescriptionAsync(s.LastDoc, s.LastList.ItemsList[i], ct);
        var full = desc?.Text ?? "";
        var nl = full.IndexOf('\n');
        return nl < 0 ? new { detail = full, documentation = "" } : new { detail = full[..nl].TrimEnd('\r'), documentation = full[(nl + 1)..].Trim() };
    }

    public static async Task<object?> Hover(Session s, Req r, CancellationToken ct)
    {
        var doc = s.Doc(r.File);
        if (doc == null) return null;
        var text = await doc.GetTextAsync(ct);
        var pos = Session.Offset(text, r.Line, r.Column);
        var service = QuickInfoService.GetService(doc);
        var info = service == null ? null : await service.GetQuickInfoAsync(doc, pos, ct);
        if (info == null || info.Sections.Length == 0) return null;
        string Section(string kind) => string.Join("", info.Sections.Where(x => x.Kind == kind).Select(x => x.Text));
        return new
        {
            code = Section(QuickInfoSectionKinds.Description),
            docs = Section(QuickInfoSectionKinds.DocumentationComments),
            extra = string.Join("\n", info.Sections.Where(x => x.Kind is not (QuickInfoSectionKinds.Description or QuickInfoSectionKinds.DocumentationComments)).Select(x => x.Text)),
            range = Range(text, info.Span),
        };
    }

    static readonly SymbolDisplayFormat TypeFormat = SymbolDisplayFormat.MinimallyQualifiedFormat;

    static string Param(IParameterSymbol p)
    {
        var sb = new StringBuilder();
        if (p.IsParams) sb.Append("params ");
        sb.Append(p.RefKind switch { RefKind.Ref => "ref ", RefKind.Out => "out ", RefKind.In => "in ", _ => "" });
        sb.Append(p.Type.ToDisplayString(TypeFormat)).Append(' ').Append(p.Name);
        if (p.HasExplicitDefaultValue) sb.Append(" = ").Append(p.ExplicitDefaultValue switch { null => "null", string str => $"\"{str}\"", bool b => b ? "true" : "false", var v => v.ToString() });
        return sb.ToString();
    }

    static (string summary, Dictionary<string, string> ps) Docs(ISymbol sym)
    {
        var xml = sym.GetDocumentationCommentXml() ?? "";
        string Clean(string x) => Regex.Replace(Regex.Replace(x, "<(see|paramref|typeparamref) (?:cref|name|langword)=\"(?:[A-Z]:)?([^\"]+)\"\\s*/>", m => m.Groups[2].Value.Split('.').Last()), "<[^>]+>", "").Trim();
        var summary = Regex.Match(xml, "<summary>(.*?)</summary>", RegexOptions.Singleline);
        var ps = Regex.Matches(xml, "<param name=\"([^\"]+)\">(.*?)</param>", RegexOptions.Singleline).ToDictionary(m => m.Groups[1].Value, m => Clean(m.Groups[2].Value));
        return (summary.Success ? Regex.Replace(Clean(summary.Groups[1].Value), "\\s+", " ") : "", ps);
    }

    public static async Task<object?> Signature(Session s, Req r, CancellationToken ct)
    {
        var doc = s.Doc(r.File);
        if (doc == null) return null;
        var text = await doc.GetTextAsync(ct);
        var pos = Session.Offset(text, r.Line, r.Column);
        var root = await doc.GetSyntaxRootAsync(ct);
        var model = await doc.GetSemanticModelAsync(ct);
        if (root == null || model == null) return null;
        var token = root.FindToken(Math.Max(0, pos - 1));
        var args = token.Parent?.AncestorsAndSelf().OfType<BaseArgumentListSyntax>()
            .FirstOrDefault(a => a.Open().SpanStart < pos && (a.Close().IsMissing || pos <= a.Close().SpanStart));
        if (args == null) return null;
        IEnumerable<IMethodSymbol> methods = Array.Empty<IMethodSymbol>();
        ISymbol? chosen = null;
        switch (args.Parent)
        {
            case InvocationExpressionSyntax inv:
                methods = model.GetMemberGroup(inv.Expression, ct).OfType<IMethodSymbol>();
                chosen = model.GetSymbolInfo(inv, ct).Symbol;
                break;
            case BaseObjectCreationExpressionSyntax create:
                if (model.GetTypeInfo(create, ct).Type is INamedTypeSymbol t)
                    methods = t.InstanceConstructors.Where(c => model.IsAccessible(pos, c));
                chosen = model.GetSymbolInfo(create, ct).Symbol;
                break;
            case ConstructorInitializerSyntax init:
                chosen = model.GetSymbolInfo(init, ct).Symbol;
                if (chosen?.ContainingType is INamedTypeSymbol ct2) methods = ct2.InstanceConstructors;
                break;
        }
        var list = methods.Distinct<IMethodSymbol>(SymbolEqualityComparer.Default).Take(30).ToList();
        if (list.Count == 0) return null;
        var commas = args.Arguments.GetSeparators().Count(sep => sep.SpanStart < pos);
        var sigs = list.Select(m =>
        {
            var (summary, ps) = Docs(m);
            var name = m.MethodKind == MethodKind.Constructor ? m.ContainingType.ToDisplayString(TypeFormat) : $"{m.ReturnType.ToDisplayString(TypeFormat)} {m.ContainingType?.ToDisplayString(TypeFormat)}.{m.Name}";
            var parameters = m.Parameters.Select(p => new { label = Param(p), doc = ps.GetValueOrDefault(p.Name, "") }).ToList();
            return new { label = $"{name}({string.Join(", ", parameters.Select(p => p.label))})", doc = summary, parameters };
        }).ToList();
        var active = chosen != null ? list.FindIndex(m => SymbolEqualityComparer.Default.Equals(m, chosen) || SymbolEqualityComparer.Default.Equals(m, chosen.OriginalDefinition)) : -1;
        if (active < 0) active = Math.Max(0, list.FindIndex(m => m.Parameters.Length > commas || m.Parameters.Any(p => p.IsParams)));
        return new { signatures = sigs, active, parameter = commas };
    }

    /// <summary>Errors as Judge0's compiler will see them: files with code outside a class are
    /// checked as /lower rewrites them, and positions are mapped back to what's in the editor.</summary>
    public static async Task<object> Diagnostics(Session s, CancellationToken ct)
    {
        var sol = s.Solution.RemoveDocument(s.ImplicitDoc); // the wrapped files carry their usings themselves
        var project = sol.GetProject(s.ProjectId)!;
        var texts = new Dictionary<DocumentId, SourceText>();
        foreach (var d in project.Documents) texts[d.Id] = await d.GetTextAsync(ct);
        var name = TopLevel.WrapperName(texts.Values.Select(t => t.ToString()));
        var lowered = new Dictionary<string, (TopLevel.Lowered L, SourceText Original)>();
        foreach (var d in project.Documents)
        {
            var l = TopLevel.Lower(texts[d.Id].ToString(), name);
            if (l == null) continue;
            lowered[d.Name] = (l, texts[d.Id]);
            sol = sol.WithDocumentText(d.Id, SourceText.From(l.Text));
        }
        var compilation = await sol.GetProject(s.ProjectId)!.GetCompilationAsync(ct);
        var diags = compilation!.GetDiagnostics(ct)
            .Where(d => d.Severity >= DiagnosticSeverity.Warning && d.Location.IsInSource)
            .Take(200)
            .Select(d =>
            {
                var file = Path.GetFileName(d.Location.SourceTree!.FilePath);
                LinePositionSpan span;
                if (lowered.TryGetValue(file, out var lw))
                {
                    var a = lw.L.ToOriginal(d.Location.SourceSpan.Start);
                    var b = Math.Max(a, lw.L.ToOriginal(d.Location.SourceSpan.End));
                    span = lw.Original.Lines.GetLinePositionSpan(TextSpan.FromBounds(Math.Min(a, lw.Original.Length), Math.Min(b, lw.Original.Length)));
                }
                else span = d.Location.GetLineSpan().Span;
                return new
                {
                    file,
                    startLine = span.Start.Line + 1,
                    startColumn = span.Start.Character + 1,
                    endLine = span.End.Line + 1,
                    endColumn = span.End.Character + 1,
                    severity = d.Severity == DiagnosticSeverity.Error ? "error" : "warning",
                    code = d.Id,
                    message = d.GetMessage(),
                };
            });
        return new { diagnostics = diags };
    }

    public static async Task<object?> Format(Session s, Req r, CancellationToken ct)
    {
        var doc = s.Doc(r.File);
        if (doc == null) return null;
        var formatted = await Formatter.FormatAsync(doc, cancellationToken: ct);
        return new { text = (await formatted.GetTextAsync(ct)).ToString() };
    }

    public static async Task<object> Definition(Session s, Req r, CancellationToken ct)
    {
        var doc = s.Doc(r.File);
        if (doc == null) return new { locations = Array.Empty<object>() };
        var text = await doc.GetTextAsync(ct);
        var sym = await SymbolFinder.FindSymbolAtPositionAsync(doc, Session.Offset(text, r.Line, r.Column), ct);
        if (sym == null) return new { locations = Array.Empty<object>() };
        var locs = new List<object>();
        foreach (var loc in sym.Locations.Where(l => l.IsInSource))
        {
            var span = loc.GetLineSpan();
            locs.Add(new { file = Path.GetFileName(span.Path), startLine = span.StartLinePosition.Line + 1, startColumn = span.StartLinePosition.Character + 1, endLine = span.EndLinePosition.Line + 1, endColumn = span.EndLinePosition.Character + 1 });
        }
        return new { locations = locs };
    }

    public static async Task<object> Rename(Session s, Req r, CancellationToken ct)
    {
        var doc = s.Doc(r.File);
        if (doc == null || string.IsNullOrWhiteSpace(r.NewName) || !SyntaxFacts.IsValidIdentifier(r.NewName)) return new { error = "That isn't a valid C# name" };
        var text = await doc.GetTextAsync(ct);
        var sym = await SymbolFinder.FindSymbolAtPositionAsync(doc, Session.Offset(text, r.Line, r.Column), ct);
        if (sym == null || !sym.Locations.Any(l => l.IsInSource)) return new { error = "You can only rename things declared in your own code" };
        var sol = await Renamer.RenameSymbolAsync(s.Solution, sym, new SymbolRenameOptions(), r.NewName, ct);
        var changed = new List<object>();
        foreach (var (name, id) in s.Docs)
        {
            var before = (await s.Solution.GetDocument(id)!.GetTextAsync(ct)).ToString();
            var after = (await sol.GetDocument(id)!.GetTextAsync(ct)).ToString();
            if (before != after) changed.Add(new { name, content = after });
        }
        return new { files = changed };
    }
}
