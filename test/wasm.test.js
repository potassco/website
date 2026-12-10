// Runs the real worker.js with the real clingo WebAssembly build in Node.
//
// The worker is evaluated in a sandbox that provides the few browser APIs
// it uses (self, postMessage, importScripts, fetch). Every example of the
// online demo that does not need Python is run through the same steps as
// in the browser: split into tabs, collect options, run, check the result.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

import { stripAnsi } from "../assets/js/clingo/ansi.js";
import { extractOptions } from "../assets/js/clingo/options.js";
import { needsPython, sanitizeFileName, splitInput } from "../assets/js/clingo/tabs.js";

const root = new URL("../", import.meta.url);
const workerUrl = new URL("assets/js/clingo/worker.js", root);
const examplesDir = new URL("clingo/run/examples/", root);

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

const examples = readdirSync(examplesDir).filter((f) => f.endsWith(".lp"));

for (const example of examples) {
  const text = readFileSync(new URL(example, examplesDir), "utf8").trim();
  const { options, text: program } = extractOptions(text);
  const used = new Set();
  const files = splitInput(program, example).map((tab) => ({
    ...tab,
    name: sanitizeFileName(tab.name, used),
  }));

  test(`example ${example}`, { skip: needsPython(files) && "needs Python" }, async () => {
    const { stdout, stderr } = await runClingo(files, options);
    assert.match(
      stdout,
      /^(SATISFIABLE|UNSATISFIABLE|OPTIMUM FOUND)$/m,
      `stdout:\n${stdout}\nstderr:\n${stderr}`,
    );
    assert.doesNotMatch(stderr, /error/i);
  });
}

// Every runnable block of the guide:
//
//     [.clingo-code]
//     [source]
//     ----
//     program
//     ----
const guideDir = new URL("guide/", root);
const BLOCK = /^\[\.clingo-code\]\n(?:\[[^\]\n]*\]\n)*(-{4,})\n([\s\S]*?)\n\1$/gm;

for (const page of readdirSync(guideDir).filter((f) => f.endsWith(".adoc"))) {
  const source = readFileSync(new URL(page, guideDir), "utf8");
  for (const match of source.matchAll(BLOCK)) {
    const line = source.slice(0, match.index).split("\n").length;
    const { options, text } = extractOptions(match[2].trim());
    const files = [{ name: "input.lp", type: "clingo", content: text.trim() }];
    test(
      `guide/${page}:${line}`,
      { skip: needsPython(files) && "needs Python" },
      async () => {
        const { stdout, stderr } = await runClingo(files, options);
        const details = `stdout:\n${stdout}\nstderr:\n${stderr}`;
        assert.doesNotMatch(stderr, /error/i, details);
        // Blocks that only parse or ground print the program instead.
        if (options.some((o) => /^--(mode|convert)\b/.test(o))) {
          assert.notEqual(stdout.trim(), "", details);
        } else {
          assert.match(stdout, /^(SATISFIABLE|UNSATISFIABLE|OPTIMUM FOUND)$/m, details);
        }
      },
    );
  }
}
