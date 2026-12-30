"""Runs your code against the tests. worker.js loads this file; you never run it yourself."""
import ast
import asyncio
import contextlib
import io
import json
import math
import pprint
import sys
import time
import traceback
import types

import tracer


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


def error_line(exc):
    """The line in your code where the error came from, or None."""
    if isinstance(exc, SyntaxError) and exc.filename == "solution.py":
        return exc.lineno
    lines = [f.lineno for f in traceback.extract_tb(exc.__traceback__) if f.filename == "solution.py"]
    return lines[-1] if lines else None


def show(value):
    """Text for a value. Long lists and dicts get one item per line."""
    text = repr(value)
    if 80 < len(text) <= 2000:
        text = pprint.pformat(value, width=80, sort_dicts=False)
    return text if len(text) <= 2000 else text[:2000] + "..."


def difference(got, want, where="the result"):
    """Says in plain words where got first differs from want."""
    if got is None and want is not None and where == "the result":
        return "Your code gave None. Is a return missing?"
    if isinstance(got, list) and isinstance(want, list):
        for i, (a, b) in enumerate(zip(got, want)):
            if not same(a, b):
                return difference(a, b, f"item {i}" if where == "the result" else f"{where}, item {i}")
        return f"{where[0].upper() + where[1:]} has {len(got)} items, but should have {len(want)}."
    if isinstance(got, dict) and isinstance(want, dict):
        missing, extra = [k for k in want if k not in got], [k for k in got if k not in want]
        if missing:
            return f"The key {missing[0]!r} is missing in {where}."
        if extra:
            return f"The key {extra[0]!r} should not be in {where}."
        for k in want:
            if not same(got[k], want[k]):
                return difference(got[k], want[k], f"key {k!r}" if where == "the result" else f"{where}, key {k!r}")
    if where == "the result" and type(got) is type(want):
        return ""
    a, b = repr(got), repr(want)
    note = "" if type(got) is type(want) else f" One is {type(got).__name__}, the other is {type(want).__name__}."
    return f"{where[0].upper() + where[1:]} is {a[:80]}, but should be {b[:80]}.{note}"


def read_inputs(call, names):
    """If the test calls one of your functions once, returns [[parameter, value as written], ...]."""
    found = [n for n in ast.walk(ast.parse(call, mode="eval")) if isinstance(n, ast.Call)
             and isinstance(n.func, ast.Name) and isinstance(names.get(n.func.id), types.FunctionType)
             and names[n.func.id].__code__.co_filename == "solution.py"]
    if len(found) != 1:
        return []
    code, node = names[found[0].func.id].__code__, found[0]
    if any(isinstance(a, ast.Starred) for a in node.args) or any(k.arg is None for k in node.keywords):
        return []
    params = code.co_varnames[:code.co_argcount]
    if len(node.args) > len(params):
        return []
    return ([[p, ast.get_source_segment(call, a)] for p, a in zip(params, node.args)]
            + [[k.arg, ast.get_source_segment(call, k.value)] for k in node.keywords])


@contextlib.contextmanager
def lines_run(found):
    """Collects the lines of your code that run. Each line reports only once, so this costs almost nothing."""
    watch = getattr(sys, "monitoring", None)
    if watch is None:
        yield
        return

    def on_line(code, line):
        if code.co_filename == "solution.py":
            found.add(line)
        return watch.DISABLE

    tool = watch.COVERAGE_ID
    watch.use_tool_id(tool, "lines run")
    watch.register_callback(tool, watch.events.LINE, on_line)
    watch.restart_events()
    watch.set_events(tool, watch.events.LINE)
    try:
        yield
    finally:
        watch.set_events(tool, 0)
        watch.free_tool_id(tool)


def run_one(test, names, code, debug=None):
    """debug is None, or (globals of the solution, function that sends a message, small device or not) to record every step."""
    printed, lines = io.StringIO(), set()
    result = {"ok": False}
    if "raises" not in test:
        result["want"] = show(test["expected"])
    setup = "\n".join(test.get("setup", []))
    height = setup.count("\n") + 1 if test.get("setup") else 0

    def run():
        if height:
            exec(compile(setup, "test.py", "exec"), names)
        # Empty lines in front, so the call has its own line number after the setup.
        return eval(compile("\n" * height + test["call"].strip(), "test.py", "eval"), names)

    with contextlib.redirect_stdout(printed):
        started = time.perf_counter()
        try:
            result["inputs"] = read_inputs(test["call"].strip(), names)
        except (SyntaxError, ValueError):
            pass
        try:
            if debug:
                got = plain(tracer.record(code, names, debug[0], printed, debug[1], run, debug[2]))
            else:
                with lines_run(lines):
                    got = plain(run())
            result["got"] = show(got)
            result["ok"] = "raises" not in test and same(got, test["expected"])
            if not result["ok"]:
                result["hint"] = (f"No error was raised, but {test['raises']} was expected." if "raises" in test
                                  else difference(got, test["expected"]))
        except BaseException as exc:
            result["line"] = error_line(exc)
            if type(exc).__name__ == test.get("raises"):
                result.update(ok=True, got=f"raised {type(exc).__name__}")
            else:
                result["error"] = explain(exc, code)
        result["ms"] = round((time.perf_counter() - started) * 1000, 1)
    result["printed"] = printed.getvalue()[:5000]
    result["lines"] = sorted(lines)
    return result


def start(job, post):
    """job is JSON text with code and tests. post(text) sends one JSON message to the page.
    With "debug" in the job, there is one test, and every step is sent too."""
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
        send({"load_error": explain(exc, code), "line": error_line(exc)})
        return
    debug = (module.__dict__, send, job.get("small", False)) if job.get("debug") else None
    for test in job["tests"]:
        send(run_one(test, {"run_async": run_async, **module.__dict__}, code, debug))
