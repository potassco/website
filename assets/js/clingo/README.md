# clingo in the browser

JavaScript for the online demo (`/clingo/run/`) and the runnable examples in
the guide. The files are plain ES modules served as they are; there is no
build step.

| File | What it does |
| --- | --- |
| `playground.js` | The demo page: tabs, examples, workspaces, option controls. |
| `guide.js` | Turns `.clingo-code` blocks of the guide into runnable editors. |
| `runner.js` | Runs jobs in a worker; shared by both pages. |
| `worker.js` | Worker with plain clingo (WebAssembly). |
| `pyworker.js` | Worker with clingo's Python package in Pyodide. |
| `pyclingo.js` | The Pyodide part of `pyworker.js`, shared with the tests. |
| `ansi.js` | Colored terminal output to HTML. |
| `options.js` | Parsing/formatting command lines and `%%% Options:` lines. |
| `tabs.js` | `%%% Tab:` markers, file names, Python detection. |
| `build/` | Files built in the clingo repository (see below). |

Third-party libraries (Ace and the clingo/Python Ace modes, jQuery, …) are
in `assets/js/vendor/`.

## Updating clingo

Copy `clingo.js`, `clingo.wasm`, and the Pyodide wheel into `build/`. If the
wheel's file name changed, update `WHEEL` in `pyclingo.js`. Then run the
tests.

To use another Pyodide version, change `PYODIDE_VERSION` in `pyclingo.js`
and install the same version for the tests:

    npm install --save-dev --save-exact pyodide@<version>

A test fails if the two versions differ.

## Tests

Needs Node.js 22 or newer.

    npm install
    npm test            # all tests, about 15 seconds
    npm run test:fuzz   # more random inputs for the property tests

- `test/core.test.js`: the helpers, with property-based tests (fast-check).
- `test/runner.test.js`: `runner.js` against fake workers, including a fuzz
  test with random user actions, message orders, and crashes.
- `test/wasm.test.js`: the real `worker.js` and `build/clingo.wasm` in Node,
  running every demo example and guide code block without Python.
- `test/python.test.js`: `pyclingo.js` with Pyodide from npm and the wheel
  from `build/`, running every demo example and guide block with Python.
  The first run needs internet access to download micropip.
- `test/programs.js`: collects the demo examples and guide blocks.

The page scripts (`playground.js`, `guide.js`) need a browser and are not
tested automatically.
