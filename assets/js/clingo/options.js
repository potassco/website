/**
 * Command line options for clingo.
 *
 * Options are edited as a single string like a shell command line:
 * whitespace separates arguments, double quotes group, and a backslash
 * escapes the next character.
 */

/**
 * Splits a command line string into arguments.
 *
 * @param {string} input - e.g. `0 --out-assign="dl/2"`
 * @returns {string[]} e.g. ["0", "--out-assign=dl/2"]
 */
export const parseOptions = (input) => {
  const tokens = [];
  let current = "";
  // Whether a token has started; needed so that `""` gives an empty token.
  let started = false;
  let inQuotes = false;
  let escaped = false;

  for (const char of input) {
    if (escaped) {
      current += char;
      escaped = false;
    } else if (char === "\\") {
      escaped = started = true;
    } else if (char === '"') {
      inQuotes = !inQuotes;
      started = true;
    } else if (/\s/.test(char) && !inQuotes) {
      if (started) {
        tokens.push(current);
        current = "";
        started = false;
      }
    } else {
      current += char;
      started = true;
    }
  }

  if (escaped) current += "\\";
  if (started) tokens.push(current);
  return tokens;
};

/**
 * Turns arguments back into a command line string; the inverse of
 * parseOptions: parseOptions(formatOptions(xs)) equals xs.
 *
 * @param {string[]} options
 * @returns {string}
 */
export const formatOptions = (options) =>
  options
    .map((option) =>
      option === "" || /[\s"\\]/.test(option)
        ? `"${option.replace(/([\\"])/g, "\\$1")}"`
        : option,
    )
    .join(" ");

// Matches a whole "%%% Options: ..." line, including its line break. The
// marker is case-insensitive because the guide uses "%%% OPTIONS:".
const OPTIONS_LINE = /^%%% options:[^\S\r\n]*(.*?)\r?$\n?/gim;

/**
 * Removes all "%%% Options: ..." lines from a program and collects the
 * options given in them.
 *
 * @param {string} text - Program text.
 * @returns {{options: string[], text: string}}
 */
export const extractOptions = (text) => {
  const options = [];
  text = text.replace(OPTIONS_LINE, (_, line) => {
    options.push(...parseOptions(line));
    return "";
  });
  return { options, text };
};
