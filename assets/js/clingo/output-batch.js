// Sends a worker's output lines to the page, bundled when they come in a
// flood.
//
// clingo can print hundreds of thousands of lines per second, for example
// when enumerating models. A message per line would leave the page far
// behind, so lines are bundled once many of them come in quick succession.
// Otherwise every line is sent at once: a worker running clingo cannot use
// timers, so a held line would wait for the next one, and after printing a
// model clingo may search for a long time.
//
// A classic script, so that worker.js can load it with importScripts; the
// module worker pyworker.js imports it for its side effect.

/**
 * @param {(stream: string, text: string) => void} send - Posts lines,
 *   joined with "\n".
 * @param {object} [options]
 * @param {number} [options.gap] - Lines less than this many ms apart count
 *   as a flood.
 * @param {number} [options.streak] - Lines of a flood sent one by one.
 * @param {number} [options.maxLines] - Lines in one message at most.
 * @param {() => number} [options.now] - The time in ms; for tests.
 * @returns {{write: (stream: string, text: string) => void,
 *   flush: () => void}} Call flush when the run ends.
 */
self.createOutputBatcher = (
  send,
  { gap = 5, streak = 100, maxLines = 1000, now = () => performance.now() } = {},
) => {
  let stream = null;
  let lines = [];
  let last = -Infinity;
  let quick = 0;
  const flush = () => {
    if (lines.length > 0) send(stream, lines.join("\n"));
    lines = [];
  };
  const write = (to, text) => {
    const time = now();
    quick = time - last < gap ? quick + 1 : 0;
    last = time;
    // Keep the order of stdout and stderr lines.
    if (to !== stream) {
      flush();
      stream = to;
    }
    lines.push(text);
    if (quick < streak || lines.length >= maxLines) flush();
  };
  return { write, flush };
};
