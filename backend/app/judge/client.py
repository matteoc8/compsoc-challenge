"""Code execution backends.

Judge0Executor talks to a self-hosted Judge0 CE (or RapidAPI) using batch submit + poll.
LocalExecutor runs Python in a plain subprocess with timeouts only: it is NOT a sandbox
and exists so the app can be developed and tested on machines that can't run Judge0.
"""

import asyncio
import base64
import io
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile
from dataclasses import dataclass, field

import httpx

# Judge0 status ids
IN_QUEUE, PROCESSING, ACCEPTED, WRONG_ANSWER, TLE, COMPILE_ERROR = 1, 2, 3, 4, 5, 6
RUNTIME_ERRORS = range(7, 13)  # SIGSEGV, SIGXFSZ, SIGFPE, SIGABRT, NZEC, other
INTERNAL_ERROR, EXEC_FORMAT_ERROR = 13, 14

STATUS_TEXT = {
    ACCEPTED: "Accepted",
    WRONG_ANSWER: "Wrong Answer",
    TLE: "Time Limit Exceeded",
    COMPILE_ERROR: "Compilation Error",
    INTERNAL_ERROR: "Judge Error",
    EXEC_FORMAT_ERROR: "Judge Error",
}


def status_text(status_id: int) -> str:
    if status_id in RUNTIME_ERRORS:
        return "Runtime Error"
    return STATUS_TEXT.get(status_id, "Judge Error")


class JudgeUnavailable(Exception):
    """Judge0 could not be reached or did not finish in time."""


class JudgeNotConfigured(JudgeUnavailable):
    """Judge0 refused extra files or compiler options: judge0.conf needs ENABLE_ADDITIONAL_FILES
    and ENABLE_COMPILER_OPTIONS set to true, and the Judge0 containers restarted."""


@dataclass
class ExecRequest:
    source: str
    stdin: str = ""
    cpu_limit_s: float = 2
    wall_limit_s: float = 5
    memory_kb: int = 128_000
    # The compiler page only; None = the executor's default (Python) and no extras.
    language_id: int | None = None
    additional_files: str | None = None  # base64 zip, unpacked next to the main file
    compiler_options: str | None = None
    # The compiler page on the local judge: the language key (python, csharp, …) and the name
    # Judge0 would give the main file. None = Python as script.py (the Challenge and weekly).
    language: str | None = None
    main_file: str | None = None


@dataclass
class ExecResult:
    status_id: int
    stdout: str = ""
    stderr: str = ""
    time_ms: int | None = None
    memory_kb: int | None = None
    extra: dict = field(default_factory=dict)

    @property
    def ran_ok(self) -> bool:
        return self.status_id == ACCEPTED


def normalise_output(s: str) -> str:
    """Strip trailing whitespace on each line and trailing blank lines."""
    lines = s.replace("\r\n", "\n").split("\n")
    return "\n".join(line.rstrip() for line in lines).rstrip("\n")


def outputs_match(actual: str, expected: str) -> bool:
    return normalise_output(actual) == normalise_output(expected)


_LINE_RE = re.compile(r'File "([^"]*)", line (\d+)')


def summarise_error(stderr: str) -> str:
    """Exception type and line number only. Messages are dropped because they can
    echo hidden test input (e.g. ValueError: invalid literal for int(): '...')."""
    lines = [ln for ln in stderr.strip().splitlines() if ln.strip()]
    if not lines:
        return ""
    last = lines[-1].strip()
    exc = last.split(":", 1)[0].strip()
    if not re.fullmatch(r"[A-Za-z_][\w.]*", exc):
        exc = "Error"
    frames = _LINE_RE.findall(stderr)
    # The deepest line in the team's own file, not inside Python's libraries.
    own = [ln for f, ln in frames if f.replace("\\", "/").split("/")[-1] == "script.py"]
    line_nos = own or [ln for _, ln in frames]
    return f"{exc} on line {line_nos[-1]}" if line_nos else exc


class Executor:
    name = "base"

    async def run_batch(self, reqs: list[ExecRequest]) -> list[ExecResult]:  # pragma: no cover
        raise NotImplementedError

    async def health(self) -> bool:  # pragma: no cover
        raise NotImplementedError

    async def run_series(
        self, reqs: list[ExecRequest], groups: list[int], slow_ms: float, skip_group: int | None = None
    ) -> list[ExecResult | None]:
        """Run in order, stopping at the first result that isn't Accepted and skipping the
        rest of a group after a run slower than slow_ms. None = not run."""
        out: list[ExecResult | None] = []
        stopped = False
        for r, g in zip(reqs, groups):
            if stopped or g == skip_group:
                out.append(None)
                continue
            [res] = await self.run_batch([r])
            out.append(res)
            if res.status_id != ACCEPTED:
                stopped = True
            elif (res.time_ms or 0) > slow_ms:
                skip_group = g
        return out

    async def run_raw(self, reqs: list[ExecRequest]) -> list[ExecResult]:
        """One submission per request, never packed (programs in any language)."""
        return await self.run_batch(reqs)

    async def aclose(self) -> None:
        pass


def _b64(s: str) -> str:
    return base64.b64encode(s.encode()).decode()


def _unb64(s: str | None) -> str:
    return base64.b64decode(s).decode(errors="replace") if s else ""


class Judge0Executor(Executor):
    name = "judge0"
    BATCH_MAX = 20  # Judge0's MAX_SUBMISSION_BATCH_SIZE default

    def __init__(
        self,
        base_url: str,
        language_id: int,
        auth_token: str = "",
        rapidapi_key: str = "",
        rapidapi_host: str = "",
        poll_interval_s: float = 0.3,
        timeout_s: float = 30,
        transport: httpx.AsyncBaseTransport | None = None,
        pack_tests: bool = True,
    ):
        headers = {}
        if auth_token:
            headers["X-Auth-Token"] = auth_token
        if rapidapi_key:
            headers["X-RapidAPI-Key"] = rapidapi_key
            headers["X-RapidAPI-Host"] = rapidapi_host
        self.language_id = language_id
        self.poll_interval_s = poll_interval_s
        self.timeout_s = timeout_s
        self.pack_tests = pack_tests
        self.http = httpx.AsyncClient(base_url=base_url.rstrip("/"), headers=headers, timeout=10, transport=transport)

    async def aclose(self) -> None:
        await self.http.aclose()

    async def health(self) -> bool:
        try:
            r = await self.http.get("/languages")
            return r.status_code == 200
        except httpx.HTTPError:
            return False

    async def languages(self) -> list[dict]:
        r = await self.http.get("/languages")
        r.raise_for_status()
        return r.json()

    async def run_raw(self, reqs: list[ExecRequest]) -> list[ExecResult]:
        return await self._run_unpacked(reqs)

    async def run_batch(self, reqs: list[ExecRequest]) -> list[ExecResult]:
        if not self.pack_tests:
            return await self._run_unpacked(reqs)
        from .pack import plan, unpack

        # Tests of the same program go into one submission (see pack.py); anything the
        # packed run couldn't settle is judged on its own afterwards.
        packs, singles = plan(reqs)
        first = await self._run_unpacked([p.request for p in packs] + [reqs[i] for i in singles])
        results: dict[int, ExecResult | None] = {}
        for p, r in zip(packs, first):
            results.update(unpack(p, r))
        for i, r in zip(singles, first[len(packs) :]):
            results[i] = r
        redo = [i for i in range(len(reqs)) if results[i] is None]
        if redo:
            for i, r in zip(redo, await self._run_unpacked([reqs[i] for i in redo])):
                results[i] = r
        return [results[i] for i in range(len(reqs))]

    async def run_series(
        self, reqs: list[ExecRequest], groups: list[int], slow_ms: float, skip_group: int | None = None
    ) -> list[ExecResult | None]:
        if not self.pack_tests or len(reqs) < 2 or skip_group is not None:
            return await super().run_series(reqs, groups, slow_ms, skip_group)
        from .pack import REDO, pack, rows

        # The whole series in one submission; if it couldn't finish, carry on one run at a
        # time from the first run it didn't settle, with the same rules.
        p = pack(reqs, list(range(len(reqs))), groups, slow_ms)
        [r] = await self._run_unpacked([p.request])
        got = rows(p, r)
        if got is None:
            return await super().run_series(reqs, groups, slow_ms)
        out: list[ExecResult | None] = []
        skip = None
        for k, row in enumerate(got):
            if row == REDO:
                return out + await super().run_series(reqs[k:], groups[k:], slow_ms, skip)
            if isinstance(row, ExecResult):
                if row.status_id == ACCEPTED and (row.time_ms or 0) > slow_ms:
                    skip = groups[k]
                out.append(row)
            else:
                out.append(None)
        return out

    async def _run_unpacked(self, reqs: list[ExecRequest]) -> list[ExecResult]:
        out: list[ExecResult] = []
        for i in range(0, len(reqs), self.BATCH_MAX):
            out.extend(await self._run_chunk(reqs[i : i + self.BATCH_MAX]))
        return out

    @staticmethod
    def _submission(r: ExecRequest, default_language: int) -> dict:
        sub = {
            "language_id": r.language_id or default_language,
            "source_code": _b64(r.source),
            "stdin": _b64(r.stdin),
            "cpu_time_limit": r.cpu_limit_s,
            "wall_time_limit": r.wall_limit_s,
            "memory_limit": r.memory_kb,
            "enable_network": False,
        }
        if r.additional_files:
            sub["additional_files"] = r.additional_files
        if r.compiler_options:
            sub["compiler_options"] = r.compiler_options
        return sub

    async def _run_chunk(self, reqs: list[ExecRequest]) -> list[ExecResult]:
        body = {"submissions": [self._submission(r, self.language_id) for r in reqs]}
        try:
            resp = await self.http.post("/submissions/batch", params={"base64_encoded": "true"}, json=body)
            if resp.status_code >= 400:
                if resp.status_code == 422 and ("additional_files" in resp.text or "compiler_options" in resp.text):
                    raise JudgeNotConfigured(resp.text[:300])
                raise JudgeUnavailable(f"Judge0 returned {resp.status_code}: {resp.text[:200]}")
            created = resp.json()
            tokens = [c.get("token") for c in created]
            if not all(tokens):
                # a batch answers 201 with the errors in place of tokens
                if "additional_files" in str(created) or "compiler_options" in str(created):
                    raise JudgeNotConfigured(str(created)[:300])
                raise JudgeUnavailable(f"Judge0 rejected a submission: {created}")
            deadline = time.monotonic() + self.timeout_s
            fields = "token,stdout,stderr,compile_output,message,status,time,memory,exit_code"
            while True:
                await asyncio.sleep(self.poll_interval_s)
                r = await self.http.get(
                    "/submissions/batch",
                    params={"tokens": ",".join(tokens), "base64_encoded": "true", "fields": fields},
                )
                if r.status_code >= 400:
                    raise JudgeUnavailable(f"Judge0 poll returned {r.status_code}")
                subs = r.json()["submissions"]
                if all(s["status"]["id"] not in (IN_QUEUE, PROCESSING) for s in subs):
                    break
                if time.monotonic() > deadline:
                    raise JudgeUnavailable("Judge0 did not finish within 30 s")
        except httpx.HTTPError as e:
            raise JudgeUnavailable(f"Judge0 unreachable: {e}") from e

        results = []
        for s in subs:
            t = s.get("time")
            results.append(
                ExecResult(
                    status_id=s["status"]["id"],
                    stdout=_unb64(s.get("stdout")),
                    stderr=_unb64(s.get("stderr")) or _unb64(s.get("compile_output")),
                    time_ms=round(float(t) * 1000) if t is not None else None,
                    memory_kb=s.get("memory"),
                    extra={
                        "plain_stderr": _unb64(s.get("stderr")),
                        "compile_output": _unb64(s.get("compile_output")),
                        "message": _unb64(s.get("message")),
                        "exit_code": s.get("exit_code"),
                    },
                )
            )
        return results


def _which_dotnet_sdk() -> str | None:
    """The newest installed .NET SDK as a target framework (e.g. "net8.0"), or None."""
    if not shutil.which("dotnet"):
        return None
    try:
        out = subprocess.run(["dotnet", "--list-sdks"], capture_output=True, text=True, timeout=20).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    majors = [int(m) for m in re.findall(r"^(\d+)\.\d+\.\d+", out, re.M)]
    return f"net{max(majors)}.0" if majors else None


CSPROJ = """<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>{tfm}</TargetFramework>
    <ImplicitUsings>disable</ImplicitUsings>
    <Nullable>disable</Nullable>
    <AssemblyName>app</AssemblyName>
    <TreatWarningsAsErrors>false</TreatWarningsAsErrors>
    <NoWarn>CS8632</NoWarn>
  </PropertyGroup>
</Project>
"""


class LocalExecutor(Executor):
    """Development only: runs code on this computer with NO sandbox. Python always works; the
    compiler page can also run JavaScript (Node.js) and C# (.NET SDK) when they're installed."""

    name = "local"

    def __init__(self, concurrency: int = 4):
        self.sem = asyncio.Semaphore(concurrency)
        self._langs: dict[str, str] | None = None

    async def health(self) -> bool:
        return True

    def local_languages(self) -> dict[str, str]:
        """{language key: label} for what this computer can run."""
        if self._langs is None:
            langs = {"python": f"Python {sys.version.split()[0]} (this computer)"}
            node = shutil.which("node")
            if node:
                try:
                    v = subprocess.run([node, "--version"], capture_output=True, text=True, timeout=10).stdout.strip()
                    langs["javascript"] = f"JavaScript (Node.js {v}, this computer)"
                except (OSError, subprocess.SubprocessError):
                    pass
            tfm = _which_dotnet_sdk()
            if tfm:
                langs["csharp"] = f"C# (.NET {tfm[3:]}, this computer)"
            self._langs = langs
        return self._langs

    async def run_batch(self, reqs: list[ExecRequest]) -> list[ExecResult]:
        return list(await asyncio.gather(*(self._run_one(r) for r in reqs)))

    async def _run_one(self, req: ExecRequest) -> ExecResult:
        async with self.sem:
            return await asyncio.to_thread(self._run_sync, req)

    def _run_sync(self, req: ExecRequest) -> ExecResult:
        lang = req.language or "python"
        if lang not in ("python", "javascript", "csharp") or (req.language and lang not in self.local_languages()):
            return ExecResult(
                status_id=INTERNAL_ERROR,
                stderr=f"This computer's test judge can't run {lang}. The real site (Judge0) can.",
            )
        main = req.main_file or "script.py"
        with tempfile.TemporaryDirectory() as d:
            if req.additional_files:
                with zipfile.ZipFile(io.BytesIO(base64.b64decode(req.additional_files))) as z:
                    z.extractall(d)
            path = os.path.join(d, main)
            with open(path, "w", encoding="utf-8", newline="\n") as f:
                f.write(req.source)
            if lang == "csharp":
                return self._run_csharp(req, d)
            if lang == "javascript":
                return self._run_process([shutil.which("node") or "node", main], req, d, dict(os.environ))
            env = {"PYTHONIOENCODING": "utf-8", "SYSTEMROOT": os.environ.get("SYSTEMROOT", "")}
            # -I also stops imports from the script's folder, which the compiler page's files need
            isolation = ["-E", "-s"] if req.additional_files else ["-I"]
            return self._run_process([sys.executable, *isolation, "-X", "utf8", path], req, d, env, hide=(path, main))

    def _run_csharp(self, req: ExecRequest, d: str) -> ExecResult:
        tfm = _which_dotnet_sdk() or "net8.0"
        with open(os.path.join(d, "app.csproj"), "w", encoding="utf-8") as f:
            f.write(CSPROJ.format(tfm=tfm))
        env = {**os.environ, "DOTNET_CLI_TELEMETRY_OPTOUT": "1", "DOTNET_NOLOGO": "1", "DOTNET_SKIP_FIRST_TIME_EXPERIENCE": "1"}
        try:
            b = subprocess.run(
                ["dotnet", "build", "app.csproj", "-c", "Release", "-o", "out", "-nologo", "-v", "q", "-clp:NoSummary"],
                capture_output=True,
                timeout=120,
                cwd=d,
                env=env,
            )
        except subprocess.TimeoutExpired:
            return ExecResult(status_id=COMPILE_ERROR, stderr="Building took too long", extra={"compile_output": "Building took too long"})
        if b.returncode != 0:
            text = b.stdout.decode(errors="replace") + b.stderr.decode(errors="replace")
            prefix = d.rstrip("\\/") + os.sep
            lines = []
            for line in text.splitlines():
                if ": error " not in line and ": warning " not in line:
                    continue
                line = re.sub(r"\s*\[[^\]]*\.csproj\]\s*$", "", line.replace(prefix, "")).strip()
                # the temp folder can be spelled differently (8.3 short names): keep just the file name
                line = re.sub(r"^.*[\\/](?=[^\\/]+\.cs\(\d)", "", line)
                if line not in lines:
                    lines.append(line)
            out = "\n".join(lines) or text.strip()
            return ExecResult(status_id=COMPILE_ERROR, stderr=out, extra={"compile_output": out})
        return self._run_process(["dotnet", os.path.join("out", "app.dll")], req, d, env)

    @staticmethod
    def _run_process(cmd: list[str], req: ExecRequest, d: str, env: dict, hide: tuple[str, str] | None = None) -> ExecResult:
        start = time.perf_counter()
        try:
            p = subprocess.run(
                cmd,
                input=req.stdin.encode(),
                capture_output=True,
                timeout=min(req.cpu_limit_s, req.wall_limit_s),
                cwd=d,
                env=env,
            )
        except subprocess.TimeoutExpired as e:
            return ExecResult(
                status_id=TLE,
                stdout=(e.stdout or b"").decode(errors="replace"),
                stderr=(e.stderr or b"").decode(errors="replace"),
                time_ms=round(req.cpu_limit_s * 1000),
            )
        elapsed = round((time.perf_counter() - start) * 1000)
        stdout = p.stdout.decode(errors="replace")
        stderr = p.stderr.decode(errors="replace")
        if hide:
            stderr = stderr.replace(*hide)
        stderr = stderr.replace(d.rstrip("\\/") + os.sep, "")
        status = ACCEPTED if p.returncode == 0 else 11  # NZEC
        return ExecResult(
            status_id=status,
            stdout=stdout,
            stderr=stderr,
            time_ms=elapsed,
            extra={"plain_stderr": stderr, "exit_code": p.returncode},
        )


def make_executor(settings) -> Executor:
    if settings.judge_backend == "local":
        return LocalExecutor(concurrency=settings.judge_workers)
    return Judge0Executor(
        settings.judge0_url,
        settings.judge0_python_id,
        auth_token=settings.judge0_auth_token,
        rapidapi_key=settings.judge0_rapidapi_key,
        rapidapi_host=settings.judge0_rapidapi_host,
        pack_tests=settings.judge0_pack_tests,
    )
