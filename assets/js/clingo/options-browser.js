/**
 * A searchable list of clingo's options, built from `clingo --help`.
 *
 * Used by the online demo and by the guide's option dialog: the page puts
 * `browser.element` where the list should go, calls `browser.show()` when
 * it becomes visible, and decides with `onAdd` what clicking an option does.
 * The styles are in assets/css/clingo-options.css.
 */

import { h } from "./dom.js";
import { matchesName, matchesQuery, parseHelp } from "./help.js";
import { WORKER_URLS } from "./runner.js";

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

/**
 * @param {object} options
 * @param {(insert: string) => void} options.onAdd - Called with the text to
 *   add, such as "--models " or "--opt-mode=".
 * @param {string} options.addTitle - Tooltip of an option, where "{}" stands
 *   for the option, for example "Add {} to the options".
 */
export const createOptionsBrowser = ({ onAdd, addTitle }) => {
  const search = h("input", {
    type: "search",
    spellcheck: "false",
    autocomplete: "off",
    placeholder: "Search, for example: models, heuristic, --const",
    "aria-label": "Search options",
  });
  const clear = h(
    "button",
    { type: "button", class: "clingo-options-clear", title: "Clear the search", "aria-label": "Clear the search", hidden: true },
    "×",
  );
  const level = h(
    "select",
    { "aria-label": "How many options to list" },
    h("option", { value: "1", selected: true }, "basic options"),
    h("option", { value: "2" }, "more options"),
    h("option", { value: "3" }, "all options"),
  );
  const list = h("div", { class: "clingo-options-list" });
  const message = (text) => list.replaceChildren(h("p", { class: "clingo-options-message" }, text));

  const row = (option) =>
    h(
      "div",
      { class: matchesName(option, search.value) ? "clingo-option clingo-option--name" : "clingo-option" },
      h(
        "button",
        {
          type: "button",
          class: "clingo-option-add",
          title: addTitle.replace("{}", option.insert.trim()),
          onclick: () => onAdd(option.insert),
        },
        h("span", { class: "clingo-option-syntax" }, option.syntax),
        h("span", { class: "clingo-option-summary" }, option.summary),
      ),
      option.details
        ? h("details", {}, h("summary", {}, "Details"), h("pre", {}, option.details))
        : null,
    );

  const showSections = (sections) => {
    const query = search.value.trim();
    const parts = [];
    for (const section of sections) {
      const found = section.options.filter((o) => matchesQuery(o, query));
      // Options whose name matches come first.
      const rows = [
        ...found.filter((o) => matchesName(o, query)),
        ...found.filter((o) => !matchesName(o, query)),
      ].map(row);
      if (rows.length > 0) parts.push(h("h3", {}, section.name), ...rows);
    }
    if (parts.length > 0) list.replaceChildren(...parts);
    else if (level.value === "3") message("No option matches your search.");
    else message("No option matches your search here; choose “all options” to search all of them.");
  };

  const refresh = async () => {
    clear.hidden = search.value === "";
    const chosen = level.value;
    if (!helpPromises.has(chosen)) message("Loading clingo’s options…");
    try {
      const sections = await loadHelp(chosen);
      // Ignore answers for a level that is no longer selected.
      if (chosen === level.value) showSections(sections);
    } catch (error) {
      message(`Could not load the options: ${error.message ?? error}`);
    }
  };

  search.addEventListener("input", refresh);
  level.addEventListener("change", refresh);
  clear.addEventListener("click", () => {
    search.value = "";
    search.focus();
    refresh();
  });
  // Enter adds the best match, so searching and adding needs no mouse: the
  // first option whose name matches, or else the first one listed. Without
  // a search there is no best match, so Enter does nothing.
  search.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (search.value.trim() === "") return;
    (
      list.querySelector(".clingo-option--name .clingo-option-add") ??
      list.querySelector(".clingo-option-add")
    )?.click();
  });

  const element = h(
    "div",
    { class: "clingo-options" },
    h(
      "div",
      { class: "clingo-options-bar" },
      h("div", { class: "clingo-options-search" }, search, clear),
      h("label", { title: "How many of clingo's options to list, like clingo --help=1, 2, or 3" }, "Show ", level),
    ),
    list,
  );

  return {
    element,
    /** Fills the list; call it when the list becomes visible. */
    show({ focus = true } = {}) {
      if (focus) {
        search.focus();
        search.select();
      }
      refresh();
    },
  };
};
