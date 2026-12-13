/**
 * clingo's command line options, read from the output of `clingo --help=3`
 * so that the list always matches the clingo build the page runs. Nothing
 * here touches the page, so it can be tested in Node.
 *
 * The help text looks like this:
 *
 *     Clasp.Solving Options:
 *
 *       --opt-mode=<mode>               : Configure optimization algorithm
 *           <mode  >: <arg {opt|enum|optN|ignore}>[,<bound>...]
 *             opt   : Find optimal model
 *       -c,--const <id>=<term>          : Replace term occurrences of <id> ...
 */

// Options that make no sense in the browser: they write files, need
// threads (not available in WebAssembly here), only print information about
// the program itself, or are set by the page.
const HIDDEN = new Set([
  "--help",
  "--version",
  "--out-color",
  "--hcc-out",
  "--fast-exit",
  "--parallel-mode",
]);
const HIDDEN_PREFIXES = ["--lemma-"];

// The groups most users need come first.
const SECTION_ORDER = ["Solving", "Grounder", "Basic", "Search", "ASP"];

/**
 * What to put on the command line for an option, given its syntax in the
 * help. Options that need a value end in "=" (or a space for options like
 * `--const <id>=<term>`), so the user can type the value right after it.
 *
 * @param {string} syntax - e.g. "-s,--stats[=<n>[,<t>]]"
 * @returns {{name: string, insert: string}} e.g. {name: "--stats",
 *   insert: "--stats"}
 */
export const optionInsert = (syntax) => {
  const plain = syntax.replace("--[no-]", "--");
  const head = /^[^\s=[<|]*/.exec(plain)[0];
  const name = head.split(",").at(-1);
  const rest = plain.slice(head.length);
  if (rest.startsWith("=")) return { name, insert: `${name}=` };
  if (rest.startsWith(" ")) return { name, insert: `${name} ` };
  return { name, insert: name };
};

/**
 * Parses the output of `clingo --help=3`.
 *
 * @param {string} text
 * @returns {{name: string, options: {syntax: string, name: string,
 *   insert: string, summary: string, details: string}[]}[]} Sections
 *   with their options, most useful first.
 */
export const parseHelp = (text) => {
  const sections = [];
  let section = null;
  let option = null;
  for (const line of text.split(/\r?\n/)) {
    const header = /^(\S.*) Options:$/.exec(line);
    if (header) {
      section = { name: header[1].replace(/^Clasp\./, ""), options: [] };
      sections.push(section);
      option = null;
      continue;
    }
    // The help ends with the default configurations, which are not options.
    if (/^\S/.test(line)) {
      section = option = null;
      continue;
    }
    if (section === null || line.trim() === "") continue;
    const entry = /^ {2}(-\S.*?)\s*: (.*)$/.exec(line);
    if (entry) {
      const [, syntax, summary] = entry;
      const { name, insert } = optionInsert(syntax);
      option = { syntax, name, insert, summary, details: "" };
      if (!HIDDEN.has(name) && !HIDDEN_PREFIXES.some((p) => name.startsWith(p))) {
        section.options.push(option);
      }
    } else if (option !== null) {
      // Details are indented by six spaces below their option.
      option.details += (option.details ? "\n" : "") + line.replace(/^ {6}/, "");
    }
  }
  const rank = (s) => {
    const i = SECTION_ORDER.indexOf(s.name);
    return i < 0 ? SECTION_ORDER.length : i;
  };
  return sections.filter((s) => s.options.length > 0).sort((a, b) => rank(a) - rank(b));
};

/**
 * Whether an option matches a search: every word of the query occurs in
 * its syntax, summary, or details, ignoring case.
 *
 * @param {{syntax: string, summary: string, details: string}} option
 * @param {string} query
 * @returns {boolean}
 */
export const matchesQuery = (option, query) => {
  const text = `${option.syntax} ${option.summary} ${option.details}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
};

/**
 * Whether every word of the query occurs in the option's name, as in
 * "models" for "-n,--models <n>"; such options are listed first.
 *
 * @param {{syntax: string}} option
 * @param {string} query
 */
export const matchesName = (option, query) => {
  const words = query.toLowerCase().split(/\s+/).filter((w) => w !== "");
  const name = option.syntax.toLowerCase();
  return words.length > 0 && words.every((word) => name.includes(word));
};

/**
 * Adds an option to a command line string.
 *
 * @param {string} line - e.g. "3"
 * @param {string} insert - e.g. "--heuristic="
 * @returns {string} e.g. "3 --heuristic="
 */
export const appendOption = (line, insert) => {
  const trimmed = line.trimEnd();
  return trimmed === "" ? insert : `${trimmed} ${insert}`;
};
