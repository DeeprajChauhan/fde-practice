# FDE coding practice

A small web page for practicing forward deployed engineer (FDE) interviews. Python runs in your browser, so there is no server.

There are coding questions with tests (algorithms, multi-step builds, data cleanup, debugging, SQL, async code, AI topics) and questions you answer out loud (breaking down a problem, system design, customer talks, AI-assisted coding).

Many topics come from public candidate reports and prep guides. Where a question has a known source, the app names it under the text. No company has confirmed them. The texts, tests and solutions were written for this app.

- `questions.json`: questions, tests and solutions
- `index.html`: the page, including the Admin menu
- `worker.js` and `runner.py`: run your code against the tests
- `tracer.py` and `debug.js`: the debugger. The first records each step in Python, the second replays the steps on the page

## Debug your code

**Run tests** shows the input, expected result, your result and printed text of every test. A green bar in the editor marks the lines that a test ran.

**Debug** runs one test, records it, and lets you replay it, also backwards.

| Button | Key | What it does |
|---|---|---|
| Back, Step | ← → | One step back or forward |
| Step into | I | Goes inside the function that this line calls |
| Step over | N | Runs the line, with every function it calls |
| Step out | O | Runs to the end of this function |
| Continue, Pause | C | Plays the steps. Stops at a breakpoint, an error or the end |
| Restart | R | Back to the first step |
| Close | Esc | Back to editing |

Click a line number to add a breakpoint.

Colors in the code: yellow runs next, green just ran, blue returns, red has an error, gray is waiting for a function it called.

When there is an error:

- Your code does not load, for example a syntax error: the debugger does not open. The message shows and the line turns red.
- An error while a test runs: Continue stops there, with the values at that moment. The next steps show if an `except` catches it or if it goes up to the caller.
- An endless loop: Python is stopped after 10 seconds. You can still replay the steps up to that point.

Limits: the first 5,000 steps (1,500 on phones and tablets, and 5 seconds at most) are recorded, and big values are cut short. Code outside functions runs before the test, so it is not stepped through.

## Add questions and topics

Open **Admin** in the app, fill in the form and save. To start a new topic, type a new module name.
Changes stay in your browser. To keep them for good, click **Download questions.json** and upload that file here in place of the old one.

You can also edit `questions.json` directly. A module exists as soon as one question uses its name.
A question with an empty `tests` list (`[]`) has no code: the app shows notes and a sample answer instead.

## Panels, phones and tablets

Drag the bars between the panels to resize them, or use the arrow keys on a bar. Double-click a bar for the normal size. The sizes are kept in your browser.

On small screens, two tabs switch between the question and the code. On phones and tablets, Python starts at your first run and stops when you leave the page, and the debugger records at most 1,500 steps. This saves memory, because the browser can close a page that uses too much.

**Insert solution** (under **Show solution**) puts the solution in the editor. It asks first if there is code in the editor.

## Run it on your computer

`python -m http.server`, then open http://localhost:8000.
