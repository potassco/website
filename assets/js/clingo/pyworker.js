// Worker running clingo's Python package in Pyodide; see runner.js for the
// message protocol.

import { loadPyodide } from "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/pyodide.mjs";

// Update this when replacing the wheel in build/.
const WHEEL = "build/clingo-6.0.0-cp314-cp314-pyemscripten_2026_0_wasm32.whl";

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

let pyodide = null;

const send = (type, value) => postMessage({ type, value });

const init = async () => {
  pyodide = await loadPyodide();
  await pyodide.loadPackage("micropip");
  const micropip = pyodide.pyimport("micropip");
  await micropip.install(new URL(WHEEL, self.location.href).href);
  pyodide.setStdout({ batched: (text) => send("stdout", text) });
  pyodide.setStderr({ batched: (text) => send("stderr", text) });
  // Programs reading from stdin get end of file.
  pyodide.setStdin({ stdin: () => null });
  await pyodide.runPythonAsync(PRELUDE);
};

const run = ({ files, args }) => {
  const python = [];
  const clingoArgs = [];
  try {
    for (const file of files) {
      pyodide.FS.writeFile(file.name, file.content);
      if (file.type === "python") {
        python.push(file.name);
      } else {
        clingoArgs.push(file.name);
      }
    }
    clingoArgs.push(...args.map(String), "--out-color=yes");
    pyodide.globals.get("run_clingo_main")(
      pyodide.toPy(clingoArgs),
      pyodide.toPy(python),
    );
  } catch (error) {
    send("stderr", String(error));
  }
};

self.onmessage = async (e) => {
  const msg = e.data;
  switch (msg?.type) {
    case "init":
      try {
        await init();
        send("init");
      } catch (error) {
        send("error", `could not load clingo: ${error}`);
      }
      break;
    case "run":
      run(msg);
      send("exit");
      break;
    default:
      send("stderr", `unknown message: ${JSON.stringify(msg)}`);
  }
};

send("ready");
