// Tests ClingoRunner against fake workers.
//
// The fuzz test lets fast-check generate random sequences of user actions
// (run, stop, python toggle) interleaved with worker messages arriving in random
// order, worker crashes, failed and slow start-ups, and checks after every step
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
    // Callbacks for starts that take long, until cancelled.
    this.slow = new Set();
  }

  whenSlow = (callback) => {
    this.slow.add(callback);
    return () => this.slow.delete(callback);
  };

  /** Lets the time for a slow start pass. */
  timePasses() {
    for (const callback of [...this.slow]) {
      this.slow.delete(callback);
      callback();
    }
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
  const seen = { states: [], started: [], output: [], done: [] };
  runner.addEventListener("done", (e) => seen.done.push(e.detail));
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
  const runner = new ClingoRunner({ createWorker: world.createWorker, whenSlow: world.whenSlow });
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
  const runner = new ClingoRunner({ createWorker: world.createWorker, whenSlow: world.whenSlow });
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
  const runner = new ClingoRunner({ createWorker: world.createWorker, whenSlow: world.whenSlow });
  const seen = observe(runner);
  runner.run({ args: [], files: [file(false)] });
  world.deliver(0); // ready
  world.crash(world.workers[0]);
  assert.equal(runner.state, "error");
  assert.match(seen.output.at(-1).text, /boom/);
  // The waiting job is given up, so nothing looks busy and it cannot
  // start later by surprise.
  assert.equal(runner.pending, null);
  runner.start();
  world.drain();
  assert.equal(seen.started.length, 0);
  world.drain();
  runner.run({ args: [], files: [file(false)] });
  world.drain();
  assert.equal(world.workers[1].runs.length, 1);
});

test("running after a slow start starts clingo again", () => {
  const world = new World();
  const runner = new ClingoRunner({ createWorker: world.createWorker, whenSlow: world.whenSlow });
  const seen = observe(runner);
  runner.run({ args: ["a"], files: [file(false)] });
  // The first worker never answers.
  world.queue.length = 0;
  world.timePasses();
  assert.equal(runner.state, "slow");
  // Running again before the start is slow would just wait; now it restarts.
  runner.run({ args: ["b"], files: [file(false)] });
  assert.ok(world.workers[0].terminated);
  world.drain();
  assert.deepEqual(world.workers[1].runs.map((r) => r.args), [["b"]]);
  assert.deepEqual(seen.states.slice(0, 3), ["starting", "slow", "starting"]);
  // A start that finished in time does not become slow later.
  world.timePasses();
  assert.equal(runner.state, "ready");
});

const action = fc.oneof(
  fc.record({
    kind: fc.constant("run"),
    pyFile: fc.boolean(),
    python: fc.constantFrom(true, false, undefined),
  }),
  fc.record({ kind: fc.constant("setPython"), value: fc.boolean() }),
  fc.record({ kind: fc.constant("start") }),
  fc.record({ kind: fc.constant("stop") }),
  fc.record({ kind: fc.constant("deliver"), index: fc.nat() }),
  fc.record({ kind: fc.constant("deliver"), index: fc.nat() }),
  fc.record({ kind: fc.constant("deliver"), index: fc.nat() }),
  fc.record({ kind: fc.constant("crash"), index: fc.nat() }),
  fc.record({ kind: fc.constant("time") }),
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
        const runner = new ClingoRunner({ createWorker: world.createWorker, whenSlow: world.whenSlow });
        const seen = observe(runner);
        const submitted = [];
        // Python mode the runner should use if a job does not say.
        let python = false;
        // Number of jobs submitted when stop() last stopped something, or
        // when clingo last failed and gave up the waiting job.
        let stopped = -1;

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
          // Every started job but the running one is done, in order.
          const running = runner.current === null ? 0 : 1;
          assert.equal(seen.done.length, seen.started.length - running);
          seen.done.forEach((d, i) => assert.equal(d.job, seen.started[i]));
          if (running) assert.equal(runner.current, seen.started.at(-1));
          // After a failure nothing runs or waits.
          if (runner.state === "error") {
            assert.equal(runner.current, null);
            assert.equal(runner.pending, null);
            stopped = submitted.length;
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
          } else if (a.kind === "stop") {
            if (runner.stop()) stopped = submitted.length;
          } else if (a.kind === "deliver" && world.queue.length > 0) {
            world.deliver(a.index % world.queue.length);
          } else if (a.kind === "time") {
            world.timePasses();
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
          if (submitted.length > 0 && stopped < submitted.length) {
            assert.equal(seen.started.at(-1), submitted.at(-1));
            assert.equal(seen.done.at(-1).job, submitted.at(-1));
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

test("stop ends a running job and keeps the runner usable", () => {
  const world = new World();
  const runner = new ClingoRunner({ createWorker: world.createWorker, whenSlow: world.whenSlow });
  const seen = observe(runner);
  assert.equal(runner.stop(), false);
  runner.run({ args: [], files: [file(false)] });
  // Start the worker and the run, but do not let it finish.
  while (!world.workers[0].sent.length) world.deliver(0);
  assert.equal(runner.state, "running");
  assert.equal(runner.stop(), true);
  assert.ok(world.workers[0].terminated);
  assert.equal(seen.done.at(-1).status, "stopped");
  world.drain();
  assert.equal(runner.state, "ready");
  runner.run({ args: [], files: [file(false)] });
  world.drain();
  assert.equal(seen.done.at(-1).status, "exit");
});
