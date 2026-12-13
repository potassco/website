// Tests the browser-independent parts of the online demo: workspaces,
// settings, and finding error locations in clingo's output.

import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

import { locate, parseDiagnostics } from "../assets/js/clingo/diagnostics.js";
import { appendOption, matchesQuery, optionInsert, parseHelp } from "../assets/js/clingo/help.js";
import { settingsToArgs } from "../assets/js/clingo/options.js";
import {
  addFiles,
  fileName,
  fileType,
  isProgramFile,
  normalizeWorkspace,
  uniqueName,
  zipEntryName,
} from "../assets/js/clingo/workspace.js";

const numRuns = Number(process.env.FUZZ_RUNS) || 300;

test("file types follow the extension", () => {
  assert.equal(fileType("a.py"), "python");
  assert.equal(fileType("A.PY"), "python");
  assert.equal(fileType("a.lp"), "clingo");
  assert.equal(fileType("a.txt", "python"), "clingo");
  assert.equal(fileType("Untitled", "python"), "python");
  assert.equal(fileType("Untitled", "lua"), "clingo");
  assert.equal(fileType("Untitled"), "clingo");
});

test("file names end in .lp or .py", () => {
  assert.equal(fileName("a.lp"), "a.lp");
  assert.equal(fileName(" a.PY ", "clingo"), "a.py");
  assert.equal(fileName("a.txt"), "a.lp");
  assert.equal(fileName("a.txt", "python"), "a.py");
  assert.equal(fileName("Untitled", "python"), "Untitled.py");
  assert.equal(fileName("graph.coloring.lp"), "graph.coloring.lp");
  assert.equal(fileName(""), "untitled.lp");
  assert.equal(fileName(".lp"), "lp.lp");
  assert.equal(fileName("..."), "untitled.lp");
  assert.ok(isProgramFile("a.Lp"));
  assert.ok(!isProgramFile(".py"));
  assert.ok(!isProgramFile("a.txt"));
});

test("fuzz: file names are valid, keep the type, and stay as they are", () =>
  fc.assert(
    fc.property(fc.string(), fc.constantFrom("clingo", "python"), (name, type) => {
      const result = fileName(name, type);
      assert.ok(isProgramFile(result));
      if (!isProgramFile(name.replace(/^[\s.]+/, "").trimEnd())) assert.equal(fileType(result), type);
      assert.equal(fileName(result, type), result);
      assert.equal(fileName(result, type === "python" ? "clingo" : "python"), result);
    }),
    { numRuns },
  ));

test("fuzz: unique names are new and keep the extension", () =>
  fc.assert(
    fc.property(fc.string(), fc.array(fc.string()), (name, used) => {
      const result = uniqueName(name, used);
      assert.ok(!used.includes(result));
      const dot = name.lastIndexOf(".");
      if (dot > 0) assert.ok(result.endsWith(name.slice(dot)));
    }),
    { numRuns },
  ));

test("old workspaces with tabs are read", () => {
  const data = {
    options: ["0", 1],
    tabs: [
      { type: "python", name: "Untitled", content: "x = 1" },
      { type: "clingo", name: "Untitled", content: "a." },
      { name: "", content: null },
    ],
  };
  assert.deepEqual(normalizeWorkspace(data), {
    options: ["0", "1"],
    files: [
      { name: "Untitled.py", type: "python", content: "x = 1" },
      { name: "Untitled.lp", type: "clingo", content: "a." },
      { name: "untitled.lp", type: "clingo", content: "" },
    ],
  });
});

test("fuzz: any stored data gives a valid workspace with distinct names", () =>
  fc.assert(
    fc.property(fc.jsonValue(), (data) => {
      const { options, files } = normalizeWorkspace(data);
      assert.ok(options.every((o) => typeof o === "string"));
      assert.equal(new Set(files.map((f) => f.name)).size, files.length);
      for (const f of files) {
        assert.ok(isProgramFile(f.name));
        assert.equal(f.type, fileType(f.name));
        assert.equal(typeof f.content, "string");
      }
      // Normalizing is idempotent.
      assert.deepEqual(normalizeWorkspace({ options, files }), { options, files });
    }),
    { numRuns },
  ));

test("zip entries", () => {
  assert.equal(zipEntryName("a.lp"), "a.lp");
  assert.equal(zipEntryName("work/a.py"), "a.py");
  assert.equal(zipEntryName("work/"), null);
  assert.equal(zipEntryName("__MACOSX/work/._a.lp"), null);
  assert.equal(zipEntryName("work/.hidden.lp"), null);
});

test("added files replace files with the same name", () => {
  const files = [{ name: "a.lp", type: "clingo", content: "a." }];
  assert.deepEqual(
    addFiles(files, [
      { name: "a.lp", content: "b." },
      { name: "p.py", content: "x" },
      { name: "notes", content: "c." },
    ]),
    [
      { name: "a.lp", type: "clingo", content: "b." },
      { name: "p.py", type: "python", content: "x" },
      { name: "notes.lp", type: "clingo", content: "c." },
    ],
  );
  assert.equal(files[0].content, "a.", "the input is not changed");
});

test("settings become arguments, leaving out defaults", () => {
  const defaults = {
    reasoningMode: "default",
    mode: "default",
    convert: "no",
    logLevel: "info",
    profile: "off",
    stats: false,
    project: false,
  };
  assert.deepEqual(settingsToArgs(defaults), []);
  assert.deepEqual(
    settingsToArgs({
      ...defaults,
      reasoningMode: "enumerate",
      convert: "text",
      profile: "compact",
      stats: true,
      project: true,
    }),
    ["--opt-mode=optN", "0", "--convert", "text", "--profile=compact", "--stats", "--project"],
  );
  assert.deepEqual(settingsToArgs({ ...defaults, reasoningMode: "brave" }), [
    "--opt-mode=optN",
    "--enum-mode=brave",
  ]);
});

const clingoOutput = `a.lp:5:3-6: info: operation undefined:
  1/0

a.lp:2:1-11: error: unsafe variables in:
  p(X) :- q.
note: the following variables are unsafe:
  X
other.lp:1:1-2: error: not ours
b.lp:2:12-3:2: info: undefined predicate e/1
*** ERROR: (clingo): rewriting failed`;

test("clingo messages are found with their details", () => {
  assert.deepEqual(parseDiagnostics(clingoOutput, ["a.lp", "b.lp"]), [
    {
      file: "a.lp", line: 5, column: 3, endLine: 5, endColumn: 6,
      severity: "info", message: "operation undefined:\n  1/0",
    },
    {
      file: "a.lp", line: 2, column: 1, endLine: 2, endColumn: 11,
      severity: "error",
      message: "unsafe variables in:\n  p(X) :- q.\nnote: the following variables are unsafe:\n  X",
    },
    {
      file: "b.lp", line: 2, column: 12, endLine: 3, endColumn: 2,
      severity: "info", message: "undefined predicate e/1",
    },
  ]);
});

const traceback = `Traceback (most recent call last):
  File "<exec>", line 3, in <module>
  File "prop.py", line 7, in init
    helper()
  File "prop.py", line 3, in helper
    return x
           ^
  File "/lib/python3.14/site-packages/clingo/x.py", line 9, in f
NameError: name 'x' is not defined`;

test("python tracebacks point to the innermost frame in the user's files", () => {
  assert.deepEqual(parseDiagnostics(traceback, ["prop.py"]), [
    {
      file: "prop.py", line: 3, column: 1, endLine: 3, endColumn: 1,
      severity: "error", message: "NameError: name 'x' is not defined",
    },
  ]);
  assert.deepEqual(parseDiagnostics(traceback, ["other.py"]), []);
});

test("single output lines are located", () => {
  assert.deepEqual(locate("a.lp:2:1-11: error: unsafe", ["a.lp"]), {
    file: "a.lp", line: 2, column: 1,
  });
  assert.deepEqual(locate('  File "prop.py", line 7, in init', ["prop.py"]), {
    file: "prop.py", line: 7, column: 1,
  });
  assert.equal(locate("a.lp:2:1-11: error: unsafe", ["b.lp"]), null);
  assert.equal(locate("Reading from a.lp", ["a.lp"]), null);
});

test("fuzz: diagnostics never fail and stay in the given files", () =>
  fc.assert(
    fc.property(
      fc.array(
        fc.oneof(
          fc.string(),
          fc.constantFrom(...clingoOutput.split("\n"), ...traceback.split("\n")),
        ),
      ),
      (lines) => {
        for (const d of parseDiagnostics(lines.join("\n"), ["a.lp", "prop.py"])) {
          assert.ok(d.file === "a.lp" || d.file === "prop.py");
          assert.ok(d.line >= 0 && d.endLine >= 0);
        }
      },
    ),
    { numRuns },
  ));

const HELP = `clingo version 6.0.0
usage: clingo [number] [options] [files]

Clasp.Solving Options:

  --opt-mode=<mode>               : Configure optimization algorithm
      <mode>: {opt|enum|optN|ignore}
        opt   : Find optimal model
  --[no-]parse-ext                : Enable extensions in non-aspif input

Basic Options:

  -h,--help[=<n>]                 : Print {1=basic|2=more|3=full} help and exit
  -c,--const <id>=<term>          : Replace term occurrences of <id> with <term>
  --out-priority-levels[=<arg>|no]: Output optimization priority levels [auto]
  --lemma-out=<file>              : Log learnt lemmas to <file>

usage: clingo [number] [options] [files]
Default command-line:
clingo --configuration=auto
[tweety]:
 --eq=3 --trans-ext=dynamic
`;

test("clingo's help becomes sections of options", () => {
  const sections = parseHelp(HELP);
  assert.deepEqual(
    sections.map((s) => [s.name, s.options.map((o) => o.insert)]),
    [
      ["Solving", ["--opt-mode=", "--parse-ext"]],
      ["Basic", ["--const ", "--out-priority-levels"]],
    ],
  );
  const optMode = sections[0].options[0];
  assert.equal(optMode.summary, "Configure optimization algorithm");
  assert.equal(optMode.details, "<mode>: {opt|enum|optN|ignore}\n  opt   : Find optimal model");
});

test("options are inserted with what they need", () => {
  assert.deepEqual(optionInsert("-s,--stats[=<n>[,<t>]]"), { name: "--stats", insert: "--stats" });
  assert.deepEqual(optionInsert("--heuristic=<heu>"), { name: "--heuristic", insert: "--heuristic=" });
  assert.deepEqual(optionInsert("--share=<arg>|no"), { name: "--share", insert: "--share=" });
  assert.deepEqual(optionInsert("-W,--info <arg>"), { name: "--info", insert: "--info " });
  assert.deepEqual(optionInsert("--[no-]init-moms"), { name: "--init-moms", insert: "--init-moms" });
  assert.equal(appendOption("", "--stats"), "--stats");
  assert.equal(appendOption("3  ", "--stats"), "3 --stats");
});

test("searching options matches every word", () => {
  const option = { syntax: "--opt-mode=<mode>", summary: "Configure optimization algorithm", details: "optN" };
  assert.ok(matchesQuery(option, ""));
  assert.ok(matchesQuery(option, "OPTIM  algorithm"));
  assert.ok(matchesQuery(option, "optn"));
  assert.ok(!matchesQuery(option, "optimization heuristic"));
});
