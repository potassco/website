/**
 * The online demo at /clingo/run/.
 *
 * A workspace is a set of files plus clingo's options: those chosen with
 * the controls and the additional ones, stored together as one command
 * line (see argsToSettings in options.js). The workspace
 * being edited is kept in the browser's local storage, so it survives a
 * reload; workspaces saved under a name are updated as they are edited.
 * Examples are loaded from clingo/run/examples/.
 *
 * Expects the global `ace` and the markup of clingo/run.html.
 */

import { ansiToHtml, stripAnsi } from "./ansi.js";
import { locate, parseDiagnostics } from "./diagnostics.js";
import { h } from "./dom.js";
import { Editor } from "./editor.js";
import { appendOption, matchesQuery, parseHelp } from "./help.js";
import {
  argsToSettings,
  extractOptions,
  formatOptions,
  parseOptions,
  settingsToArgs,
} from "./options.js";
import { ClingoRunner, WORKER_URLS } from "./runner.js";
import { packWorkspace, SHARE_KEY, sharedFromHash, unpackWorkspace } from "./share.js";
import { needsPython, sanitizeFileName, splitInput } from "./tabs.js";
import {
  addFiles,
  formatWorkspaceFile,
  isProgramFile,
  normalizeWorkspace,
  orderFiles,
  parseWorkspaceFile,
  WORKSPACE_FILE,
  zipEntryName,
} from "./workspace.js";

const $ = (id) => document.getElementById(id);

const DEFAULT_EXAMPLE = "harry-and-sally.lp";

// ---------------------------------------------------------------------------
// Storage

/**
 * Local storage: "workspace:<name>" holds a saved workspace as
 * {options, files}; "playground" holds the state of the page as
 * {source, dirty, workspace}. Older versions stored the settings in the
 * page state instead of the workspace.
 *
 * The browser's storage can be full or turned off; the demo then still
 * works, but forgets.
 */
const Store = {
  PREFIX: "workspace:",
  STATE: "playground",
  names() {
    try {
      return Object.keys(localStorage)
        .filter((key) => key.startsWith(this.PREFIX))
        .map((key) => key.slice(this.PREFIX.length))
        .sort((a, b) => a.localeCompare(b));
    } catch {
      return [];
    }
  },
  get(name) {
    try {
      const data = localStorage.getItem(this.PREFIX + name);
      return data === null ? null : normalizeWorkspace(JSON.parse(data));
    } catch {
      return null;
    }
  },
  /** Returns whether the workspace was stored. */
  set(name, workspace) {
    try {
      localStorage.setItem(this.PREFIX + name, JSON.stringify(workspace));
      return true;
    } catch {
      return false;
    }
  },
  remove(name) {
    try {
      localStorage.removeItem(this.PREFIX + name);
    } catch {
      // Nothing to remove without storage.
    }
  },
  state() {
    try {
      return JSON.parse(localStorage.getItem(this.STATE) ?? "null");
    } catch {
      return null;
    }
  },
  setState(state) {
    try {
      localStorage.setItem(this.STATE, JSON.stringify(state));
    } catch {
      // See above: the demo still works, but forgets.
    }
  },
};

// ---------------------------------------------------------------------------
// Dialogs

const dialog = $("pg-dialog");

/**
 * Asks the user something in a modal dialog.
 *
 * @param {string} message
 * @param {object} [options]
 * @param {string} [options.value] - Shows a text field with this value.
 * @param {string} [options.ok] - Label of the confirming button.
 * @returns {Promise<string|null>} The text entered ("" without text
 *   field), or null if cancelled.
 */
const ask = (message, { value, ok = "OK" } = {}) => {
  const input = $("pg-dialog-input");
  $("pg-dialog-message").textContent = message;
  $("pg-dialog-ok").textContent = ok;
  input.hidden = value === undefined;
  input.value = value ?? "";
  dialog.returnValue = "";
  dialog.showModal();
  if (value !== undefined) input.select();
  return new Promise((resolve) => {
    dialog.addEventListener(
      "close",
      () => resolve(dialog.returnValue === "ok" ? input.value.trim() : null),
      { once: true },
    );
  });
};

// ---------------------------------------------------------------------------
// Page elements

const workspaceSelect = $("pg-workspace");
const savedGroup = $("pg-saved");
const savedHint = $("pg-saved-hint");
const extraOptions = $("pg-extra-options");
const commandLine = $("pg-command");
const output = $("pg-output");
const statusText = $("pg-status");
const runButton = $("pg-run");
const stopButton = $("pg-stop");
const fileInput = $("pg-file-input");

const settingControls = {
  reasoningMode: $("pg-reasoning-mode"),
  mode: $("pg-mode"),
  convert: $("pg-convert"),
  logLevel: $("pg-log-level"),
  profile: $("pg-profile"),
  stats: $("pg-stats"),
  project: $("pg-project"),
};

const getSettings = () =>
  Object.fromEntries(
    Object.entries(settingControls).map(([key, el]) => [
      key,
      el.type === "checkbox" ? el.checked : el.value,
    ]),
  );

const setSettings = (settings) => {
  for (const [key, el] of Object.entries(settingControls)) {
    const value = settings?.[key];
    if (el.type === "checkbox") {
      el.checked = value === true;
    } else if ([...el.options].some((o) => o.value === value)) {
      el.value = value;
    }
  }
};

// ---------------------------------------------------------------------------
// The workspace being edited

const runner = new ClingoRunner();

/**
 * Where the workspace came from: {kind: "example"|"saved"|"new", name}.
 * Saved workspaces are updated as they are edited; the others are only
 * kept as the page state until another workspace is opened.
 */
let source = { kind: "new", name: "" };
// Whether an example or new workspace was changed since it was opened.
let dirty = false;
// The options from the "Additional options" field.
let extra = [];

const editor = new Editor(
  { editor: $("pg-editor"), tabs: $("pg-tabs") },
  {
    onChange: () => changed(),
    confirmRemove: async (name) =>
      (await ask(`Delete the file “${name}”?`, { ok: "Delete" })) !== null,
  },
);

/** Shows a workspace's options in the controls and the additional options. */
const setOptions = (args) => {
  const { settings, rest } = argsToSettings(args);
  setSettings(settings);
  extra = rest;
  extraOptions.value = formatOptions(extra);
};

const workspaceOptions = () => [...settingsToArgs(getSettings()), ...extra];
const workspace = () => ({ options: workspaceOptions(), files: editor.files() });

let saveTimer = null;
const save = () => {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (source.kind === "saved") Store.set(source.name, workspace());
  Store.setState({ source, dirty, workspace: workspace() });
};

/** Called after every change: updates the page and saves soon. */
const changed = ({ edited = true } = {}) => {
  if (edited && source.kind !== "saved") dirty = true;
  updateCommandLine();
  updateWorkspaceControls();
  // Start the right kind of clingo in the background.
  runner.setPython(needsPython(editor.files()));
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 300);
};

// Counts the workspaces opened, so that an example that takes long to load
// does not replace a workspace opened after it was chosen.
let opening = 0;

/** Shows a workspace in the editor. */
const open = (newSource, ws) => {
  opening++;
  // A run of the previous workspace must not write into this one.
  runner.stop();
  run = null;
  updateButtons();
  source = newSource;
  dirty = false;
  setOptions(ws.options);
  editor.load(ws.files);
  // Output of the last run belongs to the previous workspace.
  resetOutput();
  statusText.textContent = "";
  changed({ edited: false });
};

/** Asks before replacing unsaved changes; true if it is fine. */
const mayDiscard = async () =>
  !dirty ||
  (await ask(
    "Your changes to this workspace are not saved. Discard them? " +
      "(Use “Save as…” to keep them.)",
    { ok: "Discard changes" },
  )) !== null;

const exampleTitle = (file) =>
  [...workspaceSelect.querySelectorAll("option")].find((o) => o.value === `example:${file}`)
    ?.textContent.trim() ?? file;

const openExample = async (file) => {
  const id = ++opening;
  let loaded;
  try {
    const response = await fetch(`examples/${encodeURIComponent(file)}`);
    if (!response.ok) throw new Error(response.status);
    loaded = await response.text();
  } catch (error) {
    statusText.textContent = `Could not load the example (${error.message ?? error}).`;
    return;
  }
  // Another workspace was opened while this one was loading.
  if (id !== opening) return;
  const { options: exampleOptions, text } = extractOptions(loaded.trim());
  open({ kind: "example", name: file }, {
    options: exampleOptions,
    files: splitInput(text, file),
  });
};

// ---------------------------------------------------------------------------
// Workspace controls

const updateWorkspaceControls = () => {
  const names = Store.names();
  savedGroup.replaceChildren(
    ...names.map((name) => h("option", { value: `saved:${name}` }, name)),
  );
  savedGroup.hidden = names.length === 0;
  const current = $("pg-current");
  current.hidden = source.kind !== "new";
  workspaceSelect.value =
    source.kind === "new" ? "current" : `${source.kind}:${source.name}`;
  $("pg-delete").disabled = source.kind !== "saved";
  $("pg-revert").hidden = !(source.kind === "example" && dirty);
  savedHint.textContent =
    source.kind === "saved"
      ? "Changes are saved in this browser."
      : dirty
        ? "Not saved yet."
        : "";
};

workspaceSelect.addEventListener("change", async () => {
  const value = workspaceSelect.value;
  if (!(await mayDiscard())) {
    updateWorkspaceControls();
    return;
  }
  save();
  const [kind, ...rest] = value.split(":");
  const name = rest.join(":");
  if (kind === "example") {
    await openExample(name);
  } else if (kind === "saved") {
    const ws = Store.get(name);
    if (ws) open({ kind: "saved", name }, ws);
  }
  updateWorkspaceControls();
});

$("pg-new").addEventListener("click", async () => {
  if (!(await mayDiscard())) return;
  save();
  open({ kind: "new", name: "" }, { options: [], files: [] });
});

$("pg-save-as").addEventListener("click", async () => {
  const suggestion =
    source.kind === "saved"
      ? `${source.name} (copy)`
      : source.kind === "example"
        ? exampleTitle(source.name)
        : "";
  const name = await ask("Save this workspace in your browser as:", {
    value: suggestion,
    ok: "Save",
  });
  if (!name) return;
  if (
    Store.names().includes(name) &&
    (await ask(`Replace the saved workspace “${name}”?`, { ok: "Replace" })) === null
  ) {
    return;
  }
  if (!Store.set(name, workspace())) {
    statusText.textContent = "Could not save: the browser’s storage is full or turned off.";
    return;
  }
  source = { kind: "saved", name };
  dirty = false;
  save();
  updateWorkspaceControls();
});

$("pg-revert").addEventListener("click", async () => {
  if (source.kind !== "example") return;
  const answer = await ask("Discard your changes and load the example again?", { ok: "Revert" });
  if (answer !== null) await openExample(source.name);
});

$("pg-delete").addEventListener("click", async () => {
  if (source.kind !== "saved") return;
  const { name } = source;
  if ((await ask(`Delete the saved workspace “${name}”?`, { ok: "Delete" })) === null) {
    return;
  }
  Store.remove(name);
  // The files stay in the editor, so a mistake can be undone with Save as.
  source = { kind: "new", name: "" };
  dirty = true;
  save();
  updateWorkspaceControls();
});

extraOptions.addEventListener("input", () => {
  extra = parseOptions(extraOptions.value);
  changed();
});

// ---------------------------------------------------------------------------
// Browsing clingo's options

const optionsDialog = $("pg-options-dialog");
const optionsSearch = $("pg-options-search");
const optionsList = $("pg-options-list");
const optionsLevel = $("pg-options-level");

/**
 * Runs `clingo --help=<level>` in a worker of its own, so that a running
 * program is not disturbed; resolves to the parsed sections. Level 1 lists
 * the common options, 2 more, and 3 all of them.
 */
const helpPromises = new Map();
const loadHelp = (level) => {
  if (!helpPromises.has(level)) helpPromises.set(level, runHelp(level));
  return helpPromises.get(level);
};
const runHelp = (level) =>
  new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_URLS.clingo);
    const lines = [];
    worker.onmessage = ({ data }) => {
      if (data.type === "ready") worker.postMessage({ type: "init" });
      else if (data.type === "init") worker.postMessage({ type: "run", files: [], args: [`--help=${level}`] });
      else if (data.type === "stdout") lines.push(data.value);
      else if (data.type === "exit" || data.type === "error") {
        worker.terminate();
        const sections = parseHelp(lines.join("\n"));
        if (sections.length > 0) resolve(sections);
        else {
          helpPromises.delete(level);
          reject(new Error(data.value ?? "no options found"));
        }
      }
    };
    worker.onerror = () => {
      worker.terminate();
      helpPromises.delete(level);
      reject(new Error("could not start clingo"));
    };
  });

const addOption = (insert) => {
  extraOptions.value = appendOption(extraOptions.value, insert);
  extraOptions.dispatchEvent(new Event("input"));
  optionsDialog.close();
  // Options that need a value end in "=" or a space: type it right away.
  extraOptions.focus();
  extraOptions.setSelectionRange(extraOptions.value.length, extraOptions.value.length);
};

const optionRow = (option) =>
  h(
    "div",
    { class: "pg-option" },
    h(
      "button",
      {
        type: "button",
        class: "pg-option-add",
        title: `Add ${option.insert.trim()} to the additional options`,
        onclick: () => addOption(option.insert),
      },
      h("span", { class: "pg-option-syntax" }, option.syntax),
      h("span", { class: "pg-option-summary" }, option.summary),
    ),
    option.details
      ? h("details", {}, h("summary", {}, "Details"), h("pre", {}, option.details))
      : null,
  );

const showOptions = (sections) => {
  const query = optionsSearch.value.trim();
  const parts = [];
  for (const section of sections) {
    const rows = section.options.filter((o) => matchesQuery(o, query)).map(optionRow);
    if (rows.length > 0) parts.push(h("h3", {}, section.name), ...rows);
  }
  optionsList.replaceChildren(
    ...(parts.length > 0
      ? parts
      : [
          h(
            "p",
            { class: "pg-options-message" },
            optionsLevel.value === "3"
              ? "No option matches your search."
              : "No option matches your search here; choose “all options” to search all of them.",
          ),
        ]),
  );
};

const refreshOptions = async () => {
  const level = optionsLevel.value;
  if (!helpPromises.has(level)) {
    optionsList.replaceChildren(h("p", { class: "pg-options-message" }, "Loading clingo’s options…"));
  }
  try {
    const sections = await loadHelp(level);
    // Ignore answers for a level that is no longer selected.
    if (level === optionsLevel.value) showOptions(sections);
  } catch (error) {
    optionsList.replaceChildren(
      h("p", { class: "pg-options-message" }, `Could not load the options: ${error.message ?? error}`),
    );
  }
};

$("pg-browse-options").addEventListener("click", () => {
  optionsDialog.showModal();
  optionsSearch.focus();
  optionsSearch.select();
  optionsClear.hidden = optionsSearch.value === "";
  refreshOptions();
});
const optionsClear = $("pg-options-clear");
optionsSearch.addEventListener("input", () => {
  optionsClear.hidden = optionsSearch.value === "";
  refreshOptions();
});
optionsClear.addEventListener("click", () => {
  optionsSearch.value = "";
  optionsClear.hidden = true;
  optionsSearch.focus();
  refreshOptions();
});
optionsLevel.addEventListener("change", refreshOptions);
// Enter adds the first match, so searching and adding needs no mouse.
optionsSearch.addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  optionsList.querySelector(".pg-option-add")?.click();
});

for (const el of Object.values(settingControls)) {
  // Saved with the workspace, but not worth asking before switching away.
  el.addEventListener("change", () => changed({ edited: false }));
}

// ---------------------------------------------------------------------------
// Files: new, upload, download

$("pg-new-file").addEventListener("click", () => editor.newFile());

let JSZipPromise = null;
const loadJSZip = () =>
  (JSZipPromise ??= new Promise((resolve, reject) => {
    const script = h("script", {
      src: "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js",
      integrity: "sha384-+mbV2IY1Zk/X1p/nWllGySJSUN8uMs+gUAN10Or95UBH0fpj6GfKgPmgC5EXieXG",
      crossorigin: "anonymous",
    });
    script.onload = () => resolve(window.JSZip);
    script.onerror = () => {
      JSZipPromise = null;
      reject(new Error("could not load JSZip"));
    };
    document.head.append(script);
  }));

/**
 * Reads uploaded files; zip archives contribute the files they contain.
 * Only .lp and .py files are kept, plus the description of a workspace
 * file (see WORKSPACE_FILE); the names of the others are returned as
 * skipped.
 */
const readUploads = async (list) => {
  const files = [];
  const skipped = [];
  let meta = { files: null, options: null };
  const take = async (name, read) => {
    if (isProgramFile(name)) files.push({ name, content: await read() });
    else if (name === WORKSPACE_FILE) meta = parseWorkspaceFile(await read());
    else skipped.push(name);
  };
  for (const file of list) {
    if (/\.zip$/i.test(file.name)) {
      const JSZip = await loadJSZip();
      const zip = await JSZip.loadAsync(file);
      for (const entry of Object.values(zip.files)) {
        const name = entry.dir ? null : zipEntryName(entry.name);
        if (name) await take(name, () => entry.async("string"));
      }
    } else {
      await take(file.name, () => file.text());
    }
  }
  return { files: meta.files ? orderFiles(files, meta.files) : files, skipped, options: meta.options };
};

const upload = async (list) => {
  try {
    const { files, skipped, options } = await readUploads(list);
    if (skipped.length > 0) {
      statusText.textContent = `Skipped ${skipped.join(", ")}: only .lp and .py files can be added.`;
    }
    if (options !== null) {
      setOptions(options);
      changed();
    }
    if (files.length === 0) return;
    // An untouched empty workspace is replaced instead of extended.
    const current = editor.files();
    const empty = current.length === 1 && current[0].content.trim() === "";
    if (empty) {
      editor.load(addFiles([], files));
      changed();
    } else {
      editor.addFiles(addFiles([], files));
    }
  } catch (error) {
    statusText.textContent = `Could not read the files: ${error.message ?? error}`;
  }
};

$("pg-upload").addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => {
  upload([...fileInput.files]);
  fileInput.value = "";
});

const dropZone = $("pg-editor-panel");
dropZone.addEventListener("dragover", (e) => {
  if (![...e.dataTransfer.types].includes("Files")) return;
  e.preventDefault();
  dropZone.classList.add("pg-dropping");
});
dropZone.addEventListener("dragleave", (e) => {
  if (!dropZone.contains(e.relatedTarget)) dropZone.classList.remove("pg-dropping");
});
dropZone.addEventListener("drop", (e) => {
  if (e.dataTransfer.files.length === 0) return;
  e.preventDefault();
  dropZone.classList.remove("pg-dropping");
  upload([...e.dataTransfer.files]);
});

$("pg-download").addEventListener("click", async () => {
  try {
    const JSZip = await loadJSZip();
    const zip = new JSZip();
    const used = new Set();
    for (const file of editor.files()) {
      zip.file(sanitizeFileName(file.name, used), file.content);
    }
    zip.file(WORKSPACE_FILE, formatWorkspaceFile({ files: [...used], options: workspaceOptions() }));
    const blob = await zip.generateAsync({ type: "blob" });
    const title =
      source.kind === "saved"
        ? source.name
        : source.kind === "example"
          ? source.name.replace(/\.lp$/, "")
          : "workspace";
    const a = h("a", {
      href: URL.createObjectURL(blob),
      download: `${sanitizeFileName(title, new Set())}.zip`,
    });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  } catch (error) {
    statusText.textContent = `Could not create the download: ${error.message ?? error}`;
  }
});

// ---------------------------------------------------------------------------
// Share links

// Links longer than this may be cut by mail programs and chats.
const LONG_LINK = 8000;

$("pg-share").addEventListener("click", async () => {
  try {
    const url = new URL(window.location.href);
    url.search = "";
    url.hash = `${SHARE_KEY}=${await packWorkspace(workspace())}`;
    const link = url.href;
    const note =
      link.length > LONG_LINK
        ? " The link is long; some mail programs and chats may cut it, so a zip download may work better."
        : "";
    const answer = await ask(
      `Anyone with this link can open a copy of this workspace, with its files and options. ` +
        `The workspace is stored in the link itself, not on a server.${note}`,
      { value: link, ok: "Copy link" },
    );
    if (answer === null) return;
    await navigator.clipboard.writeText(link);
    statusText.textContent = "Link copied.";
  } catch (error) {
    statusText.textContent = `Could not create the link: ${error.message ?? error}`;
  }
});

/** Opens the workspace in the page's link, if it has one. */
const openShared = async () => {
  const packed = sharedFromHash(window.location.hash);
  if (packed === null) return;
  // Reloading the page should not open the shared workspace again.
  history.replaceState(null, "", window.location.pathname + window.location.search);
  let ws;
  try {
    ws = await unpackWorkspace(packed);
  } catch {
    statusText.textContent = "The link does not contain a valid workspace; it may have been cut.";
    return;
  }
  if (!(await mayDiscard())) return;
  save();
  open({ kind: "new", name: "" }, ws);
  // Not saved yet: keeping it needs Save as.
  dirty = true;
  save();
  updateWorkspaceControls();
  statusText.textContent = "Opened a shared workspace. Use “Save as…” to keep it in this browser.";
};
window.addEventListener("hashchange", openShared);

// ---------------------------------------------------------------------------
// Running

const args = () => workspaceOptions();

function updateCommandLine() {
  const names = editor.runFiles().files.map((f) => f.name);
  commandLine.textContent = formatOptions(["clingo", ...names, ...args()]);
}

// The files of the current run and the messages clingo printed on stderr.
let run = null;
// Locations linked in the output, indexed by the link's data-loc.
let links = [];

const STATUS = {
  starting: () =>
    runner.python
      ? "Starting clingo with Python… The first start downloads Python and can take a while."
      : "Starting clingo…",
  slow: () =>
    `Starting clingo${runner.python ? " with Python" : ""} takes unusually long; ` +
    "check your connection and press Run to try again.",
  running: () => "Running…",
  error: () => "clingo could not be started; press Run to try again.",
};

/** Shows on the Run and Stop buttons whether a job is running or waiting. */
function updateButtons() {
  const busy = runner.current !== null || runner.pending !== null;
  runButton.classList.toggle("pg-busy", busy);
  stopButton.disabled = !busy;
}

const startRun = () => {
  const { files, entryOf } = editor.runFiles();
  run = { files, entryOf, stderr: [], started: performance.now() };
  editor.clearMessages();
  runner.run({ args: args(), files });
  statusText.textContent = runner.state === "running" ? STATUS.running() : STATUS.starting();
  updateButtons();
};

runner.addEventListener("state", (e) => {
  const state = e.detail;
  // Keep the result of the last run visible while the next worker starts.
  if (
    state === "running" ||
    state === "error" ||
    ((state === "starting" || state === "slow") && runner.pending)
  ) {
    statusText.textContent = STATUS[state]();
  }
  updateButtons();
});

// Long output, like the models of a big search, would make the page slow:
// only the first lines are shown, and the user decides whether to see more
// ("Show more"), to follow the latest lines ("Skip to the end"), or, once
// the run is over, to see everything ("Show all", e.g. for a profile).
const OUTPUT_CHUNK = 200;
// Lines kept that are not shown yet; earlier ones are dropped, so the end
// of the output (the result and statistics) is always kept. This also
// bounds what "Show all" shows.
const OUTPUT_KEEP = 200000;
// How often the latest lines are redrawn while following, in ms.
const FOLLOW_INTERVAL = 250;
const moreBar = $("pg-output-more");
// Lines received, lines that may be shown, the lines shown (except while
// following), the lines waiting, and how many waiting lines were dropped.
let total = 0;
let allowed = OUTPUT_CHUNK;
let shownLines = [];
let waiting = [];
let dropped = 0;
// Whether a run is going on.
let running = false;
// Whether only the latest lines are shown, updated as they arrive.
let following = false;
let followTimer = null;
let moreScheduled = false;

const resetOutput = () => {
  output.replaceChildren();
  links = [];
  rests = [];
  total = 0;
  allowed = OUTPUT_CHUNK;
  shownLines = [];
  waiting = [];
  dropped = 0;
  following = false;
  clearTimeout(followTimer);
  followTimer = null;
  updateMoreBar();
};

// Longer lines, like a model with many atoms, are cut; the rest is shown
// when the marker at the cut is clicked.
const LINE_LIMIT = 2000;
// The cut parts of the lines shown, indexed by the marker's data-rest.
let rests = [];

const lineHtml = (line, names) => {
  let html;
  if (line.length > LINE_LIMIT) {
    // Cut the plain text: a cut could split a color code.
    const plain = stripAnsi(line);
    if (plain.length > LINE_LIMIT) {
      rests.push(plain.slice(LINE_LIMIT));
      const more = plain.length - LINE_LIMIT;
      html =
        ansiToHtml(plain.slice(0, LINE_LIMIT)) +
        `<button type="button" class="pg-output-rest" data-rest="${rests.length - 1}" title="Show the whole line">` +
        `… ${more.toLocaleString("en")} more character${more === 1 ? "" : "s"}</button>`;
    }
  }
  html ??= ansiToHtml(line);
  const loc = locate(stripAnsi(line), names);
  if (loc === null) return html;
  links.push(loc);
  return `<a href="#" class="pg-loc" data-loc="${links.length - 1}" title="Show in editor">${html}</a>`;
};

const runNames = () => run?.files.map((f) => f.name) ?? [];

const linesHtml = (lines) => {
  const names = runNames();
  return lines.length > 0 ? `${lines.map((l) => lineHtml(l, names)).join("\n")}\n` : "";
};

const skippedNote = (count) =>
  count > 0
    ? `<span class="pg-output-skipped">… ${count.toLocaleString("en")} line${count === 1 ? "" : "s"} not shown …</span>\n`
    : "";

const showLines = (lines) => {
  output.insertAdjacentHTML("beforeend", linesHtml(lines));
  shownLines = shownLines.concat(lines);
};

/** Shows waiting lines; the ones dropped meanwhile are noted. */
const showWaiting = (count) => {
  output.insertAdjacentHTML("beforeend", skippedNote(dropped));
  dropped = 0;
  showLines(waiting.splice(0, count));
};

/** Redraws the output as the latest lines, below a note on the others. */
const showLatest = () => {
  followTimer = null;
  const latest = waiting.slice(-OUTPUT_CHUNK);
  links = [];
  rests = [];
  output.innerHTML = skippedNote(total - latest.length) + linesHtml(latest);
  output.scrollTop = output.scrollHeight;
  updateMoreBar();
};

function updateMoreBar() {
  moreScheduled = false;
  const notShown = following
    ? total - Math.min(waiting.length, OUTPUT_CHUNK)
    : waiting.length + dropped;
  moreBar.hidden = notShown === 0 || (following && running);
  $("pg-output-more-text").textContent = `${notShown.toLocaleString("en")} ${
    following ? "earlier" : "more"
  } line${notShown === 1 ? "" : "s"} not shown.`;
  $("pg-output-next").hidden = following;
  $("pg-output-end").hidden = following;
  // Showing everything only once nothing more arrives keeps it bounded.
  $("pg-output-all").hidden = running;
}

$("pg-output-next").addEventListener("click", () => {
  allowed = shownLines.length + OUTPUT_CHUNK;
  showWaiting(OUTPUT_CHUNK);
  updateMoreBar();
});

$("pg-output-end").addEventListener("click", () => {
  following = true;
  showLatest();
});

$("pg-output-all").addEventListener("click", () => {
  if (waiting.length > OUTPUT_KEEP) {
    dropped += waiting.length - OUTPUT_KEEP;
    waiting = waiting.slice(-OUTPUT_KEEP);
  }
  links = [];
  rests = [];
  output.innerHTML = linesHtml(shownLines) + skippedNote(dropped) + linesHtml(waiting);
  shownLines = shownLines.concat(waiting);
  waiting = [];
  dropped = 0;
  following = false;
  allowed = Infinity;
  updateMoreBar();
});

runner.addEventListener("start", () => {
  running = true;
  // The time shown at the end should not include waiting for clingo to start.
  if (run) run.started = performance.now();
  resetOutput();
});

runner.addEventListener("output", (e) => {
  const { stream, text } = e.detail;
  if (stream === "stderr") run?.stderr.push(text);
  for (const line of text.split("\n")) {
    total++;
    if (!following && waiting.length === 0 && shownLines.length < allowed) {
      showLines([line]);
    } else {
      waiting.push(line);
      // Drop in large batches: removing from the front of an array moves
      // all the other lines, so doing it often would keep the page busy.
      if (waiting.length > 2 * OUTPUT_KEEP) {
        dropped += waiting.length - OUTPUT_KEEP;
        waiting.splice(0, waiting.length - OUTPUT_KEEP);
      }
      if (following) {
        followTimer ??= setTimeout(showLatest, FOLLOW_INTERVAL);
      } else if (!moreScheduled) {
        moreScheduled = true;
        requestAnimationFrame(updateMoreBar);
      }
    }
  }
});

runner.addEventListener("done", (e) => {
  const { status } = e.detail;
  running = false;
  // Show the very last lines right away.
  clearTimeout(followTimer);
  if (following) showLatest();
  else updateMoreBar();
  const seconds = ((performance.now() - (run?.started ?? 0)) / 1000).toFixed(2);
  statusText.textContent = {
    exit: `Finished after ${seconds} s.`,
    stopped: "Stopped.",
    crashed: "clingo crashed.",
  }[status];
  if (run) {
    const names = run.files.map((f) => f.name);
    const messages = parseDiagnostics(stripAnsi(run.stderr.join("\n")), names)
      .map((m) => ({ ...m, entry: run.entryOf(m.file) }))
      .filter((m) => m.entry !== null);
    editor.showMessages(messages);
    const errors = messages.filter((m) => m.severity === "error").length;
    if (messages.length > 0) {
      statusText.textContent += ` ${messages.length} message${messages.length === 1 ? "" : "s"}` +
        `${errors ? ` (${errors} error${errors === 1 ? "" : "s"})` : ""} marked in the editor.`;
    }
  }
  updateButtons();
});

output.addEventListener("click", (e) => {
  const rest = e.target.closest(".pg-output-rest");
  if (rest) {
    e.preventDefault();
    rest.replaceWith(rests[Number(rest.dataset.rest)] ?? "");
    return;
  }
  const link = e.target.closest(".pg-loc");
  if (!link || !run) return;
  e.preventDefault();
  const loc = links[Number(link.dataset.loc)];
  const entry = loc && run.entryOf(loc.file);
  if (entry && editor.entries.includes(entry)) editor.goTo(entry, loc.line, loc.column);
});

runButton.addEventListener("click", startRun);
stopButton.addEventListener("click", () => {
  if (runner.stop()) statusText.textContent = "Stopped.";
  updateButtons();
});
editor.addShortcut("Ctrl-Enter", "Command-Enter", startRun);
document.addEventListener("keydown", (e) => {
  // Not behind an open dialog (a question or the list of options).
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !document.querySelector("dialog[open]")) {
    e.preventDefault();
    startRun();
  }
});
window.addEventListener("pagehide", save);

// ---------------------------------------------------------------------------
// Start

const start = async () => {
  const example = new URLSearchParams(window.location.search).get("example");
  const state = Store.state();
  const isExample = (file) =>
    [...workspaceSelect.options].some((o) => o.value === `example:${file}`);

  // The example named in the link, if any; it is opened further down.
  const linked = example !== null && isExample(example);

  if (state?.workspace) {
    const savedSource = state.source ?? {};
    const ws = normalizeWorkspace(state.workspace);
    if (savedSource.kind === "saved" && Store.get(savedSource.name)) {
      open({ kind: "saved", name: savedSource.name }, Store.get(savedSource.name));
    } else {
      const kind = savedSource.kind === "example" && isExample(savedSource.name) ? "example" : "new";
      open({ kind, name: kind === "example" ? savedSource.name : "" }, ws);
      dirty = state.dirty === true;
      updateWorkspaceControls();
    }
    // Older versions kept the settings apart from the workspace.
    if (state.settings) {
      setSettings(state.settings);
      changed({ edited: false });
    }
  } else if (!linked) {
    await openExample(DEFAULT_EXAMPLE);
  }
  if (linked) {
    // Reloading the page should keep the user's edits instead of opening
    // the example again.
    history.replaceState(null, "", window.location.pathname + window.location.hash);
    if (await mayDiscard()) {
      save();
      await openExample(example);
    }
  }
  await openShared();
  // The guide links here with #options to show the list of options.
  if (window.location.hash === "#options") {
    history.replaceState(null, "", window.location.pathname + window.location.search);
    document.querySelector(".pg-more").open = true;
    $("pg-browse-options").click();
  }
  runner.start();
};

start();

// For debugging in the browser console.
window.clingoPlayground = { editor, runner, Store };
