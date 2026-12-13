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

/**
 * Command line arguments for the settings chosen in the demo.
 *
 * @param {object} settings
 * @param {"default"|"brave"|"cautious"|"enumerate"} settings.reasoningMode
 * @param {string} settings.mode - "parse", "rewrite", or "default".
 * @param {string} settings.convert - "no", "text", "aspif", ...
 * @param {string} settings.logLevel - "error", "warn", "info", ...
 * @param {"off"|"compact"|"detailed"} settings.profile
 * @param {boolean} settings.stats
 * @param {boolean} settings.project
 * @returns {string[]}
 */
export const settingsToArgs = (settings) => {
  const args = [];
  switch (settings.reasoningMode) {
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
  // Defaults are left out to keep the command line short.
  if (settings.mode !== "default") args.push("--mode", settings.mode);
  if (settings.convert !== "no") args.push("--convert", settings.convert);
  if (settings.logLevel !== "info") args.push("--log-level", settings.logLevel);
  if (settings.profile === "compact") args.push("--profile=compact");
  if (settings.profile === "detailed") args.push("--profile");
  if (settings.stats) args.push("--stats");
  if (settings.project) args.push("--project");
  return args;
};

/** The settings used when a command line gives none. */
export const DEFAULT_SETTINGS = Object.freeze({
  reasoningMode: "default",
  mode: "default",
  convert: "no",
  logLevel: "info",
  profile: "off",
  stats: false,
  project: false,
});

const CHOICES = {
  mode: ["parse", "rewrite", "default"],
  convert: ["no", "text", "aspif", "reify", "smodels"],
  logLevel: ["error", "warn", "info", "debug", "trace"],
};

/**
 * Splits a command line into the settings of the demo and the remaining
 * arguments; the inverse of settingsToArgs: for the settings `s`,
 * argsToSettings(settingsToArgs(s)) gives `s` and no remaining arguments.
 *
 * @param {string[]} args
 * @returns {{settings: object, rest: string[]}}
 */
export const argsToSettings = (args) => {
  const settings = { ...DEFAULT_SETTINGS };
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    // Options with a value, given as "--mode=parse" or "--mode parse".
    const valued = /^--(mode|convert|log-level)(?:=(.*))?$/.exec(arg);
    if (valued) {
      const key = valued[1] === "log-level" ? "logLevel" : valued[1];
      const value = valued[2] ?? args[i + 1];
      if (CHOICES[key].includes(value)) {
        settings[key] = value;
        if (valued[2] === undefined) i++;
        continue;
      }
    }
    if (arg === "--stats") settings.stats = true;
    else if (arg === "--project") settings.project = true;
    else if (arg === "--profile" || arg === "--profile=detailed") settings.profile = "detailed";
    else if (arg === "--profile=compact") settings.profile = "compact";
    else rest.push(arg);
  }
  // The reasoning modes are pairs of arguments, recognized only next to
  // each other: in "--opt-mode=optN --models 0", the 0 belongs to --models.
  const take = (first, second) => {
    for (let i = 0; i + 1 < rest.length; i++) {
      if (rest[i] === first && rest[i + 1] === second) {
        rest.splice(i, 2);
        return true;
      }
    }
    return false;
  };
  if (take("--opt-mode=optN", "--enum-mode=brave")) settings.reasoningMode = "brave";
  else if (take("--opt-mode=optN", "--enum-mode=cautious")) settings.reasoningMode = "cautious";
  else if (take("--opt-mode=optN", "0")) settings.reasoningMode = "enumerate";
  return { settings, rest };
};

