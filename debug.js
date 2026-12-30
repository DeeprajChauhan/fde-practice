// The Debug button. Python runs the test once and tracer.py records every step.
// This file replays the recording, so you can also go back. Loaded by index.html, before its own script.

function el(tag, cls, ...inside) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  node.append(...inside);
  return node;
}

// ---- Drawing values ----
// A value is either text, or {t: type, n: size, v: items}. See Snapshot in tracer.py.
const isObject = v => v && v.t === "obj";
const field = (v, name) => (v.v.find(([k]) => k === name) || [])[1];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function short(v, depth = 0) {  // one line of text for a value
  if (typeof v === "string") return v;
  if (v.t === "str") return v.r;
  if (v.t === "ref") return "(same object as above)";
  if (depth > 2) return "...";
  const more = v.n > v.v.length ? [`... ${v.n} in total`] : [];
  if (v.t === "dict") return `{${[...v.v.map(([k, x]) => `${short(k, depth + 1)}: ${short(x, depth + 1)}`), ...more].join(", ")}}`;
  if (v.t === "obj") return `${v.c}(${v.v.map(([k, x]) => `${k}=${short(x, depth + 1)}`).join(", ")})`;
  const items = [...v.v.map(x => short(x, depth + 1)), ...more].join(", ");
  if (v.t === "tuple") return `(${items}${v.n === 1 ? "," : ""})`;
  if (v.t === "set") return v.n ? `{${items}}` : "set()";
  return v.t === "deque" ? `deque([${items}])` : `[${items}]`;
}
const clip = (s, n) => s.length > n ? s.slice(0, n - 1) + "…" : s;

// Trees are also written as tuples: (value, left, right), with None for no child.
const isTuple = v => Boolean(v) && v.t === "tuple" && v.n === 3 && v.v.length === 3 && v.v[0].t !== "tuple"
  && [v.v[1], v.v[2]].every(c => c === "None" || isTuple(c));

function kids(v) {  // the children of a tree node, as [label, node]
  if (v.t === "tuple") return [["L", v.v[1]], ["R", v.v[2]]].filter(([, c]) => c !== "None");
  const out = [];
  for (const side of ["left", "right"]) if (isObject(field(v, side))) out.push([side[0].toUpperCase(), field(v, side)]);
  const children = field(v, "children");
  if (children && children.t === "dict") for (const [k, x] of children.v) if (isObject(x)) out.push([short(k), x]);
  if (children && children.t === "list") for (const x of children.v) if (isObject(x)) out.push(["", x]);
  return out;
}
const isTree = v => isTuple(v) || isObject(v) && (field(v, "left") !== undefined && field(v, "right") !== undefined
  || ["dict", "list"].includes((field(v, "children") || {}).t));
const isChain = v => isObject(v) && field(v, "next") !== undefined;

function nodeText(v) {  // what to write inside a tree or linked list node
  if (v.t === "tuple") return short(v.v[0]);
  const names = ["val", "value", "data", "key", "name", "char", "item"];
  const plain = v.v.filter(([k, x]) => !["next", "prev", "left", "right", "children", "parent"].includes(k)
    && (typeof x === "string" || x.t === "str"));
  if (field(v, "key") !== undefined && field(v, "value") !== undefined)
    return `${short(field(v, "key"))}: ${short(field(v, "value"))}`;
  const best = plain.find(([k]) => names.includes(k)) || plain[0];
  return best ? short(best[1]) : v.c;
}

// place: {vars, hints}. vars are the variables of the function, for the index and node labels.
function pointersTo(v, place) {
  return Object.entries(place.vars).filter(([, x]) => isObject(x) && x.i === v.i).map(([k]) => k);
}

function drawChain(v, place) {
  const box = el("div", "cells chain");
  while (isObject(v)) {
    const names = pointersTo(v, place);
    box.append(el("div", "cell" + (names.length ? " here" : ""), el("b", "", clip(nodeText(v), 24)), el("i", "", names.join(", ") || " ")),
      el("span", "arrow", "→"));
    v = field(v, "next") ?? "None";
  }
  box.append(el("span", "muted", typeof v === "string" ? v : v.i ? "back to an earlier node" : "…"));
  return box;
}

function drawTree(root, place) {
  const SVG = "http://www.w3.org/2000/svg", W = 58, H = 58;
  const nodes = [], lines = [];
  let column = 0, deepest = 0;
  const visit = (v, level) => {
    deepest = Math.max(deepest, level);
    const children = kids(v), at = {v, level};
    const placed = [];
    const left = children.length === 1 && children[0][0] === "R" ? 0 : Math.ceil(children.length / 2);
    children.slice(0, left).forEach(([label, c]) => placed.push([label, visit(c, level + 1)]));
    at.x = column++;
    children.slice(left).forEach(([label, c]) => placed.push([label, visit(c, level + 1)]));
    nodes.push(at);
    for (const [label, c] of placed) lines.push([at, c, label]);
    return at;
  };
  visit(root, 0);
  const svg = document.createElementNS(SVG, "svg");
  const make = (tag, attrs, content = "") => {
    const n = document.createElementNS(SVG, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    n.textContent = content;
    svg.append(n);
  };
  svg.setAttribute("width", column * W + 10);
  svg.setAttribute("height", (deepest + 1) * H + 8);
  const X = n => n.x * W + W / 2 + 5, Y = n => n.level * H + 20;
  for (const [a, b, label] of lines) {
    make("line", {x1: X(a), y1: Y(a), x2: X(b), y2: Y(b), class: "edge"});
    make("text", {x: (X(a) + X(b)) / 2 + 6, y: (Y(a) + Y(b)) / 2, class: "small"}, label);
  }
  for (const n of nodes) {
    const names = pointersTo(n.v, place);
    make("rect", {x: X(n) - 22, y: Y(n) - 13, width: 44, height: 26, rx: 13, class: names.length ? "node here" : "node"});
    make("text", {x: X(n), y: Y(n) + 4, "text-anchor": "middle"}, clip(nodeText(n.v), 6));
    make("text", {x: X(n), y: Y(n) + 25, "text-anchor": "middle", class: "small name"}, clip(names.join(", "), 12));
  }
  return svg;
}

function drawGrid(v, old, path, place) {
  const table = el("table", "grid");
  const spots = (place.hints.cells[path] || []).map(([r, c]) => [place.vars[r], place.vars[c]].join());
  const width = Math.max(0, ...v.v.map(row => row.v.length));
  table.append(el("tr", "", el("th"), ...Array.from({length: width}, (_, c) => el("th", "", String(c)))));
  v.v.forEach((row, r) => {
    const tr = el("tr", "", el("th", "", String(r)));
    row.v.forEach((x, c) => {
      const before = old && old.v && old.v[r] && old.v[r].v && old.v[r].v[c];
      tr.append(el("td", (old && !same(before, x) ? "changed" : "") + (spots.includes(`${r},${c}`) ? " here" : ""), clip(short(x), 14)));
    });
    table.append(tr);
  });
  return table;
}

const ROLES = {stack: ["stack", "top is on the right"], queue: ["queue", "front is on the left"], heap: ["heap", "smallest is on the left"]};

function drawCells(v, old, path, place) {
  const items = v.t === "str" ? [...v.v] : v.v, role = place.hints.roles[path];
  const names = {};
  for (const name of v.t === "set" ? [] : place.hints.index[path] || []) {
    const at = Number(place.vars[name]);
    if (!Number.isInteger(at)) continue;
    const real = at < 0 ? at + v.n : at;
    if (real >= 0 && real <= v.n) (names[real] ||= []).push(name);
  }
  const before = old && old.t === v.t ? (v.t === "str" ? [...old.v] : old.v) : null;
  const isNew = x => v.t === "set" ? !before.some(b => same(b, x)) : false;
  const box = el("div", "cells");
  items.forEach((x, i) => {
    const changed = before && (v.t === "set" ? isNew(x) : !same(before[i], x));
    box.append(el("div", "cell" + (changed ? " changed" : "") + (names[i] ? " here" : ""),
      ...(v.t === "set" ? [] : [el("small", "", String(i))]), el("b", "", v.t === "str" ? x : clip(short(x), 40)),
      ...(v.t === "set" ? [] : [el("i", "", (names[i] || []).join(", ") || " ")])));
  });
  if (!v.n) box.append(el("span", "muted", "empty"));
  if (v.n > items.length) box.append(el("span", "muted", `… ${v.n} in total`));
  if (names[v.n] && v.n) box.append(el("span", "muted", `${names[v.n].join(", ")} is past the end`));
  if (role && v.t !== "str") box.append(el("span", "muted", ROLES[role][1]));
  return box;
}

function draw(v, old, path, place, depth = 0) {
  if (typeof v === "string" || v.t === "ref") return el("code", "", clip(short(v), 400));
  if (v.t === "str") return place.hints.index[path] && v.n ? drawCells(v, old, path, place) : el("code", "", v.r);
  if (isChain(v)) return drawChain(v, place);
  if (isTree(v)) return drawTree(v, place);
  if (v.t === "dict" || v.t === "obj") {
    if (!v.v.length) return el("span", "muted", v.t === "dict" ? "empty" : "no fields");
    if (depth > 2) return el("code", "", clip(short(v), 200));
    const table = el("table", "pairs"), before = old && old.t === v.t ? old.v : null;
    for (const [k, x] of v.v) {
      const was = before && before.find(([b]) => same(b, k));
      const value = v.t === "obj" ? draw(x, was && was[1], `${path}.${k}`, place, depth + 1)
        : isObject(x) || x.t === "dict" ? draw(x, was && was[1], "", place, depth + 1) : el("code", "", clip(short(x), 200));
      table.append(el("tr", before && !(was && same(was[1], x)) ? "changed" : "", el("th", "", v.t === "obj" ? k : clip(short(k), 60)), el("td", "", value)));
    }
    if (v.n > v.v.length) table.append(el("tr", "", el("th", "", "…"), el("td", "", `${v.n} in total`)));
    return table;
  }
  const letters = place.hints.cells[path] && v.v.length === v.n && v.v.every(x => x.t === "str" && x.v.length === x.n);
  if (letters) {  // a map made of text: draw one cell per letter
    const split = g => g && g.v && {...g, v: g.v.map(x => ({t: "list", v: x.t === "str" ? [...x.v] : []}))};
    return drawGrid(split(v), split(old), path, place);
  }
  const rows = v.v.length > 0 && ["list", "tuple"].includes(v.t) && v.v.length === v.n && v.v.every(x => x.t === "list" && x.v.length === x.n);
  if (rows && v.v.some(x => x.n)) return drawGrid(v, old, path, place);
  return drawCells(v, old, path, place);
}

function typeName(v, role) {
  if (typeof v === "string") return "";
  if (isChain(v)) return "linked list";
  if (isTree(v)) return "tree";
  if (v.t === "obj") return v.c;
  if (v.t === "ref") return "";
  return `${role && v.t !== "str" ? ROLES[role][0] : v.t === "str" ? "text" : v.t}, ${v.n}`;
}

// ---- The debugger ----
// page: what index.html gives us: {editor, box, runTests, onOpen, onClose, drawResult}
function makeDebugger(page) {
  const {editor, box} = page;
  const NO_HINTS = {index: {}, cells: {}, roles: {}};
  const KEYS = {ArrowLeft: "back", ArrowRight: "forward", i: "into", n: "over", o: "out", c: "play", r: "restart", Escape: "close"};
  let on = false, session = 0, recording = false;
  let steps, values, hints, printed, full, result, testLines, test, number;
  let pos, chosen, playing = null, marks = [];

  // The parts of the panel that stay in place. The rest is drawn again at each step.
  const buttons = {};
  const button = (name, label, title, action) =>
    buttons[name] = Object.assign(el("button", "", label), {title, onclick: () => { if (name !== "play") pause(); action(); }});
  const slider = Object.assign(el("input"), {type: "range", min: 0, ariaLabel: "Step"});
  const counter = el("span", "muted"), picker = Object.assign(el("select"), {ariaLabel: "Test to debug"});
  const speed = Object.assign(el("select"), {ariaLabel: "Speed of Continue", title: "Speed of Continue"});
  for (const [label, ms] of [["Slow", 1200], ["Normal", 500], ["Fast", 120], ["No animation", 0]]) speed.append(new Option(label, ms));
  speed.value = 500;
  const story = el("div", "story"), variables = el("div"), side = el("div", "side"), notice = el("div", "notice");
  story.setAttribute("aria-live", "polite");
  box.append(
    el("div", "row tools", picker,
      button("back", "◀ Back", "Go one step back (left arrow key)", () => go(pos - 1)),
      button("forward", "Step ▶", "Step forward: run one line (right arrow key)", () => go(pos + 1)),
      button("into", "Step into", "Go inside the function that this line calls (I). Only on when there is one.", into),
      button("over", "Step over", "Run this line, with every function it calls, in one step (N)", over),
      button("out", "Step out", "Run to the end of this function (O)", out),
      button("play", "Continue", "Play the steps until a breakpoint, an error or the end (C)", play),
      button("pause", "Pause", "Stop playing (C)", () => {}),
      button("restart", "Restart", "Go back to the first step (R)", () => go(0)),
      speed, el("span", "space"), button("close", "Close", "Close the debugger and edit your code (Esc)", close)),
    el("div", "row", slider, counter), notice,
    el("div", "columns", el("div", "", story, variables), Object.assign(el("div", "bar"), {ariaLabel: "Width of the list of calls"}), side));
  slider.oninput = () => { const p = Number(slider.value); pause(); go(p); };
  picker.onchange = () => page.onOpen(Number(picker.value));

  const last = () => result ? steps.length : steps.length - 1;  // the end of the test is one more step
  const at = p => steps[p];
  const stopsHere = p => at(p) && at(p).kind === "line" && at(p).frames[0].name !== "test" && page.hasBreakpoint(at(p).frames[0].line);

  function go(p) {
    pos = Math.max(0, Math.min(p, last()));
    chosen = 0;
    show();
  }
  function runUntil(done) {  // goes forward to the first step where done is true, or to a breakpoint
    let p = pos + 1;
    while (p < steps.length && !done(at(p)) && !stopsHere(p)) p++;
    go(p);
  }
  const canGoInto = () => at(pos + 1) && at(pos) && ["call", "resume"].includes(at(pos + 1).kind);
  const leaving = s => ["return", "yield", "wait"].includes(s.kind);
  function into() { if (canGoInto()) go(at(pos + 2) && at(pos + 2).kind === "line" ? pos + 2 : pos + 1); }
  function over() {
    const s = at(pos);
    if (s) runUntil(x => x.depth <= s.depth - (leaving(s) ? 1 : 0));
  }
  function out() {
    const s = at(pos);
    if (s) runUntil(x => x.depth < s.depth);
  }
  function pause() {
    clearTimeout(playing);
    playing = null;
    if (steps && steps.length) controls();
  }
  function play() {
    if (playing !== null) return pause();
    if (pos >= last()) return;
    const stop = p => p >= last() || stopsHere(p) || (at(p).kind === "error" && !at(p).passed);
    if (speed.value === "0") {
      let p = pos + 1;
      while (!stop(p)) p++;
      return go(p);
    }
    const tick = () => {
      go(pos + 1);
      if (stop(pos)) return pause();
      playing = setTimeout(tick, Number(speed.value));
      controls();
    };
    tick();
  }

  // ---- What happened, in words ----
  const code = (cls, line) => el("code", cls, line);
  const lineText = (frame) => frame.name === "test" ? (testLines[Math.max(frame.line - 1, 0)] || "") : (editor.getLine(frame.line - 1) || "").trim();
  const where = frame => frame.name === "test" ? "the test" : `line ${frame.line}`;

  function changes(s) {  // [name, old value or undefined, new value] for the innermost function
    const before = s.prev >= 0 && s.frames.length ? at(s.prev).frames[0].vars : null;
    if (!before) return [];
    return Object.entries(s.frames[0].vars).filter(([k, v]) => before[k] !== v).map(([k, v]) => [k, values[before[k]], values[v]]);
  }
  function changeText(s) {
    return changes(s).map(([k, a, b]) => a === undefined ? `${k} = ${clip(short(b), 60)}`
      : typeof a === "string" && typeof b === "string" ? `${k}: ${a} → ${b}` : `${k} is now ${clip(short(b), 60)}`).join(",  ");
  }
  function handled(p) {  // is the error caught in the same function?
    const next = at(p + 1);
    return next && next.frames[0].id === at(p).frames[0].id && next.kind === "line";
  }

  function tell(s) {
    const f = s.frames[0], name = f.name;
    if (s.kind === "call") {
      const given = Object.entries(f.vars).map(([k, v]) => `${k} = ${clip(short(values[v]), 80)}`).join(",  ");
      return [`${name} is called.`, given ? `It gets  ${given}` : "It gets no values."];
    }
    if (s.kind === "resume") return [`${name} goes on from where it paused.`, ""];
    if (s.kind === "return") return [`${name} returns ${clip(short(values[s.value]), 200)}`, s.said || `It ends on line ${f.line} and goes back to ${s.frames[1] ? where(s.frames[1]) : "the test"}.`];
    if (s.kind === "yield") return [`${name} yields ${clip(short(values[s.value]), 200)}`, "It pauses here until the next value is needed."];
    if (s.kind === "wait") return [`${name} waits.`, "Other async code can run now."];
    if (s.kind === "error") {
      const expected = test.raises && s.text.startsWith(test.raises + ":");
      const then = handled(pos) ? "Your code goes on in this function, for example in an except or finally block."
        : pos + 1 >= steps.length || at(pos + 1).kind !== "error" ? (expected ? "This is the error that the test expects." : "No except block in your code catches it.")
        : `Nothing in ${name} catches it, so it goes up to the code that called ${name}.`;
      return [s.text, (s.passed ? `The error came up from a function that line ${f.line} called. ` : `This happened on ${where(f)}. The variables below show the values at that moment. `) + then];
    }
    if (name === "test" && s.prev < 0) return ["The test starts.", "Press Step to go on, or Continue to play the steps."];
    const changed = changeText(s);
    if (name === "test") return [changed ? "The test set a value." : "Back in the test.", changed];
    const ran = s.ran ? `Line ${s.ran} ran.` : `Now inside ${name}.`;
    return [s.said || (changed ? `${ran}  ${changed}` : s.ran ? `${ran} No variable changed.` : ran), s.said && changed ? changed : ""];
  }

  // ---- Drawing one step ----
  function clearMarks() {
    for (const undo of marks) undo();
    marks = [];
  }
  function markLine(line, cls) {
    const handle = editor.addLineClass(line - 1, "background", cls);
    marks.push(() => editor.removeLineClass(handle, "background", cls));
  }
  function noteAfter(line, message, cls) {
    const note = el("span", "note " + cls, clip(message, 90));
    const mark = editor.setBookmark({line: line - 1, ch: editor.getLine(line - 1).length}, {widget: note, insertLeft: true});
    marks.push(() => mark.clear());
  }

  function paintCode(s) {
    clearMarks();
    const f = s.frames[chosen] || s.frames[0];
    if (f.name === "test") return;
    const kind = chosen ? "caller" : s.kind === "error" ? "bad" : leaving(s) ? "leaves" : "next";
    if (chosen === 0 && s.kind === "line" && s.ran && s.ran !== f.line) markLine(s.ran, "line-ran");
    markLine(f.line, "line-" + kind);
    if (chosen === 0) {
      if (s.kind === "error") noteAfter(f.line, s.text, "bad");
      else if (s.kind === "return") noteAfter(f.line, "returns " + short(values[s.value]), "");
      else if (s.kind === "yield") noteAfter(f.line, "yields " + short(values[s.value]), "");
      else if (s.kind === "line" && s.ran) {
        const message = s.said.split("  (")[0] || changeText(s);
        if (message) noteAfter(s.ran, message, "");
      }
    }
    editor.scrollIntoView({line: f.line - 1, ch: 0}, 60);
  }

  function rounds(s) {  // the values at the start of each round of the innermost loop
    if (!s.loops.length || chosen) return null;
    const [line, n] = s.loops[s.loops.length - 1], id = s.frames[0].id, found = [];
    for (let p = pos; p >= 0 && found.length < 8; p--) {
      const x = at(p);
      if (x.frames[0].id !== id || x.kind !== "line" || x.ran !== line) continue;
      const loop = x.loops.find(l => l[0] === line);
      if (!loop || /loop ends/.test(x.said)) continue;
      found.unshift([loop[1], x.frames[0].vars]);
      if (loop[1] === 1) break;
    }
    if (!found.length) return null;
    const plain = v => typeof v === "string" || v.t === "str";
    const names = Object.keys(found[found.length - 1][1]).filter(k => plain(values[found[found.length - 1][1][k]]));
    const useful = names.filter(k => found.length < 2 || found.some(([, v]) => v[k] !== found[0][1][k])).slice(0, 5);
    const table = el("table", "rounds", el("tr", "", el("th", "", "round"), ...useful.map(k => el("th", "", k))));
    for (const [round, vars] of found)
      table.append(el("tr", round === n ? "here" : "", el("td", "", String(round)), ...useful.map(k => el("td", "", vars[k] === undefined ? "" : clip(short(values[vars[k]]), 14)))));
    return el("div", "", el("h4", "", `Loop on line ${line}: round ${n}`), table, el("div", "muted", "Values at the start of each round"));
  }

  function drawVariables(s) {
    const f = s.frames[chosen], vars = {};
    for (const k in f.vars) vars[k] = values[f.vars[k]];
    const place = {vars, hints: hints[f.first] || NO_HINTS};
    const changed = new Map(chosen ? [] : changes(s).map(([k, a]) => [k, a]));
    variables.replaceChildren(el("h4", "", f.name === "test" ? "Variables in the test" : `Variables in ${f.name}`));
    const one = (name, value, old, isChanged, where) => {
      const type = typeName(value, where.hints.roles[name]);
      const head = el("div", "", el("b", "name", name), el("span", "muted", type ? `  ${type}` : ""));
      if (isChanged) head.append(el("span", "tag", old === undefined ? "new" : typeof old === "string" ? `was ${clip(old, 40)}` : "changed"));
      const drawing = draw(value, old, name, where), simple = drawing.tagName === "CODE" && drawing.textContent.length < 60;
      if (simple) head.querySelector(".name").after(" = ", drawing);
      variables.append(el("div", "variable" + (isChanged ? " changed" : ""), head, ...(simple ? [] : [drawing])));
    };
    // Changed variables keep their place, so the eye can stay on one spot.
    for (const k in vars) one(k, vars[k], changed.get(k), changed.has(k), place);
    if (!Object.keys(vars).length) variables.append(el("div", "muted", "None yet"));
    if (Object.keys(s.shared).length) {
      variables.append(el("h4", "", "Outside your functions"));
      for (const k in s.shared) one(k, values[s.shared[k]], undefined, false, {vars, hints: place.hints});
    }
  }

  function drawSide(s) {
    side.replaceChildren();
    const loop = s.kind === "end" ? null : rounds(s);
    if (loop) side.append(loop);
    if (s.frames.length) {
      side.append(el("h4", "", "Function calls"));
      s.frames.forEach((f, i) => {
        const b = el("button", "frame" + (i === chosen ? " here" : ""), f.name === "test" ? "test" : `${f.name}, line ${f.line}`);
        b.title = "Show the variables of this function";
        b.onclick = () => { pause(); chosen = i; show(); };
        side.append(b);
      });
      if (s.depth > s.frames.length) side.append(el("div", "muted", `… ${s.depth - s.frames.length} more`));
    }
    const all = [...printed].slice(0, s.out).join(""), before = pos > 0 && at(pos - 1) ? at(pos - 1).out : 0;
    side.append(el("h4", "", "Printed so far"));
    if (!all) return side.append(el("div", "muted", "Nothing"));
    const pre = el("pre", "", [...all].slice(0, before).join(""), el("mark", "", [...all].slice(before).join("")));
    side.append(pre);
    pre.scrollTop = pre.scrollHeight;
  }

  function controls() {
    const end = pos >= last(), running = playing !== null;
    slider.max = Math.max(last(), 0);
    slider.value = pos;
    counter.textContent = `Step ${pos + 1} of ${last() + 1}`;
    buttons.back.disabled = buttons.restart.disabled = pos <= 0;
    buttons.forward.disabled = buttons.over.disabled = end;
    buttons.into.disabled = !canGoInto();
    buttons.out.disabled = end || !at(pos) || at(pos).depth < 2;
    buttons.play.disabled = end || running;
    buttons.pause.disabled = !running;
  }

  function show() {
    controls();
    if (pos >= steps.length) {  // after the last step: the result of the test
      clearMarks();
      if (result.line) { markLine(result.line, "line-bad"); editor.scrollIntoView({line: result.line - 1, ch: 0}, 60); }
      story.replaceChildren(el("div", "", "The test is over."), page.drawResult(test, result, number));
      variables.replaceChildren();
      return drawSide({kind: "end", frames: [], loops: [], out: Infinity});
    }
    const s = at(pos), [title, more] = tell(s), f = s.frames[0];
    paintCode(s);
    story.replaceChildren(el("div", s.kind === "error" ? "fail title" : "title", title));
    if (more) story.append(el("div", "", more));
    if (s.kind === "line") story.append(el("div", "muted", f.name === "test" ? "Runs next, in the test:  " : `Runs next, line ${f.line}:  `, code("", lineText(f))));
    drawVariables(s);
    drawSide(s);
  }

  // ---- Opening and closing ----
  async function start(q, index) {
    const mine = ++session;
    pause();
    clearMarks();
    on = recording = true;
    [steps, values, hints, printed, full, result] = [[], [], {}, "", false, null];
    test = q.tests[index];
    number = index + 1;
    testLines = [...(test.setup || []), test.call].join("\n").split("\n");
    picker.replaceChildren(...q.tests.map((_, i) => new Option(`Test ${i + 1}`, i)));
    picker.value = index;
    box.hidden = false;
    box.classList.add("busy");
    editor.setOption("readOnly", true);
    for (const b in buttons) buttons[b].disabled = b !== "close";
    picker.disabled = slider.disabled = true;
    story.textContent = "Running the test and recording each step...";
    counter.textContent = notice.textContent = "";
    variables.replaceChildren();
    side.replaceChildren();
    const latest = new Map();  // id of a function call -> its latest step
    const receive = part => {
      if (mine !== session) return;
      if (part.hints) hints = part.hints;
      values.push(...part.values);
      printed += part.text;
      full = part.full;
      for (const s of part.steps) {
        const id = s.frames[0].id;
        s.prev = latest.has(id) ? latest.get(id) : -1;
        latest.set(id, steps.length);
        steps.push(s);
      }
    };
    let data;
    try {
      data = await page.runTests(editor.getValue(), [test], receive);
    } finally {
      if (mine === session) recording = false;
    }
    if (mine !== session) return;
    box.classList.remove("busy");
    picker.disabled = slider.disabled = false;
    if (data.load_error || !steps.length) {
      close();
      return data;
    }
    result = data.results[0];
    if (full) notice.textContent = `This test has many steps, so only the first ${steps.length} were recorded. The last step below still shows the result of the whole test.`;
    if (full && result.stopped) notice.textContent = `Your code did not finish in time. You can replay the first ${steps.length} steps. If the same lines repeat for ever, look at the condition of that loop.`;
    go(0);
    box.scrollTop = 0;
  }

  function close() {
    if (!on) return;
    session++;
    on = recording = false;
    clearTimeout(playing);
    playing = null;
    clearMarks();
    editor.setOption("readOnly", false);
    box.hidden = true;
    page.onClose();
  }

  // Keys work anywhere on the page, but not in form fields or while Admin is open.
  document.addEventListener("keydown", e => {
    if (!on || e.ctrlKey || e.metaKey || e.altKey || document.querySelector("dialog[open]")) return;
    if (["SELECT", "INPUT"].includes(e.target.tagName) || e.target.classList.contains("bar")) return;
    const name = KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (!name || (recording && name !== "close")) return;
    e.preventDefault();
    e.stopPropagation();
    if (name === "play" && playing !== null) return pause();
    if (!buttons[name].disabled) buttons[name].click();
  }, true);

  return {start, close, isOpen: () => on};
}
