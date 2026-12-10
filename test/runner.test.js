// Tests ClingoRunner against fake workers.
//
// The fuzz test lets fast-check generate random sequences of user actions
// (run, python toggle) interleaved with worker messages arriving in random
// order, worker crashes, and failed start-ups, and checks after every step
// that the runner obeys the protocol.

import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

import { ClingoRunner } from "../assets/js/clingo/runner.js";
import { needsPython } from "../assets/js/clingo/tabs.js";

const numRuns = Number(process.env.FUZZ_RUNS) || 300;

/**
 * A simulated world of fake workers. Messages are not delivered right away
 * but put into `queue`; the test decides when (and in which order) they
 * arrive.
 */
class World {
  constructor({ initFails = () => false } = {}) {
    this.workers = [];
    this.queue = [];
    this.initFails = initFails;
  }

  createWorker = (python) => {
    const world = this;
    const worker = {
      id: this.workers.length,
      python,
      terminated: false,
      initialized: false,
      runs: [],
      sent: [],
      onmessage: null,
      onerror: null,
      postMessage(msg) {
        assert.ok(!this.terminated, `message ${msg.type} to terminated worker`);
        if (msg.type === "run") {
          assert.equal(this.sent.length, 0, "two runs sent to one worker");
          this.sent.push(msg);
        }
        world.queue.push({ worker: this, toWorker: msg });
      },
      terminate() {
        this.terminated = true;
      },
    };
    this.workers.push(worker);
    this.queue.push({ worker, toPage: { type: "ready" } });
    return worker;
  };

  /** Delivers the i-th queued message. */
  deliver(i) {
    const [{ worker, toWorker, toPage }] = this.queue.splice(i, 1);
    if (toPage) {
      // Like a real browser, a terminated worker's messages may still
      // arrive; the runner has to ignore them.
      worker.onmessage?.({ data: toPage });
      return;
    }
    if (worker.terminated) return;
    const reply = (msg) => this.queue.push({ worker, toPage: msg });
    if (toWorker.type === "init") {
      if (this.initFails(worker)) {
        reply({ type: "error", value: "init failed" });
      } else {
        worker.initialized = true;
        reply({ type: "init" });
      }
    } else if (toWorker.type === "run") {
      assert.ok(worker.initialized, "run before init");
      assert.equal(worker.runs.length, 0, "worker reused for a second run");
      worker.runs.push(toWorker);
      reply({ type: "stdout", value: `w${worker.id}` });
      reply({ type: "exit" });
    }
  }

  crash(worker) {
    worker.onerror?.({ message: "boom" });
  }

  drain() {
    for (let steps = 0; this.queue.length > 0; steps++) {
      assert.ok(steps < 10000, "messages keep coming");
      this.deliver(0);
    }
  }
}

const observe = (runner) => {
  const seen = { states: [], started: [], output: [] };
  runner.addEventListener("state", (e) => seen.states.push(e.detail));
  runner.addEventListener("start", (e) => seen.started.push(e.detail));
  runner.addEventListener("output", (e) =>
    seen.output.push({ ...e.detail, during: seen.started.at(-1) }),
  );
  return seen;
};

const file = (python) =>
  python
    ? { name: "a.py", type: "python", content: "x = 1" }
    : { name: "a.lp", type: "clingo", content: "a." };

test("a run goes through start-up, run and restart", () => {
  const world = new World();
  const runner = new ClingoRunner({ createWorker: world.createWorker });
  const seen = observe(runner);
  runner.start();
  runner.run({ args: ["0"], files: [file(false)] });
  world.drain();
  assert.deepEqual(world.workers[0].runs, [
    { type: "run", args: ["0"], files: [file(false)] },
  ]);
  assert.deepEqual(seen.output.map(({ stream, text }) => ({ stream, text })), [
    { stream: "stdout", text: "w0" },
  ]);
  // A fresh worker is waiting for the next run.
  assert.equal(world.workers.length, 2);
  assert.equal(runner.state, "ready");
  assert.deepEqual(seen.states, ["starting", "ready", "running", "starting", "ready"]);
});

test("python files switch to the python worker", () => {
  const world = new World();
  const runner = new ClingoRunner({ createWorker: world.createWorker });
  runner.start();
  world.drain();
  runner.run({ args: [], files: [file(true)] });
  world.drain();
  assert.equal(world.workers[0].runs.length, 0);
  assert.equal(world.workers[1].python, true);
  assert.equal(world.workers[1].runs.length, 1);
});

test("a crashed worker is replaced on the next run", () => {
  const world = new World();
  const runner = new ClingoRunner({ createWorker: world.createWorker });
  const seen = observe(runner);
  runner.run({ args: [], files: [file(false)] });
  world.deliver(0); // ready
  world.crash(world.workers[0]);
  assert.equal(runner.state, "error");
  assert.match(seen.output.at(-1).text, /boom/);
  world.drain();
  runner.run({ args: [], files: [file(false)] });
  world.drain();
  assert.equal(world.workers[1].runs.length, 1);
});

const action = fc.oneof(
  fc.record({
    kind: fc.constant("run"),
    pyFile: fc.boolean(),
    python: fc.constantFrom(true, false, undefined),
  }),
  fc.record({ kind: fc.constant("setPython"), value: fc.boolean() }),
  fc.record({ kind: fc.constant("start") }),
  fc.record({ kind: fc.constant("deliver"), index: fc.nat() }),
  fc.record({ kind: fc.constant("deliver"), index: fc.nat() }),
  fc.record({ kind: fc.constant("deliver"), index: fc.nat() }),
  fc.record({ kind: fc.constant("crash"), index: fc.nat() }),
);

test("fuzz: the runner follows the protocol whatever happens", () =>
  fc.assert(
    fc.property(
      fc.array(action, { maxLength: 60 }),
      fc.func(fc.boolean()),
      (actions, failSeed) => {
        // Let some start-ups fail, but deterministically per worker.
        const world = new World({
          initFails: (w) => w.id % 4 === 3 && failSeed(w.id),
        });
        const runner = new ClingoRunner({ createWorker: world.createWorker });
        const seen = observe(runner);
        const submitted = [];
        // Python mode the runner should use if a job does not say.
        let python = false;

        const check = () => {
          // Only the current worker may be alive.
          for (const w of world.workers) {
            if (w !== runner.worker) assert.ok(w.terminated);
          }
          // Started jobs are submitted jobs, in order, each at most once.
          const ids = seen.started.map((job) => job.id);
          assert.deepEqual(ids, [...ids].sort((a, b) => a - b));
          assert.equal(new Set(ids).size, ids.length);
          // Each started job ran on a worker of the right kind.
          for (const job of seen.started) {
            const w = world.workers.find((w) => w.sent[0]?.args[0] === job.id);
            assert.ok(w, `job ${job.id} started but not sent`);
            assert.equal(w.python, job.expectPython);
          }
          // Output shown during a job comes from that job's worker.
          for (const out of seen.output.filter((o) => o.stream === "stdout")) {
            const w = world.workers[Number(out.text.slice(1))];
            assert.equal(w.runs[0].args[0], out.during.id);
          }
          if (seen.states.length > 0) {
            assert.equal(seen.states.at(-1), runner.state);
          }
        };

        for (const a of actions) {
          if (a.kind === "run") {
            const id = submitted.length;
            const files = [file(a.pyFile)];
            python = needsPython(files) || (a.python ?? python);
            const job = { id, args: [id], files, python: a.python, expectPython: python };
            submitted.push(job);
            runner.run(job);
          } else if (a.kind === "setPython") {
            python = a.value;
            runner.setPython(a.value);
          } else if (a.kind === "start") {
            runner.start();
          } else if (a.kind === "deliver" && world.queue.length > 0) {
            world.deliver(a.index % world.queue.length);
          } else if (a.kind === "crash" && world.workers.length > 0) {
            world.crash(world.workers[a.index % world.workers.length]);
          }
          check();
        }

        world.drain();
        check();

        // Liveness: unless the runner ended in an error, the last job ran
        // and a worker is waiting for the next one.
        if (runner.state !== "error") {
          if (submitted.length > 0) {
            assert.equal(seen.started.at(-1), submitted.at(-1));
          }
          if (runner.worker !== null) {
            assert.equal(runner.state, "ready");
            assert.equal(runner.workerPython, runner.python);
          }
        }
      },
    ),
    { numRuns },
  ));
