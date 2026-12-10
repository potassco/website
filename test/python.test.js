// Runs clingo's Python package in Pyodide, using the same pyclingo.js as
// the browser's pyworker.js, with Pyodide from npm instead of the CDN.
//
// Every demo example and guide block that needs Python is run in its own
// fresh Pyodide, like in the browser where each run gets a new worker. A
// start takes about two seconds.
//
// Needs internet access the first time: Pyodide downloads micropip from
// its CDN and caches it in node_modules.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { loadPyodide } from "pyodide";

import { stripAnsi } from "../assets/js/clingo/ansi.js";
import {
  createPyClingo,
  PYODIDE_VERSION,
  WHEEL,
} from "../assets/js/clingo/pyclingo.js";
import { needsPython } from "../assets/js/clingo/tabs.js";
import { assertSuccess, programs, root } from "./programs.js";

const wheelUrl = new URL(`assets/js/clingo/build/${WHEEL}`, root);

/** Runs files with arguments in a fresh Pyodide; returns the output. */
const runPython = async (files, args) => {
  const lines = { stdout: [], stderr: [] };
  const clingo = await createPyClingo({
    loadPyodide,
    wheel: readFileSync(wheelUrl),
    output: (stream, text) => lines[stream].push(text),
  });
  clingo.run(files, args);
  return {
    stdout: stripAnsi(lines.stdout.join("\n")),
    stderr: stripAnsi(lines.stderr.join("\n")),
  };
};

test("the npm pyodide is the version the browser loads", () => {
  const pkg = JSON.parse(
    readFileSync(new URL("package.json", root), "utf8"),
  );
  assert.equal(
    pkg.devDependencies.pyodide,
    PYODIDE_VERSION,
    "update PYODIDE_VERSION in pyclingo.js and pyodide in package.json together",
  );
});

test("the wheel named in pyclingo.js exists", () => {
  assert.ok(existsSync(wheelUrl), `missing ${wheelUrl.pathname}`);
});

test("python: a plain program", async () => {
  const { stdout } = await runPython(
    [{ name: "a.lp", type: "clingo", content: "{ a; b }. :- a, b." }],
    ["0"],
  );
  assert.match(stdout, /Models\s*: 3\b/);
});

test("python: a separate Python file and an inline script", async () => {
  const { stdout, stderr } = await runPython(
    [
      {
        name: "a.py",
        type: "python",
        content:
          "from clingo.symbol import Number\n" +
          "def seven(lib): return Number(lib, 7)",
      },
      {
        name: "b.lp",
        type: "clingo",
        content:
          "#script(python)\nfrom clingo.symbol import Number\n" +
          "def eight(lib): return Number(lib, 8)\n#end.\n" +
          "p(@seven). q(@eight).",
      },
    ],
    [],
  );
  assert.match(stdout, /p\(7\) q\(8\)/, stderr);
});

test("python: exceptions are reported, not thrown", async () => {
  const { stdout, stderr } = await runPython(
    [{ name: "a.py", type: "python", content: "raise ValueError('oops')" }],
    [],
  );
  assert.match(stdout + stderr, /oops/);
});

for (const program of programs().filter((p) => needsPython(p.files))) {
  test(`python: ${program.name}`, async () => {
    assertSuccess(program, await runPython(program.files, program.options));
  });
}
