# FDE coding practice

A small web page for practicing forward deployed engineer (FDE) interviews. Python runs in your browser, so there is no server.

There are coding questions with tests (algorithms, multi-step builds, data cleanup, debugging, SQL, async code, AI topics) and questions you answer out loud (breaking down a problem, system design, customer talks, AI-assisted coding).

Many topics come from public candidate reports and prep guides. Where a question has a known source, the app names it under the text. No company has confirmed them. The texts, tests and solutions were written for this app.

- `questions.json`: questions, tests and solutions
- `index.html`: the page, including the Admin menu
- `worker.js` and `runner.py`: run your code against the tests

## Add questions and topics

Open **Admin** in the app, fill in the form and save. To start a new topic, type a new module name.
Changes stay in your browser. To keep them for good, click **Download questions.json** and upload that file here in place of the old one.

You can also edit `questions.json` directly. A module exists as soon as one question uses its name.
A question with an empty `tests` list (`[]`) has no code: the app shows notes and a sample answer instead.

## Run it on your computer

`python -m http.server`, then open http://localhost:8000.
