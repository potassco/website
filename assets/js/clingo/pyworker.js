// Worker running clingo's Python package in Pyodide; see runner.js for the
// message protocol and pyclingo.js for the actual work.

import "./output-batch.js";
import { createPyClingo, PYODIDE_URL, WHEEL } from "./pyclingo.js";

let clingo = null;

const send = (type, value) => postMessage({ type, value });
const output = self.createOutputBatcher(send);

const init = async () => {
  const { loadPyodide } = await import(PYODIDE_URL);
  const response = await fetch(new URL(`build/${WHEEL}`, self.location.href));
  if (!response.ok) {
    throw new Error(`${response.status} while loading ${WHEEL}`);
  }
  clingo = await createPyClingo({
    loadPyodide,
    wheel: new Uint8Array(await response.arrayBuffer()),
    output: output.write,
  });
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
      clingo.run(msg.files, msg.args);
      output.flush();
      send("exit");
      break;
    default:
      send("stderr", `unknown message: ${JSON.stringify(msg)}`);
  }
};

send("ready");
