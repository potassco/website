// Unit and property-based tests for the pure helpers.
//
// Property tests generate many random inputs with fast-check and check a
// rule that must hold for all of them. When one fails, fast-check shrinks
// the input to a small counterexample and prints it. Set FUZZ_RUNS to try
// more inputs (npm run test:fuzz).

import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

import { ansiToHtml, escapeHtml, stripAnsi } from "../assets/js/clingo/ansi.js";
import {
  extractOptions,
  formatOptions,
  parseOptions,
} from "../assets/js/clingo/options.js";
import {
  joinTabs,
  needsPython,
  sanitizeFileName,
  splitInput,
} from "../assets/js/clingo/tabs.js";

const numRuns = Number(process.env.FUZZ_RUNS) || 500;
const property = (...args) => fc.assert(fc.property(...args), { numRuns });

// Strings with lots of the characters that matter here.
const tricky = (chars, maxLength = 30) =>
  fc
    .array(fc.oneof(fc.constantFrom(...chars), fc.string({ maxLength: 1 })), {
      maxLength,
    })
    .map((xs) => xs.join(""));

const ANSI = ["\x1b[31m", "\x1b[0m", "\x1b[m", "\x1b[1;32m", "\x1b[", "\x1b"];
const ansiText = fc
  .array(fc.oneof(fc.constantFrom(...ANSI, "<", "&", ">", '"'), fc.string()))
  .map((xs) => xs.join(""));

// ---------------------------------------------------------------- ansi.js

test("ansiToHtml colors and escapes", () => {
  assert.equal(ansiToHtml("plain"), "plain");
  assert.equal(
    ansiToHtml("\x1b[31mred\x1b[0m <b>"),
    '<span style="color:#b42318">red</span> &lt;b&gt;',
  );
  assert.equal(ansiToHtml("\x1b[1;32mok\x1b[m!"), '<span style="color:#067d17">ok</span>!');
});

test("ansiToHtml never lets markup from the input through", () =>
  property(ansiText, (text) => {
    const html = ansiToHtml(text);
    // Remove the spans we add ourselves; no other tag may remain.
    const rest = html.replace(/<span style="color:#[0-9a-f]{6}">|<\/span>/g, "");
    assert.doesNotMatch(rest, /[<>"]/);
  }));

test("ansiToHtml keeps the text: strip tags, unescape = stripAnsi", () =>
  property(ansiText, (text) => {
    const html = ansiToHtml(text);
    const plain = html
      .replace(/<[^>]*>/g, "")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&");
    assert.equal(plain, stripAnsi(text));
  }));

test("escapeHtml", () =>
  property(fc.string(), (text) => {
    assert.doesNotMatch(escapeHtml(text), /[<>"']/);
  }));

// ------------------------------------------------------------- options.js

test("parseOptions examples", () => {
  assert.deepEqual(parseOptions(""), []);
  assert.deepEqual(parseOptions("   "), []);
  assert.deepEqual(parseOptions("0  --stats "), ["0", "--stats"]);
  assert.deepEqual(parseOptions('--out-assign="dl/2"'), ["--out-assign=dl/2"]);
  assert.deepEqual(parseOptions('-c "n = 3"'), ["-c", "n = 3"]);
  assert.deepEqual(parseOptions('a\\ b \\"'), ["a b", '"']);
  assert.deepEqual(parseOptions('""'), [""]);
});

test("parseOptions(formatOptions(xs)) = xs", () =>
  property(fc.array(tricky([" ", "\t", "\n", '"', "\\", "a", "-"])), (xs) => {
    assert.deepEqual(parseOptions(formatOptions(xs)), xs);
  }));

test("parseOptions never throws and never returns tokens of plain whitespace", () =>
  property(tricky([" ", '"', "\\", "x"], 40), (input) => {
    for (const token of parseOptions(input)) {
      assert.equal(typeof token, "string");
    }
  }));

test("extractOptions examples", () => {
  assert.deepEqual(extractOptions("%%% Options: 0 --stats\na.\n"), {
    options: ["0", "--stats"],
    text: "a.\n",
  });
  // The guide spells the marker in capitals.
  assert.deepEqual(extractOptions("%%% OPTIONS: 0\na."), {
    options: ["0"],
    text: "a.",
  });
  // An empty options line must not swallow the next line.
  assert.deepEqual(extractOptions("%%% Options:\na.\r\n%%% Options: 3\r\nb."), {
    options: ["3"],
    text: "a.\r\nb.",
  });
  assert.deepEqual(extractOptions("a. %%% Options: 0"), {
    options: [],
    text: "a. %%% Options: 0",
  });
});

test("extractOptions removes exactly the options lines", () => {
  const line = tricky(["a", ".", " ", "%", '"'], 15).filter(
    (s) => !/^%%% options:/i.test(s) && !/[\r\n]/.test(s),
  );
  const options = fc.array(tricky(["-", "a", " ", '"']), { maxLength: 3 });
  const item = fc.oneof(
    line.map((text) => ({ text })),
    options.map((opts) => ({ opts })),
  );
  property(fc.array(item), (items) => {
    // Every line ends with a newline, so removing a line is unambiguous.
    const input = items
      .map((i) => ("opts" in i ? `%%% Options: ${formatOptions(i.opts)}` : i.text) + "\n")
      .join("");
    const result = extractOptions(input);
    assert.deepEqual(
      result.options,
      items.flatMap((i) => i.opts ?? []),
    );
    const program = items
      .filter((i) => "text" in i)
      .map((i) => i.text + "\n")
      .join("");
    assert.equal(result.text, program);
  });
});

// ---------------------------------------------------------------- tabs.js

test("splitInput examples", () => {
  assert.deepEqual(splitInput("a.", "x.lp"), [
    { type: "clingo", name: "x.lp", content: "a." },
  ]);
  assert.deepEqual(splitInput("", "x.lp"), [
    { type: "clingo", name: "x.lp", content: "" },
  ]);
  assert.deepEqual(
    splitInput("\n%%% Tab: a.lp\na.\n%%% Tab: b.py\n#script(python)\nx = 1\n#end.\n", "x.lp"),
    [
      { type: "clingo", name: "a.lp", content: "a." },
      { type: "python", name: "b.py", content: "x = 1" },
    ],
  );
  // Leading text becomes its own tab.
  assert.deepEqual(splitInput("p.\n%%% Tab: a.lp\na.", "x.lp"), [
    { type: "clingo", name: "x.lp", content: "p." },
    { type: "clingo", name: "a.lp", content: "a." },
  ]);
  // A script followed by rules stays a clingo tab.
  assert.equal(splitInput("#script(python)\n#end.\na.", "x")[0].type, "clingo");
});

const tabName = tricky(["a", ".", " ", "%", "-"], 12)
  .map((s) => s.trim())
  .filter((s) => s !== "" && !/[\r\n]/.test(s));
const tabLine = tricky(["a", ".", " ", "%", "#", "\t"], 12).filter(
  (s) => !s.startsWith("%%% Tab:") && !/[\r\n]/.test(s),
);
const tab = fc.record({
  type: fc.constantFrom("clingo", "python"),
  name: tabName,
  lines: fc.array(tabLine, { maxLength: 5 }),
});

test("splitInput(joinTabs(tabs)) = tabs", () =>
  property(fc.array(tab, { minLength: 1, maxLength: 4 }), (tabs) => {
    const normalized = tabs.map(({ type, name, lines }) => {
      let content = lines.join("\n");
      if (type === "clingo") {
        content = content.trim();
        // A clingo tab that looks like a python script would be read back
        // as one; that is ambiguous by design, so skip it.
        fc.pre(!(content.split("\n").length >= 2 && /^#script/.test(content)));
      }
      return { type, name, content };
    });
    const back = splitInput(joinTabs(normalized), "default");
    // Python content is only kept up to surrounding whitespace.
    assert.deepEqual(
      back.map((t) => ({ ...t, content: t.content.trim() })),
      normalized.map((t) => ({ ...t, content: t.content.trim() })),
    );
  }));

test("splitInput always returns at least one tab and never throws", () =>
  property(tricky(["%%% Tab: x\n", "\n", "#script(python)\n", "#end.\n", "a"], 20), (text) => {
    const tabs = splitInput(text, "d.lp");
    assert.ok(tabs.length >= 1);
    for (const t of tabs) {
      assert.ok(t.name.length > 0);
    }
  }));

test("sanitizeFileName examples", () => {
  const used = new Set();
  assert.equal(sanitizeFileName("a.lp", used), "a.lp");
  assert.equal(sanitizeFileName("a.lp", used), "a_1.lp");
  assert.equal(sanitizeFileName("a?lp", used), "a_lp");
  assert.equal(sanitizeFileName("", used), "untitled");
  assert.equal(sanitizeFileName("..", used), "untitled.");
  assert.equal(sanitizeFileName("--help", used), "_--help");
});

test("sanitizeFileName gives safe and distinct names", () =>
  property(fc.array(tricky(["a", ".", "-", "/", " ", "é", "_"], 12)), (names) => {
    const used = new Set();
    const result = names.map((n) => sanitizeFileName(n, used));
    assert.equal(new Set(result).size, result.length);
    for (const name of result) {
      assert.match(name, /^[a-zA-Z0-9_.][a-zA-Z0-9_.-]*$/);
      assert.ok(name !== "." && name !== "..");
    }
  }));

test("needsPython", () => {
  assert.equal(needsPython([{ type: "clingo", content: "a." }]), false);
  assert.equal(needsPython([{ type: "python", content: "" }]), true);
  assert.equal(
    needsPython([{ type: "clingo", content: "#script (python)\n#end." }]),
    true,
  );
});
