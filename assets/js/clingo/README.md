# clingo in the browser

JavaScript for the online demo (`/clingo/run/`) and the runnable examples in
the guide. The files are plain ES modules served as they are; there is no
build step.

| File | What it does |
| --- | --- |
| `playground.js` | The demo page: workspaces, examples, uploads, options, running. |
| `editor.js` | The demo's Ace editor with a tab per file and run messages. |
| `workspace.js` | Workspace data: file types, names, stored formats, zip entries. |
| `diagnostics.js` | Finds error locations in clingo's and Python's messages. |
| `dom.js` | `h()`, a small helper to create elements. |
| `options-browser.js` | The searchable list of clingo's options, built from `clingo --help`; used by the demo and the guide. Styles in `assets/css/clingo-options.css`. |
| `guide.js` | Turns `.clingo-code` blocks of the guide into runnable editors; while a block runs, its ▶ becomes ■ to stop it, and a run is stopped after 1,000 output lines. |
| `runner.js` | Runs jobs in a worker; shared by both pages. |
| `worker.js` | Worker with plain clingo (WebAssembly). |
| `pyworker.js` | Worker with clingo's Python package in Pyodide. |
| `pyclingo.js` | The Pyodide part of `pyworker.js`, shared with the tests. |
| `ansi.js` | Colored terminal output to HTML. |
| `options.js` | Command lines, `%%% Options:` lines, the demo's settings. |
| `output-batch.js` | Bundles the workers' output lines when clingo prints a flood of them. |
| `share.js` | Share links: a workspace packed into `#w=...`. |
| `help.js` | clingo's options from `clingo --help=3`, for the demo's option list. |
| `tabs.js` | `%%% Tab:` markers, file names, Python detection. |
| `mode-clingo.js` | Ace highlighting for clingo (see below). |
| `build/` | Files built in the clingo repository (see below). |

## Libraries from jsDelivr

Font Awesome (in `_includes/head.html`), Ace (with its Python mode), jQuery,
JSZip, and Pyodide are loaded from
jsDelivr, which is mentioned in the privacy policy (`privacy.md`). Ace is
included through `_includes/ace.html`. Versions are pinned and each script
has an integrity hash. To update one, change the version in the URL and in
`package.json` (for Ace: `ace-builds` and `ace-code`), run `npm install` and
`npm test`; the failing test prints the new hash. Pyodide's version is
`PYODIDE_VERSION` in `pyclingo.js`.

`mode-clingo.js` highlights clingo programs in Ace and uses Ace's Python
mode inside `#script (python)`. Its rules are a port of the
[pygments lexer](https://github.com/rkaminsk/pygments_clingo); when the
language changes, update both.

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
- `test/highlight.test.js`: the Ace mode with Ace's tokenizer (from the
  ace-code npm package, same version as the site's Ace): no illegal
  tokens in the clingo 6 sample (`test/fixtures/clingo6.lp`, copied from
  pygments_clingo), the demo examples, and the guide blocks; expected
  highlighting of individual constructs; and fuzzing.
- `test/cdn.test.js`: every jsDelivr URL is pinned in `package.json` and
  has the integrity hash of the npm file.
- `test/playground.test.js`: the demo's helpers (workspaces, settings,
  error locations), with fuzzing.
- `test/programs.js`: collects the demo examples and guide blocks.

The page scripts (`playground.js`, `editor.js`, `guide.js`) need a browser
and are not tested automatically; keep logic that does not need the page in
the other modules so that it can be tested.

## The demo page

- The workspace being edited is kept in local storage (`playground`) and
  restored on reload. Saved workspaces (`workspace:<name>`) are updated as
  they are edited. Examples are files in `clingo/run/examples/`;
  `?example=<file>` opens one, asking before it replaces unsaved changes,
  and is then removed from the address so that a reload keeps edits.
- Files are named `.lp` (clingo) or `.py` (Python), and the type follows the
  extension. Renaming to another extension keeps the file's type, and uploads
  skip other files.
- A workspace's options are one command line: the choices made with the
  controls plus the additional options. Opening a workspace splits it again
  (`argsToSettings` in `options.js`), so examples and saved workspaces bring
  their own settings.
- Tabs can be dragged, or moved with Shift+←/→; their order is the order
  clingo reads the files in.
- Share links carry the whole workspace, compressed, after `#w=`; the page
  opens it as an unsaved workspace and removes it from the address.
- Output beyond 200 lines waits behind "Show more" and "Skip to the end",
  which keeps showing the latest lines while clingo runs. Once the run is
  over, "Show all" shows everything kept: of the lines not shown, the last
  200,000 are kept. Lines longer than 2,000 characters are cut; clicking the
  marker at the cut shows the rest.
- An edited example can be reverted to the original.
- Downloaded zips contain `workspace.txt` with the file order and the
  options (`files: ...` and `options: ...` lines); uploading the zip
  restores both.
- After a run, messages that point into the files are marked in the editor
  and linked in the output.
