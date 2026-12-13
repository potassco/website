/**
 * Workspaces: a set of files plus extra clingo options, as stored in the
 * browser and in zip archives. Nothing here touches the page, so it can be
 * tested in Node.
 *
 *     {options: ["--out-assign=dl/2"],
 *      files: [{name: "instance.lp", type: "clingo", content: "..."}]}
 */

/**
 * The type of a file: names ending in ".py" are Python files, other names
 * with an extension are clingo files, and names without an extension keep
 * `fallback` (older workspaces have names like "Untitled").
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
    const name = uniqueName(String(file?.name ?? "").trim() || "untitled.lp", used);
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
 * one replaces its content.
 *
 * @param {{name: string, type: string, content: string}[]} files
 * @param {{name: string, content: string}[]} added
 * @returns {{name: string, type: string, content: string}[]} A new list.
 */
export const addFiles = (files, added) => {
  const result = files.map((f) => ({ ...f }));
  for (const { name, content } of added) {
    const existing = result.find((f) => f.name === name);
    if (existing) {
      existing.content = content;
    } else {
      result.push({ name, type: fileType(name), content });
    }
  }
  return result;
};
