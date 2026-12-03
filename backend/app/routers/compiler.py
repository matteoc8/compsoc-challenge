"""The compiler page (/compiler): run a program in any supported language with the files of
the browser session. Nothing is stored; files live only in the visitor's tab.

Runs go through the judge queue behind everything else (a live game and the problem of the
week always come first), at most MAX_ACTIVE at a time across the whole site.
"""

import base64
import io
import re
import time
import zipfile

import logging

import httpx
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field, field_validator

from ..judge.client import ACCEPTED, COMPILE_ERROR, TLE, ExecRequest, JudgeNotConfigured, JudgeUnavailable, Judge0Executor
from ..judge.languages import LANGUAGES, NODE_GLOBALS_DTS, NODE_GLOBALS_FILE, Language, language_for, resolve
from ..judge.queue import PLAYGROUND
from ..limiter import limiter
from ..runtime import rt

log = logging.getLogger("compsoc")

router = APIRouter(tags=["compiler"])

MAX_FILES = 40
MAX_TOTAL_BYTES = 512_000
MAX_STDIN = 100_000
MAX_OUTPUT = 64_000
MAX_ACTIVE = 6  # compiler runs queued or running at once, site-wide
CPU_LIMIT_S = 5
WALL_LIMIT_S = 12
NAME_RE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_.\-]{0,63}$")
JAVA_CLASS_RE = re.compile(r"^[A-Za-z_$][A-Za-z0-9_$]*$")

STATUS = {
    ACCEPTED: "Finished",
    TLE: "Time limit exceeded",
    COMPILE_ERROR: "Compilation error",
    7: "Runtime error (segmentation fault)",
    8: "Runtime error (output too large)",
    9: "Runtime error (arithmetic error, e.g. division by zero)",
    10: "Runtime error (aborted)",
    11: "Runtime error (non-zero exit code)",
    12: "Runtime error",
    13: "Judge error",
    14: "Judge error",
}

_active = 0
_ids: dict[str, tuple[int, str]] = {}
_ids_at = 0.0
IDS_TTL_S = 600


class FileIn(BaseModel):
    name: str
    content: str = Field(default="", max_length=MAX_TOTAL_BYTES)

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        if not NAME_RE.fullmatch(v) or v in (".", ".."):
            raise ValueError(f"“{v}” isn't a valid file name: use letters, digits, _ . and -")
        return v


class RunIn(BaseModel):
    entry: str
    files: list[FileIn] = Field(min_length=1, max_length=MAX_FILES)
    stdin: str = Field(default="", max_length=MAX_STDIN)


def _local() -> bool:
    return not isinstance(rt.executor, Judge0Executor)


async def _language_ids() -> dict[str, tuple[int, str]]:
    """{key: (Judge0 id, Judge0 name)}, looked up from Judge0 and cached for ten minutes."""
    global _ids, _ids_at
    if _local():
        return {k: (0, label) for k, label in rt.executor.local_languages().items()}
    if _ids and time.monotonic() - _ids_at < IDS_TTL_S:
        return _ids
    try:
        found = resolve(await rt.executor.languages())
    except Exception:
        found = {}
    if found:
        python_id = rt.settings.judge0_python_id if rt.settings else None
        if python_id and "python" in found:
            found["python"] = (python_id, found["python"][1])
        _ids, _ids_at = found, time.monotonic()
        return found
    # Judge0 unreachable: assume CE 1.13.1's ids, and ask again on the next request.
    return {lang.key: (lang.default_id, lang.label) for lang in LANGUAGES}


@router.get("/compiler/languages")
async def compiler_languages():
    enabled = rt.settings.compiler_enabled if rt.settings else True
    ids = await _language_ids()
    return {
        "enabled": enabled,
        "judge": "local" if _local() else "judge0",
        "node_types": NODE_GLOBALS_DTS,
        "languages": [
            {"key": lang.key, "label": lang.label, "version": ids[lang.key][1] if lang.key in ids else None, "available": lang.key in ids}
            for lang in LANGUAGES
        ],
    }


def build_request(body: RunIn, lang: Language, language_id: int | None) -> tuple[ExecRequest, str]:
    """The Judge0 submission for running body.entry, and the name Judge0 gives that file."""
    files = {f.name: f.content for f in body.files}
    source = files[body.entry]
    main_file = lang.main_file
    others = {n: c for n, c in files.items() if n != body.entry}

    if lang.key == "java" and body.entry != "Main.java":
        # Java wants the class to match its file, so Main.java just starts the class you ran.
        cls = body.entry[: -len(".java")]
        if not JAVA_CLASS_RE.fullmatch(cls):
            raise HTTPException(422, f"{body.entry} isn't a valid Java class name")
        others[body.entry] = source
        source = f"public class Main {{\n    public static void main(String[] args) throws Exception {{\n        {cls}.main(args);\n    }}\n}}\n"

    if main_file in others:
        raise HTTPException(
            422,
            f"Rename {main_file}: the judge gives the file you run that name. Or run {main_file} itself.",
        )

    options = [lang.options] if lang.options else []
    if lang.key == "typescript" and NODE_GLOBALS_FILE not in others:
        others[NODE_GLOBALS_FILE] = NODE_GLOBALS_DTS
        options.append(NODE_GLOBALS_FILE)
    if lang.compile_together:
        options += sorted(n for n in others if language_for(n) is lang)

    extra = None
    if others:
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
            for n, c in others.items():
                z.writestr(n, c)
        extra = base64.b64encode(buf.getvalue()).decode()

    req = ExecRequest(
        source=source,
        stdin=body.stdin,
        cpu_limit_s=CPU_LIMIT_S,
        wall_limit_s=WALL_LIMIT_S,
        memory_kb=lang.memory_kb,
        language_id=language_id,
        language=lang.key,
        main_file=main_file,
        additional_files=extra,
        compiler_options=" ".join(options) or None,
    )
    return req, main_file


def _cap(s: str, n: int = MAX_OUTPUT) -> tuple[str, bool]:
    return (s[:n], True) if len(s) > n else (s, False)


@router.post("/compiler/run")
@limiter.limit("30/minute")
async def compiler_run(request: Request, body: RunIn):
    global _active
    if rt.settings and not rt.settings.compiler_enabled:
        raise HTTPException(503, "The compiler is switched off right now.")
    names = [f.name for f in body.files]
    if len({n.lower() for n in names}) != len(names):
        raise HTTPException(422, "Two files have the same name")
    if sum(len(f.content.encode()) for f in body.files) > MAX_TOTAL_BYTES:
        raise HTTPException(413, "Your files are too large to run together (500 KB at most)")
    if body.entry not in names:
        raise HTTPException(422, f"There's no file called {body.entry}")
    lang = language_for(body.entry)
    if not lang:
        raise HTTPException(422, f"{body.entry} can't be run: it isn't a program in a supported language")
    ids = await _language_ids()
    if lang.key not in ids:
        if _local():
            raise HTTPException(
                422,
                f"{lang.label} can't run on this computer's test judge (run_local.py). It runs on the real site, which uses Judge0.",
            )
        raise HTTPException(422, f"{lang.label} isn't available on this server")
    language_id = None if _local() else ids[lang.key][0]
    if lang.key == "csharp":
        body = await _lower_csharp(body)
    req, main_file = build_request(body, lang, language_id)

    if _active >= MAX_ACTIVE:
        raise HTTPException(503, "Lots of people are running code right now. Try again in a few seconds.")
    _active += 1
    try:
        [r] = await rt.queue.call(PLAYGROUND, lambda: rt.executor.run_raw([req]))
    except JudgeNotConfigured as e:
        log.error("Judge0 refused a compiler run (%s). Set ENABLE_ADDITIONAL_FILES=true and ENABLE_COMPILER_OPTIONS=true in judge0.conf and recreate judge0-server and judge0-workers.", e)
        raise HTTPException(
            503,
            "The judge on this server isn't set up for programs with more than one file or with compiler options yet (C, C++, Go, Rust, Kotlin, TypeScript). "
            "Single-file programs in other languages still run. An admin needs to update judge0.conf.",
        ) from e
    except JudgeUnavailable as e:
        raise HTTPException(503, "The judge is busy or down. Try again in a minute.") from e
    finally:
        _active -= 1

    stdout, cut = _cap(r.stdout)
    stderr, _ = _cap(r.extra.get("plain_stderr", r.stderr) or "", 16_000)
    compile_output, _ = _cap(r.extra.get("compile_output") or "", 16_000)
    return {
        "status": STATUS.get(r.status_id, "Judge error"),
        "status_id": r.status_id,
        "ok": r.status_id == ACCEPTED,
        "stdout": stdout,
        "stdout_truncated": cut,
        "stderr": stderr,
        "compile_output": compile_output,
        "message": r.extra.get("message") or "",
        "exit_code": r.extra.get("exit_code"),
        "time_ms": r.time_ms,
        "memory_kb": r.memory_kb,
        "language": ids[lang.key][1],
        "main_file": main_file,
    }



# ---------------------------------------------------------------------- C# IntelliSense

async def _lower_csharp(body: RunIn) -> RunIn:
    """Code outside a class (C# 9 top-level statements) is wrapped in a Main method by csharp-ls,
    because Judge0's Mono compiler only knows C# 7. Unchanged when csharp-ls can't be reached."""
    url = rt.settings.csharp_ls_url if rt.settings else ""
    if not url:
        return body
    try:
        async with httpx.AsyncClient(base_url=url.rstrip("/"), timeout=10) as client:
            r = await client.post("/lower", json={"files": [{"name": f.name, "content": f.content} for f in body.files]})
        r.raise_for_status()
        lowered = {f["name"]: f["content"] for f in r.json()["files"]}
    except (httpx.HTTPError, KeyError, ValueError, TypeError):
        log.warning("csharp-ls couldn't wrap top-level C# statements; running the code as written")
        return body
    return body.model_copy(update={"files": [f.model_copy(update={"content": lowered.get(f.name, f.content)}) for f in body.files]})


CSHARP_ACTIONS = {"completion", "resolve", "hover", "signature", "diagnostics", "format", "definition", "rename"}
_csharp_http: httpx.AsyncClient | None = None


@router.post("/compiler/csharp/{action}")
async def csharp_intellisense(action: str, request: Request):
    """Passes the editor's request to the csharp-ls service (Roslyn). No rate limit: the editor
    sends one per keystroke pause. Bodies are capped at 1 MB by the app's middleware."""
    global _csharp_http
    url = rt.settings.csharp_ls_url if rt.settings else ""
    if action not in CSHARP_ACTIONS:
        raise HTTPException(404)
    if not url or (rt.settings and not rt.settings.compiler_enabled):
        raise HTTPException(503, "C# IntelliSense is off")
    if _csharp_http is None:
        _csharp_http = httpx.AsyncClient(base_url=url.rstrip("/"), timeout=10)
    try:
        r = await _csharp_http.post(f"/{action}", content=await request.body(), headers={"content-type": "application/json"})
    except httpx.HTTPError as e:
        raise HTTPException(503, "C# IntelliSense is unavailable") from e
    return Response(r.content, status_code=r.status_code, media_type="application/json")
