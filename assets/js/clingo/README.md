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
| `ansi.js` | Colored terminal output to HTML. |
| `options.js` | Parsing/formatting command lines and `%%% Options:` lines. |
| `tabs.js` | `%%% Tab:` markers, file names, Python detection. |
| `build/` | Files built in the clingo repository (see below). |

Third-party libraries (Ace and the clingo/Python Ace modes, jQuery, …) are
in `assets/js/vendor/`.

## Updating clingo

Copy `clingo.js`, `clingo.wasm`, and the Pyodide wheel into `build/`. If the
wheel's file name changed, update `WHEEL` in `pyworker.js`. Then run the
tests.

## Tests

Needs Node.js 22 or newer.

    npm install
    npm test            # all tests, about a second
    npm run test:fuzz   # more random inputs for the property tests

- `test/core.test.js`: the helpers, with property-based tests (fast-check).
- `test/runner.test.js`: `runner.js` against fake workers, including a fuzz
  test with random user actions, message orders, and crashes.
- `test/wasm.test.js`: the real `worker.js` and `build/clingo.wasm` in Node,
  running every non-Python example of the demo and every code block of the
  guide.

The Python worker and the page scripts need a browser and are not tested
automatically.
