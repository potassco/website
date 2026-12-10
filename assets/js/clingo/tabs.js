/**
 * Programs consisting of several files ("tabs") stored in one text.
 *
 * A text is split into tabs at lines of the form "%%% Tab: <name>". A tab
 * whose content is wrapped in "#script(python)" ... "#end." is a Python
 * tab; the wrapper is removed.
 *
 *     %%% Tab: instance.lp
 *     edge(1,2).
 *     %%% Tab: propagator.py
 *     #script(python)
 *     print("hello")
 *     #end.
 */

const TAB_LINE = /^%%% Tab:(.*)$/gm;
const SCRIPT_BEGIN = /^#script\s*\(\s*python\s*\)/;
const SCRIPT_ANYWHERE = /#script\s*\(\s*python\s*\)/;

const makeTab = (name, content) => {
  const lines = content.trim().split("\n");
  if (
    lines.length >= 2 &&
    SCRIPT_BEGIN.test(lines[0]) &&
    lines[lines.length - 1].startsWith("#end.")
  ) {
    return { type: "python", name, content: lines.slice(1, -1).join("\n") };
  }
  return { type: "clingo", name, content: lines.join("\n") };
};

/**
 * Splits a text into tabs.
 *
 * Text before the first tab marker becomes a tab called `defaultName`,
 * unless it is only whitespace.
 *
 * @param {string} value - The text.
 * @param {string} defaultName - Name for text without a tab marker.
 * @returns {{type: "clingo"|"python", name: string, content: string}[]}
 */
export const splitInput = (value, defaultName) => {
  const tabs = [];
  // Name of the tab being read; null before the first marker.
  let name = null;
  let start = 0;
  for (const match of value.matchAll(TAB_LINE)) {
    const content = value.slice(start, match.index);
    if (name !== null || content.trim() !== "") {
      tabs.push(makeTab(name ?? defaultName, content));
    }
    name = match[1].trim() || "Untitled";
    start = match.index + match[0].length;
  }
  tabs.push(makeTab(name ?? defaultName, value.slice(start)));
  return tabs;
};

/**
 * Turns tabs back into a single text; the inverse of splitInput.
 *
 * @param {{type: string, name: string, content: string}[]} tabs
 * @returns {string}
 */
export const joinTabs = (tabs) =>
  tabs
    .map(
      ({ type, name, content }) =>
        `%%% Tab: ${name}\n` +
        (type === "python" ? `#script(python)\n${content}\n#end.` : content),
    )
    .join("\n");

const splitExtension = (filename) => {
  const idx = filename.lastIndexOf(".");
  return idx <= 0
    ? [filename, ""]
    : [filename.slice(0, idx), filename.slice(idx)];
};

/**
 * Turns a tab name into a safe file name that is not in `used` yet, and
 * adds it to `used`.
 *
 * The result only contains letters, digits, "_", "-", and "."; it does not
 * start with "-" (clingo would read it as an option) and is never empty,
 * "." or "..".
 *
 * @param {string} name - The tab name.
 * @param {Set<string>} used - File names taken so far.
 * @returns {string}
 */
export const sanitizeFileName = (name, used) => {
  let base = name.replace(/[^a-zA-Z0-9_\-.]/g, "_").slice(0, 100);
  if (!/[a-zA-Z0-9_]/.test(base)) {
    base = "untitled" + base.replace(/[^.]/g, "").slice(0, 1);
  }
  if (base.startsWith("-")) {
    base = "_" + base;
  }
  const [stem, ext] = splitExtension(base);
  let unique = base;
  for (let counter = 1; used.has(unique); counter++) {
    unique = `${stem}_${counter}${ext}`;
  }
  used.add(unique);
  return unique;
};

/**
 * Whether running these files needs clingo with Python support.
 *
 * @param {{type: string, content: string}[]} files
 * @returns {boolean}
 */
export const needsPython = (files) =>
  files.some(
    (file) => file.type === "python" || SCRIPT_ANYWHERE.test(file.content),
  );
