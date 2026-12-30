"""Records one test, step by step, so the page can replay it. Used by runner.py for the Debug button."""
import ast
import collections
import dis
import inspect
import itertools
import json
import sys
import time
import types

MAX_STEPS = 5000        # stop recording after this many steps
MAX_SIZE = 10_000_000   # or this many characters of values
SMALL = (1500, 2_000_000)  # both limits on phones and tablets, which have less memory
MAX_SECONDS = 5         # or after this long
MAX_FRAMES = 10         # variables are kept for the innermost functions only
CHUNK = 250             # steps per message to the page
HIDE = (types.FunctionType, types.BuiltinFunctionType, types.ModuleType, types.MethodType, type)
SAFE_REPR = {"decimal", "datetime", "fractions", "re", "uuid", "pathlib"}


def is_shown(name, value):
    return not name.startswith(("__", ".")) and not isinstance(value, HIDE)


def number(value):
    if isinstance(value, int) and value.bit_length() > 2000:
        return f"<a number with about {int(value.bit_length() * 0.30103)} digits>"
    return repr(value)


class Snapshot:
    """Turns a value into JSON without ever running the user's own methods."""

    def __init__(self):
        self.ids = {}       # id(object) -> small number, so the page can show "the same object"

    def take(self, value):
        self.room = 150     # most items shown for one variable
        self.path = set()
        return self.encode(value)

    def encode(self, v):
        kind = type(v)
        if v is None or kind is bool:
            return repr(v)
        if kind in (int, float, complex):
            return number(v)
        if kind is str:
            return {"t": "str", "n": len(v), "v": v[:60], "r": repr(v[:300]) + ("..." if len(v) > 300 else "")}
        if kind in (bytes, bytearray, range, slice):
            return repr(v[:100] if kind in (bytes, bytearray) else v)
        if isinstance(v, HIDE):
            return f"<{getattr(v, '__name__', 'function')}>"
        if id(v) in self.path or len(self.path) > 40:
            return {"t": "ref", "i": self.ids.get(id(v), 0)}
        self.path.add(id(v))
        try:
            return self.group(v, kind)
        finally:
            self.path.discard(id(v))

    def some(self, items):
        out = []
        for item in items:
            if self.room <= 0:
                break
            self.room -= 1
            out.append(item)
            yield item

    def group(self, v, kind):
        number_of = self.ids.setdefault(id(v), len(self.ids) + 1)
        for base, name in ((list, "list"), (tuple, "tuple"), (collections.deque, "deque"),
                           (set, "set"), (frozenset, "set")):
            if isinstance(v, base):
                return {"t": name, "n": base.__len__(v), "v": [self.encode(x) for x in self.some(base.__iter__(v))]}
        if isinstance(v, dict):
            pairs = v.items() if kind.__module__ in ("builtins", "collections") else dict.items(v)
            return {"t": "dict", "n": dict.__len__(v),
                    "v": [[self.encode(k), self.encode(x)] for k, x in self.some(pairs)]}
        if isinstance(v, BaseException):
            return f"<{kind.__name__}>"
        if kind.__module__ in SAFE_REPR:
            return repr(v)[:200]
        if kind.__module__ != "solution":
            return f"<{kind.__name__}>"
        fields = dict(getattr(v, "__dict__", None) or {})
        for cls in kind.__mro__:
            slots = cls.__dict__.get("__slots__", ())
            for slot in (slots,) if isinstance(slots, str) else slots:
                member = cls.__dict__.get(slot)
                if isinstance(member, types.MemberDescriptorType):
                    try:
                        fields[slot] = member.__get__(v)
                    except AttributeError:
                        pass
        return {"t": "obj", "c": kind.__name__, "i": number_of,
                "v": [[k, self.encode(x)] for k, x in self.some(fields.items()) if not isinstance(x, HIDE)]}


class Block:
    """An if, while or for: where it starts, and which lines are inside."""

    def __init__(self, node):
        self.loop = not isinstance(node, ast.If)
        self.each = isinstance(node, (ast.For, ast.AsyncFor))
        self.line, self.end = node.lineno, node.end_lineno
        self.inside = range(node.body[0].lineno, node.body[-1].end_lineno + 1)
        if self.each:
            self.text = ast.unparse(node.target)
            names = node.target
        else:
            self.text = ast.unparse(node.test)
            names = node.test
            # "while cur" is about a value that counts as True. "while a < b" really is True or False.
            exact = isinstance(names, ast.Compare) or isinstance(names, ast.UnaryOp) and isinstance(names.op, ast.Not)
            self.word = "is" if exact or isinstance(names, ast.Constant) else "counts as"
        self.names = list(dict.fromkeys(n.id for n in ast.walk(names) if isinstance(n, ast.Name)))


def read_code(code):
    """Finds blocks, and hints for the drawings: which variable is an index, a stack, a queue or a heap."""
    tree = ast.parse(code)
    blocks = {n.lineno: Block(n) for n in ast.walk(tree)
              if isinstance(n, (ast.If, ast.While, ast.For, ast.AsyncFor)) and n.body[0].lineno > n.lineno}
    hints = {}
    for fn in ast.walk(tree):
        if not isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        first = min([fn.lineno] + [d.lineno for d in fn.decorator_list])
        index, cells, calls = {}, {}, collections.defaultdict(set)
        for n in ast.walk(fn):
            if isinstance(n, ast.Subscript) and isinstance(n.slice, ast.Name):
                index.setdefault(ast.unparse(n.value), set()).add(n.slice.id)
                if isinstance(n.value, ast.Subscript) and isinstance(n.value.slice, ast.Name):
                    cells.setdefault(ast.unparse(n.value.value), set()).add((n.value.slice.id, n.slice.id))
            if (isinstance(n, (ast.For, ast.AsyncFor)) and isinstance(n.target, ast.Tuple)
                    and isinstance(n.target.elts[0], ast.Name) and isinstance(n.iter, ast.Call)
                    and ast.unparse(n.iter.func) == "enumerate" and len(n.iter.args) == 1):
                index.setdefault(ast.unparse(n.iter.args[0]), set()).add(n.target.elts[0].id)
            if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute):
                owner = ast.unparse(n.func.value)
                if owner == "heapq" and n.args:
                    calls[ast.unparse(n.args[0])].add("heap")
                else:
                    calls[owner].add(n.func.attr + ("0" if n.args and ast.unparse(n.args[0]) == "0" else ""))
            elif isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.args and (
                    n.func.id.startswith("heap")):
                calls[ast.unparse(n.args[0])].add("heap")
        roles = {}
        for name, used in calls.items():
            if "heap" in used:
                roles[name] = "heap"
            elif used & {"popleft", "pop0"}:
                roles[name] = "queue"
            elif {"append", "pop"} <= used:
                roles[name] = "stack"
        hints[first] = {"index": {k: sorted(v) for k, v in index.items()},
                        "cells": {k: sorted(v) for k, v in cells.items()}, "roles": roles}
    return blocks, hints


class Recorder:
    def __init__(self, code, names, printed, send, small):
        self.max_steps, self.max_size = SMALL if small else (MAX_STEPS, MAX_SIZE)
        self.size = 0
        self.source = code.splitlines()
        self.blocks, self.hints = read_code(code)
        self.names, self.printed, self.send = names, printed, send
        self.before = dict(names)                      # what existed before the test ran
        self.globals = names                           # replaced by the solution's own globals below
        self.snapshot, self.values, self.known = Snapshot(), [], {}
        self.steps, self.count, self.sent_text = [], 0, 0
        self.frames, self.next_uid = {}, 1             # id(frame) -> what we know about it
        self.first_hints, self.full, self.started = True, False, time.monotonic()

    # ---- building one step ----
    def keep(self, value):
        """Each different value is sent once. Steps point to it by number."""
        encoded = self.snapshot.take(value)
        key = json.dumps(encoded)
        if key not in self.known:
            self.known[key] = len(self.known)
            self.values.append(encoded)
            self.size += len(key)
        return self.known[key]

    def variables(self, frame, is_test):
        if is_test:
            return {k: self.keep(v) for k, v in list(frame.f_globals.items())
                    if is_shown(k, v) and self.before.get(k, self) is not v}
        return {k: self.keep(v) for k, v in frame.f_locals.items() if is_shown(k, v)}

    def step(self, frame, kind, **extra):
        stack, f = [], frame
        while f:
            name = f.f_code.co_filename
            if (name == "solution.py" and f.f_code.co_name != "<genexpr>") or (
                    name == "test.py" and f.f_code.co_name == "<module>"):
                stack.append(f)
            f = f.f_back
        frames = []
        for f in stack[:MAX_FRAMES]:
            is_test = f.f_code.co_filename == "test.py"
            info = self.info(f)
            frames.append({"name": "test" if is_test else f.f_code.co_name, "id": info["id"], "line": f.f_lineno,
                           "first": f.f_code.co_firstlineno, "vars": self.variables(f, is_test)})
        shared = {k: self.keep(v) for k, v in self.shared.items() if is_shown(k, v)}
        info = self.info(frame)
        self.steps.append({
            "kind": kind, "frames": frames, "depth": len(stack), "ran": info["line"], "said": info.pop("said", ""),
            "loops": [[line, n] for line, n in info["rounds"].items()
                      if n and line <= frame.f_lineno <= self.blocks[line].end] if frames and frames[0]["name"] != "test" else [],
            "shared": shared, "out": len(self.printed.getvalue()), **extra})
        self.count += 1
        if self.count >= self.max_steps or self.size > self.max_size or time.monotonic() - self.started > MAX_SECONDS:
            sys.settrace(None)
            self.full = True
        if self.full or len(self.steps) >= CHUNK:
            self.flush()

    def flush(self):
        text = self.printed.getvalue()[:20000]
        message = {"steps": self.steps, "values": self.values, "text": text[self.sent_text:], "full": self.full}
        if self.first_hints:
            message["hints"], self.first_hints = self.hints, False
        self.sent_text = len(text)
        self.steps, self.values = [], []
        self.send({"trace": message})

    def info(self, frame):
        info = self.frames.get(id(frame))
        if info is None:
            info = {"id": self.next_uid, "line": None, "block": None, "rounds": {}, "failed": False}
            self.frames[id(frame)] = info
            self.next_uid += 1
        return info

    # ---- if, while and for ----
    def leave_block(self, frame, info, line):
        """Called when the next line is known: was the condition true? Is there another round?"""
        block = info["block"]
        if block is None:
            return
        if line is not None and block.line < line < block.inside[0]:
            return                                       # still inside a condition with several lines
        info["block"] = None
        went_in = line is not None and line in block.inside
        rounds = info["rounds"]
        if block.loop:
            done = rounds.get(block.line, 0)
            if went_in:
                rounds[block.line] = done + 1
        if block.each and went_in:
            now = ", ".join(f"{n} = {self.short(frame.f_locals[n])}" for n in block.names if n in frame.f_locals)
            info["said"] = f"Round {done + 1} of the loop" + (f": {now}" if now else "")
        elif block.each:
            info["said"] = f"Nothing left to go through. The loop ends after {self.times(done)}."
        else:
            values = f"  ({info['seen']})" if info["seen"] else ""
            info["said"] = f"{block.text}  {block.word} {went_in}{values}. "
            if block.loop:
                info["said"] += f"Round {done + 1} of the loop." if went_in else f"The loop ends after {self.times(done)}."
            else:
                info["said"] += "Go into this block." if went_in else "Skip this block."
        if block.loop and not went_in:
            rounds[block.line] = 0

    @staticmethod
    def times(n):
        return "1 round" if n == 1 else f"{n} rounds"

    @staticmethod
    def short(value):
        if type(value) in (int, float, bool, str, type(None)):
            text = repr(value[:40]) if type(value) is str else number(value)
        elif type(value) in (list, tuple, dict, set, collections.deque):
            size = len(value)
            simple = size <= 6 and all(type(x) in (int, float, bool, str, type(None)) for x in value)
            text = repr(value) if simple and type(value) in (list, tuple) else f"{type(value).__name__} with {size} items"
        else:
            text = f"<{type(value).__name__}>"
        return text if len(text) <= 60 else text[:57] + "..."

    def enter_block(self, frame, info, line):
        block = self.blocks.get(line)
        if block is None or info["block"] is block:
            return
        before = info["line"]
        if block.loop and (before is None or not block.line <= before <= block.end):
            info["rounds"][line] = 0                     # a fresh start of this loop
        info["block"] = block
        info["seen"] = "" if block.each else ", ".join(
            f"{n} = {self.short(frame.f_locals[n])}" for n in block.names
            if n in frame.f_locals and is_shown(n, frame.f_locals[n]) and n != "self")

    # ---- called by Python for every event ----
    def trace(self, frame, event, arg):
        code = frame.f_code
        if self.full:
            return None
        if code.co_filename == "test.py":
            if code.co_name != "<module>":
                return None
            info = self.info(frame)
            if event == "line" and info["line"] != frame.f_lineno:
                self.step(frame, "line")
                info["line"] = frame.f_lineno
            return self.trace
        if code.co_filename != "solution.py" or code.co_name in ("<genexpr>", "<module>") or (
                code.co_flags & inspect.CO_NEWLOCALS == 0):
            return None
        known = id(frame) in self.frames
        info = self.info(frame)
        if event == "call":
            self.step(frame, "resume" if known else "call")
        elif event == "line":
            line = frame.f_lineno
            info["failed"] = False
            if line == info["line"]:                     # the same line again, inside a comprehension
                return self.trace
            self.leave_block(frame, info, line)
            self.step(frame, "line")
            self.enter_block(frame, info, line)
            info["line"] = line
        elif event == "exception":
            kind, error = arg[0], arg[1]
            quiet = issubclass(kind, (StopIteration, StopAsyncIteration, GeneratorExit))
            info["failed"], info["block"] = True, None
            if not quiet or self.source[frame.f_lineno - 1].strip().startswith("raise"):
                trace = arg[2]
                self.step(frame, "error", text=f"{kind.__name__}: {self.message(error)}",
                          passed=bool(trace and trace.tb_next and self.from_solution(trace.tb_next)))
        elif event == "return":
            self.leave(frame, info, arg)
        return self.trace

    @staticmethod
    def from_solution(trace):
        while trace:
            if trace.tb_frame.f_code.co_filename == "solution.py":
                return True
            trace = trace.tb_next
        return False

    @staticmethod
    def message(error):
        try:
            return str(error)[:500]
        except Exception:
            return ""

    def leave(self, frame, info, value):
        code = frame.f_code
        op = dis.opname[code.co_code[frame.f_lasti]]
        if op.startswith("RETURN_"):
            self.leave_block(frame, info, None)
            self.step(frame, "return", value=self.keep(value), given=self.short(value))
        elif not info["failed"]:                         # a generator or an async function stops for now
            if code.co_flags & inspect.CO_COROUTINE:
                self.step(frame, "wait")
            else:
                self.step(frame, "yield", value=self.keep(value), given=self.short(value))
            return
        self.frames.pop(id(frame), None)


def record(code, names, shared, printed, send, run, small=False):
    """Runs run() and sends every step. shared is the dict with the solution's own global variables."""
    recorder = Recorder(code, names, printed, send, small)
    recorder.shared = shared
    outer = sys.gettrace()
    sys.settrace(recorder.trace)
    try:
        return run()
    finally:
        sys.settrace(outer)
        recorder.flush()
