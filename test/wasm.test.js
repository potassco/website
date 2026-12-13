// Runs the real worker.js with the real clingo WebAssembly build in Node.
//
// The worker is evaluated in a sandbox that provides the few browser APIs
// it uses (self, postMessage, importScripts, fetch). Every demo example and
// guide block without Python is run through the same steps as in the
// browser: split into tabs, collect options, run, check the result.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

import { stripAnsi } from "../assets/js/clingo/ansi.js";
import { needsPython } from "../assets/js/clingo/tabs.js";
import { assertSuccess, programs, root } from "./programs.js";

const workerUrl = new URL("assets/js/clingo/worker.js", root);

/** Loads worker.js in a fresh sandbox; returns a function to talk to it. */
const startWorker = () => {
  const received = [];
  let notify = () => {};
  const context = vm.createContext({
    console,
    URL,
    TextDecoder,
    TextEncoder,
    setTimeout,
    clearTimeout,
    performance,
    crypto,
    location: { href: workerUrl.href },
    postMessage: (msg) => {
      received.push(structuredClone(msg));
      notify();
    },
    importScripts: (...paths) => {
      for (const path of paths) {
        const url = new URL(path, workerUrl);
        vm.runInContext(readFileSync(url, "utf8"), context, {
          filename: fileURLToPath(url),
        });
      }
    },
    // Only used to fetch clingo.wasm.
    fetch: async (url) =>
      new Response(readFileSync(new URL(url)), {
        headers: { "Content-Type": "application/wasm" },
      }),
  });
  context.self = context;
  vm.runInContext(readFileSync(workerUrl, "utf8"), context, {
    filename: fileURLToPath(workerUrl),
  });

  const send = (msg) => context.self.onmessage({ data: structuredClone(msg) });
  /** Waits until a message of the given type arrived. */
  const waitFor = (type) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no ${type}`)), 60000);
      const check = () => {
        const error = received.find((m) => m.type === "error");
        if (error) reject(new Error(error.value));
        if (received.some((m) => m.type === type)) {
          clearTimeout(timer);
          resolve();
        }
      };
      notify = check;
      check();
    });
  return { received, send, waitFor };
};

/** Runs files with arguments like the browser does; returns the output. */
const runClingo = async (files, args) => {
  const worker = startWorker();
  await worker.waitFor("ready");
  worker.send({ type: "init" });
  await worker.waitFor("init");
  worker.send({ type: "run", files, args });
  await worker.waitFor("exit");
  const text = (stream) =>
    stripAnsi(
      worker.received
        .filter((m) => m.type === stream)
        .map((m) => m.value)
        .join("\n"),
    );
  return { stdout: text("stdout"), stderr: text("stderr") };
};

test("clingo solves a simple program", async () => {
  const { stdout } = await runClingo(
    [{ name: "a.lp", type: "clingo", content: "{ a; b }. :- a, b." }],
    ["0"],
  );
  assert.match(stdout, /Models\s*: 3\b/);
  assert.match(stdout, /^SATISFIABLE$/m);
});

test("syntax errors are reported, not thrown", async () => {
  const { stdout, stderr } = await runClingo(
    [{ name: "a.lp", type: "clingo", content: "a :- b(." }],
    [],
  );
  assert.match(stderr, /error/i);
  assert.match(stdout, /UNKNOWN|ERROR/);
});

// Programs with Python are tested in python.test.js.
for (const program of programs().filter((p) => !needsPython(p.files))) {
  test(program.name, async () => {
    assertSuccess(program, await runClingo(program.files, program.options));
  });
}

test("errors from real clingo are located in the files", async () => {
  const { parseDiagnostics } = await import("../assets/js/clingo/diagnostics.js");
  const files = [
    { name: "a.lp", type: "clingo", content: "a :- b.\np(X) :- q.\n" },
    { name: "b.lp", type: "clingo", content: "c.\nx :- y(.\n" },
  ];
  const { stderr } = await runClingo(files, []);
  const found = parseDiagnostics(stderr, ["a.lp", "b.lp"]).map(
    (d) => `${d.file}:${d.line}:${d.severity}`,
  );
  assert.ok(found.includes("b.lp:2:error"), stderr);
});

test("clingo's help lists the options the demo offers", async () => {
  const { parseHelp } = await import("../assets/js/clingo/help.js");
  const { parseOptions } = await import("../assets/js/clingo/options.js");
  const { stdout } = await runClingo([], ["--help=3"]);
  const sections = parseHelp(stdout);
  const options = sections.flatMap((s) => s.options);
  assert.ok(options.length > 100, `only ${options.length} options`);
  assert.equal(sections[0].name, "Solving");
  const names = options.map((o) => o.name);
  for (const name of ["--opt-mode", "--heuristic", "--const", "--models", "--project"]) {
    assert.ok(names.includes(name), name);
  }
  assert.ok(!names.includes("--help"));
  assert.ok(!names.includes("--parallel-mode"), "threads do not work in the browser");
  for (const option of options) {
    assert.match(option.insert, /^--?[\w-]+[= ]?$/, option.syntax);
    assert.ok(option.summary !== "", option.syntax);
    assert.deepEqual(parseOptions(option.insert), [option.insert.trim()]);
  }
});

test("the help levels list more and more options", async () => {
  const { parseHelp } = await import("../assets/js/clingo/help.js");
  const counts = [];
  for (const level of [1, 2, 3]) {
    const { stdout } = await runClingo([], [`--help=${level}`]);
    const names = parseHelp(stdout).flatMap((s) => s.options.map((o) => o.name));
    if (level === 1) assert.ok(names.includes("--models") && names.includes("--const"), names.join(" "));
    counts.push(names.length);
  }
  assert.ok(counts[0] < counts[1] && counts[1] < counts[2], counts.join(" < "));
});
