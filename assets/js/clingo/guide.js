/**
 * Runnable code blocks in the clingo guide.
 *
 * Every element with class "clingo-code" becomes an Ace editor with a run
 * and a settings button; the output is shown below the block. A first line
 * "%%% OPTIONS: ..." sets the block's command line options.
 *
 * The blocks are meant for small programs, so there are only safety rails:
 * while a block runs, its run button stops it, and a run that prints too
 * much is stopped with a pointer to the online demo.
 *
 * Expects the global `ace` editor and the settings dialog from
 * _layouts/asciidoc.html.
 */

import { ansiToHtml } from "./ansi.js";
import { extractOptions, formatOptions, parseOptions } from "./options.js";
import { appendOption } from "./help.js";
import { createOptionsBrowser } from "./options-browser.js";
import { ClingoRunner } from "./runner.js";

const runner = new ClingoRunner();
const blocks = [];

/** A run is stopped after this many output lines. */
const MAX_LINES = 1000;
/** Longer lines are cut. */
const MAX_LINE_LENGTH = 2000;

/**
 * Clicks right after the run button switched between run and stop are
 * ignored, so that a double click or a click just as a run ends does not
 * stop or restart the program by accident.
 */
const SWITCH_PAUSE = 400;

const RUN_LABEL = "Run this program (Ctrl+Enter)";
const STOP_LABEL = "Stop the program";

const setLabel = (button, label) => {
  button.title = label;
  button.setAttribute("aria-label", label);
};

/** The dialog for editing a block's options; shared by all blocks. */
const settings = (() => {
  const dialog = document.getElementById("clingo-settings-modal");
  const input = document.getElementById("clingo-options-input");
  const saveButton = document.getElementById("clingo-settings-save");
  let current = null;

  // Clicking an option adds it to the field; options that need a value end
  // in "=" or a space, so the value can be typed right away.
  const browser = createOptionsBrowser({
    addTitle: "Add {} to the options",
    onAdd: (insert) => {
      input.value = appendOption(input.value, insert);
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    },
  });
  dialog.insertBefore(browser.element, saveButton.parentElement);

  saveButton.onclick = () => {
    if (current) current.options = parseOptions(input.value);
    dialog.close();
  };
  document.getElementById("clingo-settings-cancel").onclick = () => dialog.close();
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") saveButton.click();
  });
  // Escape closes the dialog by itself; afterwards the focus returns to
  // the button that opened it.
  dialog.addEventListener("close", () => {
    current = null;
  });

  return {
    open(block) {
      current = block;
      input.value = formatOptions(block.options);
      dialog.showModal();
      input.setSelectionRange(input.value.length, input.value.length);
      browser.show({ focus: false });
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
  setLabel(runButton, RUN_LABEL);

  const settingsButton = document.createElement("button");
  settingsButton.className = "clingo-settings-button";
  settingsButton.textContent = "⚙";
  setLabel(settingsButton, "Command line options");

  const output = document.createElement("div");
  output.className = "clingo-output";

  element.style.position = "relative";
  element.append(settingsButton, runButton);
  element.after(output);

  const block = { editor, options, runButton, output, switchedAt: -Infinity };
  const run = () => {
    runner.run({
      block,
      args: block.options,
      files: [{ name: "input.lp", type: "clingo", content: editor.getValue() }],
      // Use the faster plain clingo unless the program contains Python.
      python: false,
    });
    updateButtons();
  };
  // While this block runs (or waits to run), its button stops it.
  runButton.onclick = () => {
    if (performance.now() - block.switchedAt < SWITCH_PAUSE) return;
    if (!isBusy(block)) return run();
    runner.stop();
    updateButtons();
  };
  settingsButton.onclick = () => settings.open(block);
  element.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.ctrlKey) run();
  });
  return block;
};

// Output goes to the block whose job is running.
let target = null;
let lines = 0;

/** Whether the block's program runs or waits for clingo to start. */
const isBusy = (block) =>
  runner.current?.block === block || runner.pending?.job.block === block;

const note = (block, text) => {
  const p = document.createElement("em");
  p.textContent = text;
  block.output.append(p, "\n");
};

/** Replaces the block's output by a note. */
const noteInstead = (block, text) => {
  block.output.style.display = "block";
  block.output.textContent = "";
  note(block, text);
};

// The block that waited for clingo to start when the buttons were last
// updated.
let waitingBlock = null;

/** Shows each block's run button as run, waiting or stop. */
const updateButtons = () => {
  for (const block of blocks) {
    const running = runner.current?.block === block;
    const waiting = !running && runner.pending?.job.block === block;
    const busy = running || waiting;
    if (busy !== (block.runButton.title === STOP_LABEL)) block.switchedAt = performance.now();
    block.runButton.textContent = running ? "■" : waiting ? "" : "▶";
    block.runButton.classList.toggle("button--loading", waiting);
    setLabel(block.runButton, running || waiting ? STOP_LABEL : RUN_LABEL);
  }
  waitingBlock = runner.pending?.job.block ?? null;
};

runner.addEventListener("start", (e) => {
  target = e.detail.block;
  lines = 0;
  target.output.style.display = "block";
  target.output.textContent = "";
});
runner.addEventListener("output", (e) => {
  if (target === null) return;
  const text = e.detail.text
    .split("\n")
    .slice(0, MAX_LINES - lines)
    .map((line) =>
      line.length > MAX_LINE_LENGTH
        ? `${line.slice(0, MAX_LINE_LENGTH)} … (line cut)`
        : line,
    );
  lines += text.length;
  target.output.insertAdjacentHTML("beforeend", `${ansiToHtml(text.join("\n"))}\n`);
  if (lines >= MAX_LINES) {
    const block = target;
    runner.stop();
    note(block, `Stopped after ${MAX_LINES} lines of output. ` +
      "The online demo at potassco.org/clingo/run/ handles larger runs.");
  }
});
runner.addEventListener("done", (e) => {
  if (e.detail.status === "stopped" && lines < MAX_LINES) note(e.detail.job.block, "Stopped.");
  target = null;
});
runner.addEventListener("state", (e) => {
  // A run waits for a start that hangs: give the run up and say so below
  // its block. The block's button then shows ▶ again, and pressing it
  // starts clingo anew.
  const block = runner.pending?.job.block;
  if (e.detail === "slow" && block) {
    runner.stop();
    noteInstead(block, "Starting clingo takes unusually long; check your connection and press ▶ to try again.");
  }
  // The start failed, and the runner gave up the run that waited for it.
  if (e.detail === "error" && waitingBlock && !runner.pending) {
    noteInstead(waitingBlock, "clingo could not be started; check your connection and press ▶ to try again.");
  }
  updateButtons();
});

for (const element of document.querySelectorAll(".clingo-code")) {
  blocks.push(setupBlock(element));
}
if (blocks.length > 0) {
  runner.start();
}
