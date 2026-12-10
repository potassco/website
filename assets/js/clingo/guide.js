/**
 * Runnable code blocks in the clingo guide.
 *
 * Every element with class "clingo-code" becomes an Ace editor with a run
 * and a settings button; the output is shown below the block. A first line
 * "%%% OPTIONS: ..." sets the block's command line options.
 *
 * Expects the global `ace` editor and the settings dialog from
 * _layouts/asciidoc.html.
 */

import { ansiToHtml } from "./ansi.js";
import { extractOptions, formatOptions, parseOptions } from "./options.js";
import { ClingoRunner } from "./runner.js";

const runner = new ClingoRunner();
const blocks = [];

/** The dialog for editing a block's options; shared by all blocks. */
const settings = (() => {
  const modal = document.getElementById("clingo-settings-modal");
  const input = document.getElementById("clingo-options-input");
  const saveButton = document.getElementById("clingo-settings-save");
  const cancelButton = document.getElementById("clingo-settings-cancel");
  let current = null;

  const close = () => {
    modal.style.display = "none";
    document.body.style.overflow = "";
    current = null;
  };
  saveButton.onclick = () => {
    if (current) current.options = parseOptions(input.value);
    close();
  };
  cancelButton.onclick = close;
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") saveButton.click();
    if (e.key === "Escape") close();
  });

  return {
    open(block) {
      current = block;
      input.value = formatOptions(block.options);
      modal.style.display = "flex";
      document.body.style.overflow = "hidden";
      input.focus();
    },
  };
})();

const setupBlock = (element) => {
  const editor = ace.edit(element);
  editor.setTheme("ace/theme/textmate");
  editor.$blockScrolling = Infinity;
  editor.setOptions({
    useSoftTabs: true,
    tabSize: 4,
    minLines: 1,
    maxLines: Infinity,
    autoScrollEditorIntoView: true,
    mode: "ace/mode/clingo",
  });
  const session = editor.getSession();
  const { options, text } = extractOptions(session.getValue().trim());
  session.setValue(text.trim());

  const runButton = document.createElement("button");
  runButton.className = "clingo-run-button";
  runButton.textContent = "▶";

  const settingsButton = document.createElement("button");
  settingsButton.className = "clingo-settings-button";
  settingsButton.textContent = "⚙";

  const output = document.createElement("div");
  output.className = "clingo-output";

  element.style.position = "relative";
  element.append(settingsButton, runButton);
  element.after(output);

  const block = { editor, options, runButton, output };
  const run = () =>
    runner.run({
      block,
      args: block.options,
      files: [{ name: "input.lp", type: "clingo", content: editor.getValue() }],
      // Use the faster plain clingo unless the program contains Python.
      python: false,
    });
  runButton.onclick = run;
  settingsButton.onclick = () => settings.open(block);
  element.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.ctrlKey) run();
  });
  return block;
};

// Output goes to the block whose job is running.
let target = null;
runner.addEventListener("start", (e) => {
  target = e.detail.block;
  target.output.style.display = "block";
  target.output.textContent = "";
});
runner.addEventListener("output", (e) => {
  target?.output.insertAdjacentHTML(
    "beforeend",
    `${ansiToHtml(e.detail.text)}\n`,
  );
});
runner.addEventListener("state", (e) => {
  const busy = e.detail !== "ready" && e.detail !== "error";
  for (const { runButton } of blocks) {
    runButton.style.opacity = busy ? "60%" : "100%";
    runButton.classList.toggle("button--loading", busy);
  }
});

for (const element of document.querySelectorAll(".clingo-code")) {
  blocks.push(setupBlock(element));
}
if (blocks.length > 0) {
  runner.start();
}
