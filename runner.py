"""Runs your code against the tests. worker.js loads this file; you never run it yourself."""
import asyncio
import contextlib
import io
import json
import math
import sys
import traceback
import types


def plain(value):
    """Treat tuples as lists and sets as sorted lists, because JSON only has lists."""
    if isinstance(value, (list, tuple)):
        return [plain(v) for v in value]
    if isinstance(value, (set, frozenset)):
        return sorted(plain(v) for v in value)
    if isinstance(value, dict):
        return {k: plain(v) for k, v in value.items()}
    return value


def same(a, b):
    if isinstance(a, bool) or isinstance(b, bool):
        return a is b
    if isinstance(a, float) or isinstance(b, float):
        return (isinstance(a, (int, float)) and isinstance(b, (int, float))
                and math.isclose(a, b, abs_tol=1e-9))
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(same(x, y) for x, y in zip(a, b))
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(same(a[k], b[k]) for k in a)
    return a == b


def explain(exc, code):
    """Short error message with line numbers from your code only."""
    source = code.splitlines()
    frames = [f for f in traceback.extract_tb(exc.__traceback__) if f.filename == "solution.py"]
    where = [f"line {f.lineno}, in {f.name}: {source[f.lineno - 1].strip()}" for f in frames[-5:]]
    return "\n".join(where + ["".join(traceback.format_exception_only(exc)).strip()])


class FakeClock:
    """Stands in for real waiting: time jumps straight to the next thing due."""
    now = 0.0

    def select(self, timeout):
        if timeout is None:
            raise RuntimeError("The async code is stuck: every task is waiting for something that never happens")
        self.now += timeout
        return []


class FakeLoop(asyncio.BaseEventLoop):
    def __init__(self):
        super().__init__()
        self._selector = FakeClock()
        self._clock_resolution = 1e-9

    def time(self):
        return self._selector.now

    def _process_events(self, events):
        pass


def run_async(coro):
    """For tests of async code. Returns (result, seconds on the fake clock)."""
    loop, outer = FakeLoop(), asyncio._get_running_loop()
    asyncio._set_running_loop(None)      # the browser already has a loop running
    try:
        return loop.run_until_complete(coro), round(loop.time(), 3)
    finally:
        asyncio._set_running_loop(outer)


def run_one(test, names, code):
    printed = io.StringIO()
    result = {"ok": False}
    with contextlib.redirect_stdout(printed):
        try:
            exec("\n".join(test.get("setup", [])), names)
            got = plain(eval(test["call"], names))
            result["got"] = repr(got)[:2000]
            result["ok"] = "raises" not in test and same(got, test["expected"])
        except BaseException as exc:
            if type(exc).__name__ == test.get("raises"):
                result.update(ok=True, got=f"raised {type(exc).__name__}")
            else:
                result["error"] = explain(exc, code)
    result["printed"] = printed.getvalue()[:5000]
    return result


def start(job, post):
    """job is JSON text with code and tests. post(text) sends one JSON message to the page."""
    job = json.loads(job)
    code = job["code"]

    def send(message):
        post(json.dumps(message))

    module = types.ModuleType("solution")
    sys.modules["solution"] = module
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            exec(compile(code, "solution.py", "exec"), module.__dict__)
    except BaseException as exc:
        send({"load_error": explain(exc, code)})
        return
    for test in job["tests"]:
        send(run_one(test, {"run_async": run_async, **module.__dict__}, code))
