/**
 * The online demo at /clingo/run/: several editor tabs, example programs,
 * workspaces saved in the browser, and controls for clingo's options.
 *
 * Expects the global `ace` editor and the markup of clingo/run.html.
 */

import { ansiToHtml } from "./ansi.js";
import { extractOptions, formatOptions, parseOptions } from "./options.js";
import { ClingoRunner } from "./runner.js";
import { sanitizeFileName, splitInput } from "./tabs.js";

const $ = (id) => document.getElementById(id);

const EDITOR_OPTIONS = { useSoftTabs: true, tabSize: 4 };

/**
 * The editor tabs. Each entry is {type, name, session, tabEl} where session
 * is an Ace edit session and tabEl the tab's <li>.
 */
class Tabs {
  constructor() {
    this.entries = [];
    this.active = null;
    this.options = [];

    this.list = $("tabs");
    this.editor = ace.edit("input");
    this.editor.setTheme("ace/theme/textmate");
    this.editor.$blockScrolling = Infinity;
    this.editor.setOptions({
      ...EDITOR_OPTIONS,
      minLines: 10,
      maxLines: Infinity,
      autoScrollEditorIntoView: true,
    });

    $("tab-add-clingo").onclick = () => this.create("clingo", "Untitled");
    $("tab-add-python").onclick = () => this.create("python", "Untitled");
  }

  /** The program text initially put into <pre id="input">. */
  initialContent() {
    return this.editor.getValue();
  }

  create(type, name, content = "") {
    type = type === "python" ? "python" : "clingo";
    const session = ace.createEditSession(content);
    session.$blockScrolling = Infinity;
    session.setOptions({ ...EDITOR_OPTIONS, mode: `ace/mode/${type}` });

    const tabEl = document.createElement("li");
    tabEl.className = "tab-item";
    tabEl.innerHTML = `
      <span class="tab-icon"></span>
      <span class="tab-name"></span>
      <button class="tab-close" title="Close">&#10005;</button>`;
    tabEl.querySelector(".tab-icon").textContent =
      type === "python" ? "🐍" : "🦉";
    tabEl.querySelector(".tab-name").textContent = name;

    const entry = { type, name, session, tabEl };
    tabEl.onclick = () => this.activate(entry);
    tabEl.ondblclick = () => this.rename(entry);
    tabEl.querySelector(".tab-close").onclick = (event) => {
      event.stopPropagation();
      this.close(entry);
    };

    this.list.appendChild(tabEl);
    this.entries.push(entry);
    this.activate(entry);
  }

  activate(entry) {
    this.active?.tabEl.classList.remove("active");
    entry.tabEl.classList.add("active");
    this.active = entry;
    this.editor.setSession(entry.session);
    this.editor.focus();
  }

  /** Lets the user edit a tab's name in place. */
  rename(entry) {
    const nameSpan = entry.tabEl.querySelector(".tab-name");
    const input = document.createElement("input");
    input.type = "text";
    input.value = entry.name;
    input.style.width = "80%";
    nameSpan.replaceChildren(input);
    input.focus();

    let done = false;
    const finish = (accept) => {
      if (done) return;
      done = true;
      if (accept && input.value.trim() !== "") {
        entry.name = input.value.trim();
      }
      nameSpan.textContent = entry.name;
      this.editor.focus();
    };
    input.onblur = () => finish(true);
    input.onclick = (e) => e.stopPropagation();
    input.ondblclick = (e) => e.stopPropagation();
    input.onkeydown = (e) => {
      if (e.key === "Enter") finish(true);
      if (e.key === "Escape") finish(false);
    };
  }

  close(entry) {
    entry.tabEl.remove();
    entry.session.destroy();
    this.entries = this.entries.filter((e) => e !== entry);
    if (this.active === entry) {
      this.active = null;
    }
    if (this.entries.length === 0) {
      this.options = [];
      this.create("clingo", "Untitled");
    } else if (this.active === null) {
      this.activate(this.entries.at(-1));
    }
  }

  clear() {
    for (const entry of this.entries) {
      entry.tabEl.remove();
      entry.session.destroy();
    }
    this.entries = [];
    this.active = null;
  }

  /** Replaces all tabs by the given ones. */
  load(tabs, options) {
    this.clear();
    this.options = options;
    for (const tab of tabs) {
      this.create(tab.type, tab.name, tab.content);
    }
    if (this.entries.length === 0) {
      this.create("clingo", "Untitled");
    }
  }

  /** Loads a program text with "%%% Tab:" and "%%% Options:" markers. */
  restore(text, defaultName) {
    const { options, text: program } = extractOptions(text);
    this.load(splitInput(program, defaultName), options);
  }

  /** The tabs as files for clingo, with unique, safe names. */
  files() {
    const used = new Set();
    return this.entries.map((entry) => ({
      name: sanitizeFileName(entry.name, used),
      type: entry.type,
      content: entry.session.getValue(),
    }));
  }

  serialize() {
    return JSON.stringify({
      options: this.options,
      tabs: this.entries.map(({ type, name, session }) => ({
        type,
        name,
        content: session.getValue(),
      })),
    });
  }

  deserialize(json) {
    const data = JSON.parse(json || "{}");
    const options = Array.isArray(data.options) ? data.options.map(String) : [];
    const tabs = (Array.isArray(data.tabs) ? data.tabs : []).map((tab) => ({
      type: tab?.type,
      name: String(tab?.name ?? "Untitled"),
      content: String(tab?.content ?? ""),
    }));
    this.load(tabs, options);
  }
}

/** Workspaces saved in localStorage under "workspace:<name>". */
const Storage = {
  PREFIX: "workspace:",
  list() {
    return Object.keys(localStorage)
      .filter((key) => key.startsWith(this.PREFIX))
      .map((key) => key.slice(this.PREFIX.length))
      .sort();
  },
  get(name) {
    return localStorage.getItem(this.PREFIX + name);
  },
  set(name, data) {
    localStorage.setItem(this.PREFIX + name, data);
  },
  remove(name) {
    localStorage.removeItem(this.PREFIX + name);
  },
};

const loadZipLib = async () => {
  if (window.JSZip) return;
  await new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js";
    script.integrity =
      "sha384-+mbV2IY1Zk/X1p/nWllGySJSUN8uMs+gUAN10Or95UBH0fpj6GfKgPmgC5EXieXG";
    script.crossOrigin = "anonymous";
    script.onload = resolve;
    script.onerror = () => reject(new Error("could not load JSZip"));
    document.head.appendChild(script);
  });
};

/** The workspace menu. */
class Workspaces {
  constructor(tabs) {
    this.tabs = tabs;
    this.active = null;

    this.list = $("workspace-list");
    this.saveButton = $("workspace-save");
    this.loadButton = $("workspace-load");
    this.deleteButton = $("workspace-delete");
    const menuButton = $("workspace-menu-btn");
    const dropdown = $("workspace-menu-dropdown");

    this.saveButton.onclick = () => this.save();
    this.loadButton.onclick = () => this.load();
    this.deleteButton.onclick = () => this.remove();
    $("workspace-saveas").onclick = () => this.saveAs();
    $("workspace-download").onclick = () => this.download();

    menuButton.onclick = () => {
      dropdown.style.display =
        dropdown.style.display === "none" ? "block" : "none";
    };
    document.addEventListener("click", (e) => {
      if (!menuButton.contains(e.target) && !dropdown.contains(e.target)) {
        dropdown.style.display = "none";
      }
    });

    this.update();
  }

  update() {
    const names = Storage.list();
    if (!names.includes(this.active)) {
      this.active = null;
    }
    this.list.replaceChildren(
      ...names.map((name) => {
        const item = document.createElement("div");
        item.textContent = name;
        item.className = "workspace-list-item";
        item.style.cursor = "pointer";
        item.classList.toggle("selected", name === this.active);
        item.onclick = (e) => {
          e.stopPropagation();
          this.active = name;
          this.update();
        };
        return item;
      }),
    );
    const none = this.active === null;
    this.loadButton.disabled = none;
    this.deleteButton.disabled = none;
    this.saveButton.disabled = none;
  }

  save() {
    if (this.active !== null) {
      Storage.set(this.active, this.tabs.serialize());
      this.update();
    }
  }

  saveAs() {
    const name = prompt("Enter new workspace name:");
    if (name) {
      this.active = name;
      Storage.set(name, this.tabs.serialize());
      this.update();
    }
  }

  load() {
    const data = this.active !== null ? Storage.get(this.active) : null;
    if (data) {
      try {
        this.tabs.deserialize(data);
      } catch (error) {
        alert(`Could not load workspace: ${error}`);
      }
    }
  }

  remove() {
    if (this.active !== null) {
      Storage.remove(this.active);
      this.active = null;
      this.update();
    }
  }

  /** Downloads all workspaces as a zip file with one folder each. */
  async download() {
    const names = Storage.list();
    if (names.length === 0) {
      alert("There are no saved workspaces.");
      return;
    }
    await loadZipLib();
    const zip = new window.JSZip();
    const folders = new Set();
    for (const name of names) {
      let tabs = [];
      try {
        tabs = JSON.parse(Storage.get(name) || "{}").tabs || [];
      } catch {
        // skip broken workspaces
      }
      const folder = zip.folder(sanitizeFileName(name, folders));
      const files = new Set();
      for (const tab of tabs) {
        folder.file(sanitizeFileName(String(tab.name), files), tab.content);
      }
    }
    const blob = await zip.generateAsync({ type: "blob" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "workspaces.zip";
    a.click();
    URL.revokeObjectURL(a.href);
  }
}

/** The option controls, the run button, and the output. */
class Controls {
  constructor() {
    this.args = {
      stats: $("stats"),
      profile: $("profile"),
      project: $("project"),
      reasoningMode: $("reasoning-mode"),
      logLevel: $("log-level"),
      mode: $("mode"),
      convert: $("convert"),
    };
    this.runButton = $("clingoRun");
    this.output = $("output");
    this.pythonSwitch = document.querySelector(
      '.language-switch input[type="checkbox"]',
    );
    this.examples = $("examples");
  }

  /** Command line arguments for the selected options. */
  buildArgs() {
    const { reasoningMode, mode, convert, logLevel, profile, stats, project } =
      this.args;
    const args = [];
    switch (reasoningMode.value) {
      case "brave":
        args.push("--opt-mode=optN", "--enum-mode=brave");
        break;
      case "cautious":
        args.push("--opt-mode=optN", "--enum-mode=cautious");
        break;
      case "enumerate":
        args.push("--opt-mode=optN", "0");
        break;
    }
    args.push("--mode", mode.value);
    args.push("--convert", convert.value);
    args.push("--log-level", logLevel.value);
    if (profile.value === "compact") args.push("--profile=compact");
    if (profile.value === "detailed") args.push("--profile");
    if (stats.checked) args.push("--stats");
    if (project.checked) args.push("--project");
    return args;
  }

  /** Whether the selected example needs Python. */
  exampleNeedsPython() {
    return (
      this.examples.selectedOptions[0]?.classList.contains("option-py") ??
      false
    );
  }

  hasExample(value) {
    return [...this.examples.options].some((o) => o.value === value);
  }

  setBusy(busy) {
    this.runButton.style.opacity = busy ? "60%" : "100%";
    this.runButton.classList.toggle("button--loading", busy);
  }
}

const tabs = new Tabs();
const workspaces = new Workspaces(tabs);
const controls = new Controls();
const runner = new ClingoRunner();

const run = () => {
  runner.run({
    args: [...tabs.options, ...controls.buildArgs()],
    files: tabs.files(),
  });
  // Files with Python switch the runner to Python.
  controls.pythonSwitch.checked = runner.python;
};

const editOptions = () => {
  const input = prompt(
    "Set advanced clingo options:",
    formatOptions(tabs.options),
  );
  if (input !== null) {
    tabs.options = parseOptions(input);
  }
};

const loadExample = async () => {
  const path = controls.examples.value;
  if (controls.exampleNeedsPython()) {
    controls.pythonSwitch.checked = true;
    runner.setPython(true);
  }
  const response = await fetch(`examples/${encodeURIComponent(path)}`);
  if (response.ok) {
    tabs.restore((await response.text()).trim(), path);
  }
};

runner.addEventListener("state", (e) =>
  controls.setBusy(e.detail !== "ready" && e.detail !== "error"),
);
runner.addEventListener("start", () => {
  controls.output.textContent = "";
});
runner.addEventListener("output", (e) => {
  controls.output.insertAdjacentHTML("beforeend", `${ansiToHtml(e.detail.text)}\n`);
});

controls.runButton.onclick = run;
controls.pythonSwitch.onchange = (e) => runner.setPython(e.target.checked);
controls.examples.onchange = loadExample;
$("options-edit").onclick = editOptions;
$("input").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.ctrlKey) run();
});

tabs.restore(tabs.initialContent(), "harry-and-sally.lp");
const example = new URLSearchParams(window.location.search).get("example");
if (example !== null && controls.hasExample(example)) {
  controls.examples.value = example;
  loadExample();
}
runner.start();

// For debugging in the browser console.
window.clingoPlayground = { tabs, workspaces, controls, runner };
