/**
 * The demo's editor: one Ace editor with a tab for every file.
 *
 * Expects the global `ace`. File names are unique; the type of a file
 * (clingo or Python) follows its extension.
 */

import { h } from "./dom.js";
import { sanitizeFileName } from "./tabs.js";
import { fileName, fileType, uniqueName } from "./workspace.js";

const EDITOR_OPTIONS = { useSoftTabs: true, tabSize: 4 };

// Ace's gutter icon for each message severity.
const ANNOTATION = { error: "error", warning: "warning", info: "info" };

export class Editor {
  /**
   * @param {object} elements
   * @param {HTMLElement} elements.editor - Element to put Ace into.
   * @param {HTMLElement} elements.tabs - The tab list.
   * @param {object} callbacks
   * @param {() => void} callbacks.onChange - A file was edited, added,
   *   renamed, or removed.
   * @param {(name: string) => Promise<boolean>} callbacks.confirmRemove
   */
  constructor({ editor, tabs }, { onChange, confirmRemove }) {
    this.tabList = tabs;
    this.onChange = onChange;
    this.confirmRemove = confirmRemove;
    /**
     * The files. `marks` are the messages of the last run shown in the
     * file: {id, range, text} with the marker id and a range that moves
     * along when the text is edited.
     *
     * @type {{name: string, type: string, session: object, tab: HTMLElement, marks: object[]}[]}
     */
    this.entries = [];
    this.active = null;
    // The file whose tab is being dragged.
    this.dragged = null;
    this.Range = ace.require("ace/range").Range;

    this.ace = ace.edit(editor);
    this.ace.setTheme("ace/theme/textmate");
    this.ace.setOptions({
      ...EDITOR_OPTIONS,
      minLines: 12,
      maxLines: 30,
      autoScrollEditorIntoView: true,
      showPrintMargin: false,
    });
    // Show a message when the mouse is over the text it is about.
    this.ace.on("mousemove", (e) => {
      const pos = e.getDocumentPosition();
      const mark = this.active?.marks.find((m) => m.range.contains(pos.row, pos.column));
      this.ace.container.title = mark?.text ?? "";
    });
    // Start with an empty file, so that there is always one to type into,
    // even if no workspace can be loaded.
    this.load([]);
  }

  /** Adds a keyboard shortcut, e.g. ("Ctrl-Enter", "Command-Enter"). */
  addShortcut(win, mac, exec) {
    this.ace.commands.addCommand({ name: win, bindKey: { win, mac }, exec });
  }

  /** Replaces all files. */
  load(files) {
    const old = this.entries;
    this.entries = [];
    for (const entry of old) entry.tab.remove();
    for (const file of files) this.#add(file);
    if (this.entries.length === 0) this.#add({ name: "untitled.lp", content: "" });
    // Switch to the new session before destroying the one Ace shows.
    this.activate(this.entries[0]);
    for (const entry of old) entry.session.destroy();
  }

  /** The files as {name, type, content}, in tab order. */
  files() {
    return this.entries.map(({ name, type, session }) => ({
      name,
      type,
      content: session.getValue(),
    }));
  }

  /**
   * The files for running clingo, with safe file names, and a function
   * mapping those names back to the editor's files.
   */
  runFiles() {
    const used = new Set();
    const byName = new Map();
    const files = this.entries.map((entry) => {
      const name = sanitizeFileName(entry.name, used);
      byName.set(name, entry);
      return { name, type: entry.type, content: entry.session.getValue() };
    });
    return { files, entryOf: (name) => byName.get(name) ?? null };
  }

  /** Adds or replaces files; returns the last one. */
  addFiles(files) {
    let last = null;
    for (const file of files) {
      last = this.entries.find((e) => e.name === file.name);
      if (last) {
        last.session.setValue(file.content);
      } else {
        last = this.#add(file);
      }
    }
    if (last) this.activate(last);
    this.onChange();
    return last;
  }

  /** Creates an empty clingo file and lets the user name it. */
  newFile() {
    const entry = this.#add({
      name: uniqueName("untitled.lp", this.entries.map((e) => e.name)),
      content: "",
    });
    this.activate(entry);
    this.onChange();
    this.rename(entry);
  }

  #add({ name, type, content }) {
    const session = ace.createEditSession(content);
    const entry = { name, type: fileType(name, type), session, tab: null, marks: [] };
    session.setOptions({ ...EDITOR_OPTIONS, mode: `ace/mode/${entry.type}` });
    // Messages of the last run stay until the next run; Ace moves the
    // gutter icons along with edits, and the marked ranges are anchored.
    session.on("change", () => {
      // The anchors are updated after this listener runs.
      if (entry.marks.length > 0) queueMicrotask(() => this.#syncAnnotations(entry));
      this.onChange();
    });

    entry.tab = h(
      "div",
      {
        class: "pg-tab",
        role: "tab",
        tabindex: "-1",
        title: "Double-click or press F2 to rename; drag or press Shift+←/→ to move",
        draggable: "true",
        onclick: () => this.activate(entry),
        ondblclick: () => this.rename(entry),
        onkeydown: (e) => this.#tabKey(e, entry),
        ondragstart: (e) => {
          this.dragged = entry;
          e.dataTransfer.effectAllowed = "move";
          // Firefox only starts dragging when some data is set. It is not
          // plain text, so that a tab dropped on the program or on a text
          // field is not inserted there as its name.
          e.dataTransfer.setData("application/x-clingo-tab", entry.name);
        },
        ondragover: (e) => {
          if (this.dragged === null) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          const after = this.#dropsAfter(e, entry);
          entry.tab.classList.toggle("pg-tab--drop-before", !after);
          entry.tab.classList.toggle("pg-tab--drop-after", after);
        },
        ondragleave: () => entry.tab.classList.remove("pg-tab--drop-before", "pg-tab--drop-after"),
        ondrop: (e) => {
          if (this.dragged === null) return;
          e.preventDefault();
          const after = this.#dropsAfter(e, entry);
          const dragged = this.dragged;
          // Index among the other tabs, where the dragged one goes.
          const others = this.entries.filter((x) => x !== dragged);
          this.#move(dragged, others.indexOf(entry) + (after ? 1 : 0));
        },
        ondragend: () => {
          this.dragged = null;
          for (const x of this.entries) x.tab.classList.remove("pg-tab--drop-before", "pg-tab--drop-after");
        },
      },
      h("span", { class: "pg-tab-name" }, name),
      h(
        "button",
        {
          type: "button",
          class: "pg-tab-close",
          title: "Delete file",
          "aria-label": `Delete ${name}`,
          onclick: (e) => {
            e.stopPropagation();
            this.remove(entry);
          },
        },
        "×",
      ),
    );
    this.tabList.append(entry.tab);
    this.entries.push(entry);
    return entry;
  }

  /** Whether a drop on a tab puts the dragged tab after it. */
  #dropsAfter(event, entry) {
    const box = entry.tab.getBoundingClientRect();
    return event.clientX > box.left + box.width / 2;
  }

  /** Moves a file to position `index` among the files, in its tab too. */
  #move(entry, index) {
    const others = this.entries.filter((x) => x !== entry);
    const i = Math.max(0, Math.min(index, others.length));
    others.splice(i, 0, entry);
    if (others.every((x, j) => x === this.entries[j])) return;
    this.entries = others;
    this.tabList.replaceChildren(...this.entries.map((x) => x.tab));
    this.onChange();
  }

  #tabKey(event, entry) {
    const i = this.entries.indexOf(entry);
    if (event.shiftKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      this.#move(entry, i + (event.key === "ArrowRight" ? 1 : -1));
      entry.tab.focus();
      event.preventDefault();
      return;
    }
    const go = (j) => {
      const next = this.entries[(j + this.entries.length) % this.entries.length];
      this.activate(next, false);
      next.tab.focus();
    };
    if (event.key === "ArrowRight") go(i + 1);
    else if (event.key === "ArrowLeft") go(i - 1);
    else if (event.key === "F2") this.rename(entry);
    else if (event.key === "Delete") this.remove(entry);
    else return;
    event.preventDefault();
  }

  activate(entry, focusEditor = true) {
    for (const e of this.entries) {
      const selected = e === entry;
      e.tab.classList.toggle("pg-tab--active", selected);
      e.tab.setAttribute("aria-selected", String(selected));
      e.tab.tabIndex = selected ? 0 : -1;
    }
    this.active = entry;
    this.ace.setSession(entry.session);
    if (focusEditor) this.ace.focus();
  }

  /** Lets the user edit a file's name in its tab. */
  rename(entry) {
    const label = entry.tab.querySelector(".pg-tab-name");
    const input = h("input", {
      class: "pg-tab-input",
      value: entry.name,
      "aria-label": "File name",
      spellcheck: "false",
      size: String(Math.max(entry.name.length, 8)),
    });
    label.replaceChildren(input);
    // Otherwise selecting text in the field with the mouse drags the tab.
    entry.tab.draggable = false;
    input.focus();
    // Select the name without the extension, like file managers do.
    const dot = entry.name.lastIndexOf(".");
    input.setSelectionRange(0, dot > 0 ? dot : entry.name.length);

    let done = false;
    // `toEditor`: go on typing in the editor, as after Enter or Escape.
    // Not when the user clicked or tabbed elsewhere: the focus stays there.
    const finish = (accept, toEditor) => {
      if (done) return;
      done = true;
      // Only .lp and .py files make sense: keep the type if the new name
      // has no such extension.
      const typed = input.value.trim();
      const name = typed === "" ? entry.name : fileName(typed, entry.type);
      if (accept && name !== entry.name) {
        const others = this.entries.filter((e) => e !== entry).map((e) => e.name);
        entry.name = uniqueName(name, others);
        entry.type = fileType(entry.name, entry.type);
        entry.session.setMode(`ace/mode/${entry.type}`);
        entry.tab.querySelector(".pg-tab-close").setAttribute("aria-label", `Delete ${entry.name}`);
        this.onChange();
      }
      label.textContent = entry.name;
      entry.tab.draggable = true;
      if (toEditor) this.ace.focus();
    };
    input.addEventListener("blur", () => finish(true, false));
    input.addEventListener("click", (e) => e.stopPropagation());
    input.addEventListener("dblclick", (e) => e.stopPropagation());
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") finish(true, true);
      if (e.key === "Escape") finish(false, true);
    });
  }

  /** Deletes a file, asking first unless it is empty. */
  async remove(entry) {
    if (entry.session.getValue().trim() !== "" && !(await this.confirmRemove(entry.name))) {
      return;
    }
    const i = this.entries.indexOf(entry);
    entry.tab.remove();
    entry.session.destroy();
    this.entries.splice(i, 1);
    if (this.entries.length === 0) {
      this.#add({ name: "untitled.lp", content: "" });
    }
    if (this.active === entry || this.entries.length === 1) {
      this.activate(this.entries[Math.min(i, this.entries.length - 1)]);
    }
    this.onChange();
  }

  /** Shows the cursor at a position (lines and columns counted from 1). */
  goTo(entry, line, column = 1) {
    this.activate(entry);
    this.ace.gotoLine(line, Math.max(column - 1, 0), true);
  }

  /**
   * Shows messages from a run in the gutter and underlines their ranges.
   *
   * @param {{entry: object, line: number, column: number, endLine: number,
   *   endColumn: number, severity: string, message: string}[]} messages
   */
  showMessages(messages) {
    this.clearMessages();
    for (const entry of this.entries) {
      const own = messages.filter((m) => m.entry === entry);
      for (const m of own) {
        const whole = m.endLine === m.line && m.endColumn <= m.column;
        const range = new this.Range(
          m.line - 1,
          whole ? 0 : m.column - 1,
          m.endLine - 1,
          whole ? Infinity : m.endColumn - 1,
        );
        const doc = entry.session.getDocument();
        range.start = doc.createAnchor(range.start);
        range.end = doc.createAnchor(range.end);
        const id = entry.session.addMarker(
          range,
          `pg-mark pg-mark--${ANNOTATION[m.severity] ?? "info"}`,
          whole ? "fullLine" : "text",
        );
        entry.marks.push({ id, range, text: m.message, type: ANNOTATION[m.severity] ?? "info" });
      }
      this.#syncAnnotations(entry);
    }
  }

  /** Puts the gutter icons where the (anchored) marked ranges are now. */
  #syncAnnotations(entry) {
    entry.session.setAnnotations(
      entry.marks.map(({ range, text, type }) => ({
        row: range.start.row,
        column: range.start.column,
        text,
        type,
      })),
    );
  }

  clearMessages() {
    for (const entry of this.entries) this.#clearMarks(entry);
  }

  #clearMarks(entry) {
    if (entry.marks.length === 0 && entry.session.getAnnotations().length === 0) return;
    for (const { id, range } of entry.marks) {
      entry.session.removeMarker(id);
      range.start.detach();
      range.end.detach();
    }
    entry.marks = [];
    entry.session.clearAnnotations();
  }
}
