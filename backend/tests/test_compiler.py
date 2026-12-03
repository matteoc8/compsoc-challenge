"""The compiler page: language lookup, building Judge0 submissions, and running on the local judge."""

import base64
import io
import shutil
import zipfile

import pytest
from fastapi import HTTPException

from app.judge.client import _which_dotnet_sdk
from app.judge.languages import BY_KEY, language_for, resolve
from app.routers.compiler import FileIn, RunIn, build_request

JUDGE0_CE_1_13_1 = [
    {"id": 48, "name": "C (GCC 7.4.0)"},
    {"id": 50, "name": "C (GCC 9.2.0)"},
    {"id": 49, "name": "C (GCC 8.3.0)"},
    {"id": 75, "name": "C (Clang 7.0.1)"},
    {"id": 51, "name": "C# (Mono 6.6.0.161)"},
    {"id": 52, "name": "C++ (GCC 7.4.0)"},
    {"id": 54, "name": "C++ (GCC 9.2.0)"},
    {"id": 60, "name": "Go (1.13.5)"},
    {"id": 62, "name": "Java (OpenJDK 13.0.1)"},
    {"id": 63, "name": "JavaScript (Node.js 12.14.0)"},
    {"id": 78, "name": "Kotlin (1.3.70)"},
    {"id": 70, "name": "Python (2.7.17)"},
    {"id": 71, "name": "Python (3.8.1)"},
    {"id": 73, "name": "Rust (1.40.0)"},
    {"id": 74, "name": "TypeScript (3.7.4)"},
]


def unzip(b64: str) -> dict[str, str]:
    with zipfile.ZipFile(io.BytesIO(base64.b64decode(b64))) as z:
        return {n: z.read(n).decode() for n in z.namelist()}


def run_in(entry: str, **files: str) -> RunIn:
    return RunIn(entry=entry, files=[FileIn(name=n.replace("__", "."), content=c) for n, c in files.items()])


def test_resolve_picks_newest_version_of_each():
    ids = resolve(JUDGE0_CE_1_13_1)
    assert ids["c"] == (50, "C (GCC 9.2.0)")
    assert ids["cpp"][0] == 54
    assert ids["python"][0] == 71
    assert ids["java"][0] == 62 and ids["javascript"][0] == 63
    assert {k for k in ids} == set(BY_KEY)


def test_language_for():
    assert language_for("main.py").key == "python"
    assert language_for("a.cc").key == "cpp"
    assert language_for("util.h") is None  # headers are never run
    assert language_for("data.txt") is None
    assert language_for("App.java").key == "java"
    assert language_for("x.js").key == "javascript"


def test_cpp_compiles_other_sources_and_ships_headers():
    body = run_in("prog.cpp", prog__cpp="int main(){}", util__cpp="int f(){return 1;}", util__h="int f();", data__txt="1 2")
    req, main = build_request(body, BY_KEY["cpp"], 54)
    assert main == "main.cpp" and req.source == "int main(){}" and req.language_id == 54
    assert req.compiler_options == "-std=c++17 -O2 util.cpp"
    assert unzip(req.additional_files) == {"util.cpp": "int f(){return 1;}", "util.h": "int f();", "data.txt": "1 2"}


def test_python_single_file_has_no_extras():
    req, main = build_request(run_in("hello.py", hello__py="print(1)"), BY_KEY["python"], 71)
    assert main == "script.py" and req.additional_files is None and req.compiler_options is None


def test_java_launcher_when_entry_is_not_main():
    body = run_in("Hello.java", Hello__java="public class Hello { public static void main(String[] a){} }")
    req, main = build_request(body, BY_KEY["java"], 62)
    assert main == "Main.java"
    assert "Hello.main(args);" in req.source
    assert "Hello.java" in unzip(req.additional_files)
    assert "Hello.java" in req.compiler_options


def test_typescript_gets_node_declarations():
    req, main = build_request(run_in("app.ts", app__ts="const fs = require('fs');"), BY_KEY["typescript"], 74)
    assert main == "script.ts"
    assert req.compiler_options == "--target ES2019 --module commonjs node-globals.d.ts"
    assert "declare function require" in unzip(req.additional_files)["node-globals.d.ts"]


def test_other_file_named_like_judge0_main_file_is_refused():
    body = run_in("app.py", app__py="import script", script__py="x = 1")
    with pytest.raises(HTTPException) as e:
        build_request(body, BY_KEY["python"], 71)
    assert e.value.status_code == 422 and "script.py" in e.value.detail


def test_languages_endpoint_on_local_judge(client):
    r = client.get("/api/compiler/languages")
    assert r.status_code == 200
    langs = {l["key"]: l for l in r.json()["languages"]}
    assert r.json()["enabled"] is True
    assert langs["python"]["available"] is True
    assert langs["cpp"]["available"] is False  # the local judge only runs Python


def test_run_python_with_imports_and_data_files(client):
    files = [
        {"name": "main.py", "content": "import helper\nprint(helper.double(int(input())))\nprint(open('data.txt').read().strip())"},
        {"name": "helper.py", "content": "def double(x):\n    return 2 * x\n"},
        {"name": "data.txt", "content": "from a file\n"},
    ]
    r = client.post("/api/compiler/run", json={"entry": "main.py", "files": files, "stdin": "21\n"})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["ok"] is True and out["status"] == "Finished"
    assert out["stdout"].split() == ["42", "from", "a", "file"]


def test_run_shows_runtime_errors(client):
    r = client.post("/api/compiler/run", json={"entry": "a.py", "files": [{"name": "a.py", "content": "1/0"}]})
    out = r.json()
    assert out["ok"] is False and "ZeroDivisionError" in out["stderr"]


def test_run_rejects_bad_requests(client):
    def run(entry, files):
        return client.post("/api/compiler/run", json={"entry": entry, "files": files})

    assert run("x.py", [{"name": "a.py", "content": ""}]).status_code == 422  # no such file
    assert run("notes.txt", [{"name": "notes.txt", "content": ""}]).status_code == 422  # not a program
    assert run("../a.py", [{"name": "../a.py", "content": ""}]).status_code == 422  # bad name
    r = run("Main.java", [{"name": "Main.java", "content": ""}])
    assert r.status_code == 422 and "test judge" in r.json()["detail"]  # not on the local judge
    dup = [{"name": "a.py", "content": ""}, {"name": "A.py", "content": ""}]
    assert run("a.py", dup).status_code == 422


needs_node = pytest.mark.skipif(not shutil.which("node"), reason="Node.js not installed")
needs_dotnet = pytest.mark.skipif(_which_dotnet_sdk() is None, reason=".NET SDK not installed")


@needs_node
def test_run_javascript_locally_with_require(client):
    files = [
        {"name": "app.js", "content": "const u = require('./util');\nconst x = require('fs').readFileSync(0, 'utf8').trim();\nconsole.log(u.shout(x));"},
        {"name": "util.js", "content": "exports.shout = (s) => s.toUpperCase() + '!';"},
    ]
    r = client.post("/api/compiler/run", json={"entry": "app.js", "files": files, "stdin": "hi\n"})
    assert r.status_code == 200, r.text
    assert r.json()["stdout"].strip() == "HI!"


@needs_dotnet
def test_run_csharp_locally(client):
    files = [
        {"name": "Program.cs", "content": "using System;\nclass P { static void Main() { Console.WriteLine(Util.Twice(Console.ReadLine())); } }"},
        {"name": "Util.cs", "content": "static class Util { public static string Twice(string s) => s + s; }"},
    ]
    r = client.post("/api/compiler/run", json={"entry": "Program.cs", "files": files, "stdin": "ab\n"})
    assert r.status_code == 200, r.text
    assert r.json()["ok"] is True and r.json()["stdout"].strip() == "abab"


@needs_dotnet
def test_csharp_compile_errors_name_the_file_and_line(client):
    files = [{"name": "Main.cs", "content": "class P {\n  static void Main() {\n    undefinedThing();\n  }\n}"}]
    out = client.post("/api/compiler/run", json={"entry": "Main.cs", "files": files}).json()
    assert out["status"] == "Compilation error"
    assert "Main.cs(3,5): error CS0103" in out["compile_output"]


def test_csharp_intellisense_proxy_reports_when_service_is_down(client, monkeypatch):
    from app.runtime import rt

    monkeypatch.setattr(rt.settings, "csharp_ls_url", "http://127.0.0.1:1")  # nothing listens there
    r = client.post("/api/compiler/csharp/hover", json={"session": "s", "files": [], "file": "a.cs", "line": 1, "column": 1})
    assert r.status_code == 503
    assert client.post("/api/compiler/csharp/nonsense", json={}).status_code == 404
