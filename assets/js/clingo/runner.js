/**
 * Runs clingo in a Web Worker; shared by the playground and the guide.
 *
 * There are two workers: worker.js runs plain clingo compiled to
 * WebAssembly, pyworker.js runs clingo's Python package in Pyodide (much
 * slower to start, but supports Python scripts).
 *
 * A worker is used for exactly one run. After a run, it is thrown away and
 * a fresh one is started in the background, so every run starts from a
 * clean state and the next run does not have to wait for start-up.
 *
 * Messages between page and worker:
 *
 *     worker -> page  {type: "ready"}            script loaded
 *     page -> worker  {type: "init"}             load clingo
 *     worker -> page  {type: "init"}             clingo loaded
 *     page -> worker  {type: "run", files, args}
 *     worker -> page  {type: "stdout"|"stderr", value}
 *     worker -> page  {type: "exit"}             run finished
 *     worker -> page  {type: "error", value}     the worker is unusable
 *
 * Events emitted by ClingoRunner:
 *
 *     "state"   detail: "starting" | "slow" | "ready" | "running" | "error";
 *               "slow" means that starting takes unusually long, for
 *               example because a download stalls; a run then restarts it
 *     "start"   detail: the job passed to run(), just before it is sent
 *     "output"  detail: {stream: "stdout"|"stderr", text}
 *     "done"    detail: {job, status: "exit"|"stopped"|"crashed"}, once
 *               for every "start", before the next one
 */

import { needsPython } from "./tabs.js";

export const WORKER_URLS = {
  clingo: new URL("./worker.js", import.meta.url),
  python: new URL("./pyworker.js", import.meta.url),
};

/** After how many ms starting counts as slow; Python downloads a lot. */
export const SLOW_START = { clingo: 20000, python: 120000 };

const defaultCreateWorker = (python) =>
  python
    ? new Worker(WORKER_URLS.python, { type: "module" })
    : new Worker(WORKER_URLS.clingo);

const defaultWhenSlow = (callback, python) => {
  const timer = setTimeout(callback, python ? SLOW_START.python : SLOW_START.clingo);
  return () => clearTimeout(timer);
};

export class ClingoRunner extends EventTarget {
  /**
   * @param {object} [options]
   * @param {(python: boolean) => Worker} [options.createWorker] - Creates
   *   a worker; tests pass a fake here.
   * @param {(callback: () => void, python: boolean) => () => void}
   *   [options.whenSlow] - Calls back when a start takes long; returns a
   *   function that cancels it. Tests pass a fake here.
   */
  constructor({ createWorker = defaultCreateWorker, whenSlow = defaultWhenSlow } = {}) {
    super();
    this.createWorker = createWorker;
    this.whenSlow = whenSlow;
    this.cancelSlow = () => {};
    this.worker = null;
    this.workerPython = false;
    this.state = "error";
    this.python = false;
    this.pending = null;
    // The job sent to the worker and not finished yet.
    this.current = null;
  }

  /** Starts a worker in the background so that the first run is fast. */
  start() {
    if (this.worker === null || this.state === "error") {
      this.#spawn();
    }
  }

  /**
   * Chooses between the plain and the Python worker for following runs.
   *
   * Running and waiting jobs are not affected; the switch happens
   * afterwards.
   *
   * @param {boolean} enable
   */
  setPython(enable) {
    this.python = Boolean(enable);
    if (
      this.worker !== null &&
      this.pending === null &&
      this.state !== "running" &&
      this.workerPython !== this.python
    ) {
      this.#spawn();
    }
  }

  /**
   * Runs a job, cancelling a job that is still running.
   *
   * If several jobs are requested while the worker is starting, only the
   * last one runs.
   *
   * @param {object} job
   * @param {string[]} job.args - Command line arguments.
   * @param {{name: string, type: string, content: string}[]} job.files
   * @param {boolean} [job.python] - Use the Python worker; defaults to the
   *   last setting. Files containing Python always use it.
   */
  run(job) {
    const python = needsPython(job.files) || (job.python ?? this.python);
    this.python = python;
    this.pending = { job, python };
    if (
      this.worker === null ||
      this.workerPython !== python ||
      this.state === "running" ||
      this.state === "slow" ||
      this.state === "error"
    ) {
      this.#spawn();
    } else {
      this.#flush();
    }
  }

  /**
   * Stops the running job, or drops a job that waits for clingo to start.
   *
   * @returns {boolean} Whether there was something to stop.
   */
  stop() {
    if (this.current !== null) {
      this.#spawn();
      return true;
    }
    if (this.pending !== null) {
      this.pending = null;
      // A Python switch requested meanwhile can happen now.
      this.setPython(this.python);
      return true;
    }
    return false;
  }

  #finish(status) {
    const job = this.current;
    if (job === null) return;
    this.current = null;
    this.dispatchEvent(new CustomEvent("done", { detail: { job, status } }));
  }

  #setState(state) {
    this.state = state;
    this.dispatchEvent(new CustomEvent("state", { detail: state }));
  }

  #output(stream, text) {
    this.dispatchEvent(new CustomEvent("output", { detail: { stream, text } }));
  }

  #spawn() {
    this.worker?.terminate();
    // Replacing the worker stops the job running on it.
    this.#finish("stopped");
    const python = this.pending?.python ?? this.python;
    let worker;
    try {
      worker = this.createWorker(python);
    } catch (error) {
      this.worker = null;
      // The waiting job is given up: the user has to run again.
      this.pending = null;
      this.#output("stderr", `could not start clingo: ${error}`);
      this.#setState("error");
      return;
    }
    this.worker = worker;
    this.workerPython = python;
    this.#setState("starting");
    this.cancelSlow();
    this.cancelSlow = this.whenSlow(() => {
      if (this.worker === worker && this.state === "starting") this.#setState("slow");
    }, python);
    // Messages from a worker that has been replaced are ignored.
    worker.onmessage = (e) => this.worker === worker && this.#receive(e.data);
    worker.onerror = (e) => {
      if (this.worker !== worker) return;
      e.preventDefault?.();
      this.#fail(e.message || "unknown worker error");
    };
  }

  #fail(message) {
    this.cancelSlow();
    this.worker?.terminate();
    this.worker = null;
    // A job waiting for this start is given up: the user has to run again.
    this.pending = null;
    this.#output("stderr", `clingo crashed: ${message}`);
    this.#finish("crashed");
    this.#setState("error");
  }

  #receive(msg) {
    switch (msg?.type) {
      case "ready":
        this.worker.postMessage({ type: "init" });
        break;
      case "init":
        this.cancelSlow();
        this.#setState("ready");
        this.#flush();
        break;
      case "stdout":
      case "stderr":
        this.#output(msg.type, String(msg.value));
        break;
      case "exit":
        this.#finish("exit");
        this.#spawn();
        break;
      case "error":
        this.#fail(String(msg.value));
        break;
      default:
        console.warn("unexpected message from clingo worker", msg);
    }
  }

  #flush() {
    if (this.state !== "ready" || this.pending === null) return;
    const { job, python } = this.pending;
    if (python !== this.workerPython) {
      this.#spawn();
      return;
    }
    this.pending = null;
    this.current = job;
    this.#setState("running");
    this.dispatchEvent(new CustomEvent("start", { detail: job }));
    this.worker.postMessage({ type: "run", files: job.files, args: job.args });
  }
}
