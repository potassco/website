/**
 * Workspaces: a set of files plus extra clingo options, as stored in the
 * browser and in zip archives. Nothing here touches the page, so it can be
 * tested in Node.
 *
 *     {options: ["--out-assign=dl/2"],
 *      files: [{name: "instance.lp", type: "clingo", content: "..."}]}
 */

import { formatOptions, parseOptions } from "./options.js";

/**
 * Whether a file name has one of the extensions the demo works with:
 * ".lp" for clingo programs and ".py" for Python code.
 *
 * @param {string} name
 * @returns {boolean}
 */
export const isProgramFile = (name) => /.\.(lp|py)$/is.test(name);

/**
 * Turns a name into a valid file name ending in ".lp" or ".py". Another
 * extension is replaced and a missing one added, both by the one for
 * `type` (older workspaces have names like "Untitled").
 *
 * @param {string} name
 * @param {string} [type] - "python" or "clingo".
 * @returns {string}
 */
export const fileName = (name, type = "clingo") => {
  const base = name.replace(/^[\s.]+/, "").trimEnd();
  if (isProgramFile(base)) return base.slice(0, -3) + base.slice(-3).toLowerCase();
  const dot = base.lastIndexOf(".");
  const stem = (dot > 0 ? base.slice(0, dot) : base) || "untitled";
  return stem + (type === "python" ? ".py" : ".lp");
};

/**
 * The type of a file: names ending in ".py" are Python files, other names
 * with an extension are clingo files, and names without an extension keep
 * `fallback`.
 *
 * @param {string} name
 * @param {string} [fallback]
 * @returns {"clingo"|"python"}
 */
export const fileType = (name, fallback = "clingo") => {
  const ext = /\.([^./\\]+)$/.exec(name)?.[1]?.toLowerCase();
  if (ext === undefined) return fallback === "python" ? "python" : "clingo";
  return ext === "py" ? "python" : "clingo";
};

/**
 * A name based on `name` that is not in `used`: "a.lp", "a-2.lp", ...
 *
 * @param {string} name
 * @param {Iterable<string>} used
 * @returns {string}
 */
export const uniqueName = (name, used) => {
  const taken = new Set(used);
  const dot = name.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  let candidate = name;
  for (let i = 2; taken.has(candidate); i++) candidate = `${stem}-${i}${ext}`;
  return candidate;
};

/**
 * Turns stored data into a valid workspace, accepting both the current
 * format and the older one with "tabs" instead of "files".
 *
 * @param {unknown} data - Parsed JSON.
 * @returns {{options: string[], files: {name: string, type: string,
 *   content: string}[]}}
 */
export const normalizeWorkspace = (data) => {
  const options = Array.isArray(data?.options) ? data.options.map(String) : [];
  const list = data?.files ?? data?.tabs;
  const used = new Set();
  const files = (Array.isArray(list) ? list : []).map((file) => {
    const name = uniqueName(fileName(String(file?.name ?? ""), file?.type), used);
    used.add(name);
    return {
      name,
      type: fileType(name, file?.type),
      content: String(file?.content ?? ""),
    };
  });
  return { options, files };
};

/**
 * The file name for an entry of an uploaded zip archive, or null for
 * folders and entries that are not the user's files (hidden files, macOS
 * metadata).
 *
 * @param {string} path - Path inside the archive.
 * @returns {string|null}
 */
export const zipEntryName = (path) => {
  const parts = path.split(/[/\\]/);
  const name = parts.at(-1);
  if (name === "" || parts.some((p) => p.startsWith(".") || p === "__MACOSX")) {
    return null;
  }
  return name;
};

/**
 * Adds files to a workspace's files; a file with the name of an existing
 * one replaces its content. Names without ".lp" or ".py" get ".lp".
 *
 * @param {{name: string, type: string, content: string}[]} files
 * @param {{name: string, content: string}[]} added
 * @returns {{name: string, type: string, content: string}[]} A new list.
 */
export const addFiles = (files, added) => {
  const result = files.map((f) => ({ ...f }));
  for (const file of added) {
    const name = fileName(file.name);
    const { content } = file;
    const existing = result.find((f) => f.name === name);
    if (existing) {
      existing.content = content;
    } else {
      result.push({ name, type: fileType(name), content });
    }
  }
  return result;
};

/**
 * The file in a downloaded zip archive that describes the workspace, so
 * that uploading the archive restores it. It is meant to be easy to read:
 *
 *     files: instance.lp encoding.lp
 *     options: --opt-mode=optN 0 --stats
 *
 * "files" gives the order of the files (the order of the tabs, which is
 * also the order clingo reads them in) and "options" the command line.
 * Lines starting with "#" and unknown keys are ignored.
 */
export const WORKSPACE_FILE = "workspace.txt";

/**
 * @param {{files: string[], options: string[]}} meta
 * @returns {string}
 */
export const formatWorkspaceFile = ({ files, options }) =>
  `files: ${formatOptions(files)}\noptions: ${formatOptions(options)}\n`;

/**
 * @param {string} text
 * @returns {{files: string[]|null, options: string[]|null}} null for
 *   keys that are missing.
 */
export const parseWorkspaceFile = (text) => {
  const meta = { files: null, options: null };
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(files|options)\s*:(.*)$/i.exec(line);
    if (match) meta[match[1].toLowerCase()] = parseOptions(match[2]);
  }
  return meta;
};

/**
 * Sorts files into the order given by names; files not named keep their
 * order and come last.
 *
 * @template {{name: string}} T
 * @param {T[]} files
 * @param {string[]} names
 * @returns {T[]}
 */
export const orderFiles = (files, names) => {
  const rank = (file) => {
    const i = names.indexOf(file.name);
    return i < 0 ? names.length : i;
  };
  return [...files].sort((a, b) => rank(a) - rank(b));
};
