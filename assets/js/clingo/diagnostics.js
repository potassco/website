/**
 * Finds error messages in clingo's output that point into the user's
 * files, so that they can be shown in the editor and linked in the output.
 *
 * clingo reports problems like this, followed by indented detail lines:
 *
 *     encoding.lp:2:1-11: error: unsafe variables in:
 *       p(X) :- q.
 *     encoding.lp:5:3-4:7: info: operation undefined:
 *
 * Python reports errors as tracebacks; the last frame in one of the user's
 * files is where the error is shown:
 *
 *     Traceback (most recent call last):
 *       File "propagator.py", line 12, in propagate
 *     NameError: name 'x' is not defined
 *
 * Lines and columns are counted from 1 as in the messages; an end column
 * points just past the end, as in clingo's messages.
 */

// clingo: file:line:column[-[endLine:]endColumn]: severity: message
const CLINGO = /^([\w.-]+):(\d+):(\d+)(?:-(?:(\d+):)?(\d+))?: (error|warning|info): ?(.*)$/;
// Python: a traceback frame.
const FRAME = /^\s*File "([^"]+)", line (\d+)/;
// Python: the line naming the exception, which ends a traceback.
const EXCEPTION = /^[A-Za-z_][\w.]*(?::\s.*|:)?$/;

/**
 * The location a single output line points to, if it points into one of
 * the files.
 *
 * @param {string} line - Output line without colour codes.
 * @param {Iterable<string>} files - Names of the files.
 * @returns {{file: string, line: number, column: number} | null}
 */
export const locate = (line, files) => {
  const names = new Set(files);
  let m = CLINGO.exec(line);
  if (m && names.has(m[1])) {
    return { file: m[1], line: Number(m[2]), column: Number(m[3]) };
  }
  m = FRAME.exec(line);
  if (m && names.has(m[1])) {
    return { file: m[1], line: Number(m[2]), column: 1 };
  }
  return null;
};

/**
 * Collects the problems reported in clingo's output.
 *
 * @param {string} text - stderr output without colour codes.
 * @param {Iterable<string>} files - Names of the files; messages about
 *   other files are ignored.
 * @returns {{file: string, line: number, column: number, endLine: number,
 *   endColumn: number, severity: "error"|"warning"|"info",
 *   message: string}[]}
 */
export const parseDiagnostics = (text, files) => {
  const names = new Set(files);
  const result = [];
  // The clingo message whose detail lines are being read.
  let current = null;
  // The innermost frame of the Python traceback being read.
  let frame = null;

  for (const line of text.split(/\r?\n/)) {
    const clingo = CLINGO.exec(line);
    if (clingo) {
      current = null;
      if (names.has(clingo[1])) {
        const [, file, l, c, el, ec, severity, message] = clingo;
        const lineNo = Number(l);
        const column = Number(c);
        current = {
          file,
          line: lineNo,
          column,
          endLine: el ? Number(el) : lineNo,
          endColumn: ec ? Number(ec) : column + 1,
          severity,
          message,
        };
        result.push(current);
      }
      continue;
    }
    const pyFrame = FRAME.exec(line);
    if (pyFrame) {
      current = null;
      if (names.has(pyFrame[1])) {
        frame = { file: pyFrame[1], line: Number(pyFrame[2]) };
      }
      continue;
    }
    if (frame && EXCEPTION.test(line) && !line.startsWith("Traceback")) {
      result.push({
        ...frame,
        column: 1,
        endLine: frame.line,
        endColumn: 1,
        severity: "error",
        message: line,
      });
      frame = null;
      continue;
    }
    if (current && line.trim() !== "" && !line.startsWith("*** ")) {
      current.message += `\n${line}`;
    } else {
      current = null;
    }
  }
  return result;
};
