/**
 * Turning clingo's terminal output into HTML.
 *
 * clingo is run with --out-color=yes, so its output contains ANSI color
 * escape sequences like "\x1b[31m" (red) and "\x1b[0m" (reset).
 */

const HTML_ESCAPES = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Escapes a value so that it can be put into HTML text or attributes. */
export const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);

const ANSI_PATTERN = /\x1b\[[0-9;]*m/g;

/** Removes all ANSI color sequences. */
export const stripAnsi = (text) => text.replace(ANSI_PATTERN, "");

const COLORS = {
  30: "#24292f",
  31: "#b42318",
  32: "#067d17",
  33: "#8a5700",
  34: "#0969da",
  35: "#8250df",
  36: "#0b7285",
  37: "#57606a",

  90: "#6e7781",
  91: "#cf222e",
  92: "#1a7f37",
  93: "#9a6700",
  94: "#0550ae",
  95: "#8250df",
  96: "#0b7285",
  97: "#24292f",
};

/**
 * Converts text with ANSI color sequences into escaped HTML where colored
 * parts are wrapped in <span style="color:...">.
 *
 * Only foreground colors are supported, other codes are ignored. An empty
 * code ("\x1b[m") or 0 resets the color.
 */
export const ansiToHtml = (text) => {
  let result = "";
  let color = null;
  for (const part of text.split(/(\x1b\[[0-9;]*m)/)) {
    const match = part.match(/^\x1b\[([0-9;]*)m$/);
    if (match) {
      for (const code of match[1].split(";").map(Number)) {
        if (code === 0) {
          color = null;
        } else if (COLORS[code]) {
          color = COLORS[code];
        }
      }
    } else if (part) {
      const escaped = escapeHtml(part);
      result += color
        ? `<span style="color:${color}">${escaped}</span>`
        : escaped;
    }
  }
  return result;
};
