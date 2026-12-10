/**
 * clingo's Python package in Pyodide, without anything worker-specific, so
 * that the same code runs in pyworker.js and in the Node tests.
 */

// Must match the "pyodide" version in package.json (a test checks this).
export const PYODIDE_VERSION = "314.0.8";

export const PYODIDE_URL = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/pyodide.mjs`;

// Update this when replacing the wheel in build/ (a test checks it exists).
export const WHEEL = "clingo-6.0.0-cp314-cp314-pyemscripten_2026_0_wasm32.whl";

const PRELUDE = `
from clingo.core import Library
from clingo.app import clingo_main
from clingo.script import enable_python

def run_clingo_main(args, python):
    with Library() as lib:
        enable_python(lib)
        for name in python:
            with open(name, "r") as hnd:
                compiled = compile(hnd.read(), name, "exec")
                exec(compiled, globals())
        clingo_main(lib, args)
`;

/**
 * Loads Pyodide and installs clingo.
 *
 * @param {object} options
 * @param {Function} options.loadPyodide - Pyodide's loader (from the CDN in
 *   the browser, from the npm package in Node).
 * @param {Uint8Array} options.wheel - Contents of the clingo wheel.
 * @param {(stream: "stdout"|"stderr", text: string) => void} options.output
 * @returns {Promise<{run: (files: object[], args: string[]) => void}>}
 */
export const createPyClingo = async ({ loadPyodide, wheel, output }) => {
  const pyodide = await loadPyodide();
  await pyodide.loadPackage("micropip");
  // Installing from the in-memory file system works the same in browsers
  // and Node, unlike URLs.
  const wheelPath = `/tmp/${WHEEL}`;
  pyodide.FS.writeFile(wheelPath, wheel);
  await pyodide.pyimport("micropip").install(`emfs:${wheelPath}`);
  pyodide.FS.unlink(wheelPath);

  pyodide.setStdout({ batched: (text) => output("stdout", text) });
  pyodide.setStderr({ batched: (text) => output("stderr", text) });
  // Programs reading from stdin get end of file.
  pyodide.setStdin({ stdin: () => null });
  await pyodide.runPythonAsync(PRELUDE);
  const runClingoMain = pyodide.globals.get("run_clingo_main");

  /**
   * Runs clingo; Python files are executed before, the others are passed
   * to clingo. Errors are reported on stderr.
   */
  const run = (files, args) => {
    const python = [];
    const clingoArgs = [];
    try {
      for (const file of files) {
        pyodide.FS.writeFile(file.name, file.content);
        (file.type === "python" ? python : clingoArgs).push(file.name);
      }
      clingoArgs.push(...args.map(String), "--out-color=yes");
      runClingoMain(pyodide.toPy(clingoArgs), pyodide.toPy(python));
    } catch (error) {
      output("stderr", String(error));
    }
  };

  return { run };
};
