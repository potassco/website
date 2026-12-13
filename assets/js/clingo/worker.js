// Worker running plain clingo compiled to WebAssembly; see runner.js for
// the message protocol.
//
// This is a classic (non-module) worker because the Emscripten build in
// build/clingo.js is a classic script loaded with importScripts.

importScripts("build/clingo.js", "output-batch.js");

let clingo = null;

const send = (type, value) => postMessage({ type, value });
const output = createOutputBatcher(send);

const init = async () => {
  clingo = await Module({
    print: (text) => output.write("stdout", text),
    printErr: (text) => output.write("stderr", text),
    locateFile: (path) => new URL(`build/${path}`, self.location.href).href,
  });
};

const run = ({ files, args }) => {
  const vec = new clingo.StringVec();
  try {
    for (const file of files) {
      clingo.FS.writeFile(file.name, file.content);
      vec.push_back(file.name);
    }
    for (const arg of args) {
      vec.push_back(String(arg));
    }
    vec.push_back("--out-color=yes");
    clingo.run_default(vec);
  } catch (error) {
    output.write("stderr", String(error));
  } finally {
    output.flush();
    vec.delete();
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
