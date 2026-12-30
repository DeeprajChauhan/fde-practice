// Runs Python inside the browser (Pyodide), away from the page so it can be stopped.
import { loadPyodide } from "https://cdn.jsdelivr.net/npm/pyodide@314.0.8/pyodide.mjs";

const ready = (async () => {
  const [py, runner] = await Promise.all([
    loadPyodide(),
    fetch("runner.py", {cache: "no-cache"}).then(r => r.text()),
  ]);
  py.runPython(runner);
  return py.globals.get("start");
})();
ready.then(() => postMessage({ready: true}), err => postMessage({fatal: "Python did not load: " + err.message}));

// Message in: JSON text with {code, tests}. Messages out: one per finished test, then {done}.
onmessage = async ({data}) => {
  try {
    const start = await ready;
    start(data, line => postMessage(JSON.parse(line)));
    postMessage({done: true});
  } catch (err) {
    postMessage({fatal: "Python crashed.\n" + err.message});
  }
};
