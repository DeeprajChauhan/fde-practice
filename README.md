# FDE coding practice

A small web page for practicing Python interview questions. Python runs in your browser, so there is no server.

- `questions.json`: questions, tests and solutions
- `index.html`: the page, including the Admin menu
- `worker.js` and `runner.py`: run your code against the tests

## Add questions and topics

Open **Admin** in the app, fill in the form and save. To start a new topic, type a new module name.
Changes stay in your browser. To keep them for good, click **Download questions.json** and upload that file here in place of the old one.

You can also edit `questions.json` directly. A module exists as soon as one question uses its name.

## Run it on your computer

`python -m http.server`, then open http://localhost:8000.
