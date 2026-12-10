// Tests the Ace highlighting mode in assets/js/clingo/mode-clingo.js.
//
// The mode file is loaded with a small stand-in for ace.define; the Ace
// modules it builds on (tokenizer, base rules, Python mode) come from the
// ace-code npm package, the same Ace version the website loads.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import fc from "fast-check";

import { programs, root } from "./programs.js";

const require = createRequire(import.meta.url);
const { Tokenizer } = require("ace-code/src/tokenizer");

const modeSource = readFileSync(
  new URL("assets/js/clingo/mode-clingo.js", root),
  "utf8",
);

/** Loads the modules defined in mode-clingo.js. */
const loadMode = () => {
  const factories = {};
  const modules = {};
  const ace = {
    define: (name, deps, factory) => (factories[name] = factory),
    require: () => {},
  };
  new Function("ace", modeSource)(ace);

  const load = (name) => {
    if (name in modules) return modules[name];
    if (!(name in factories)) {
      return require(`ace-code/src/${name.replace(/^ace\//, "")}`);
    }
    const module = { exports: {} };
    modules[name] = module.exports;
    const requireDep = (dep) =>
      load(dep.startsWith("ace/") ? dep : path.posix.join(path.posix.dirname(name), dep));
    factories[name](requireDep, module.exports, module);
    return (modules[name] = module.exports);
  };
  return load;
};

const load = loadMode();
const { ClingoHighlightRules } = load("ace/mode/clingo_highlight_rules");
const tokenizer = new Tokenizer(new ClingoHighlightRules().getRules());

/** Tokenizes a text; returns [{type, value}] with a "\n" token per line break. */
const tokenize = (text) => {
  const result = [];
  let state = "start";
  for (const [i, line] of text.split("\n").entries()) {
    if (i > 0) result.push({ type: "newline", value: "\n" });
    const tokens = tokenizer.getLineTokens(line, state);
    result.push(...tokens.tokens);
    state = tokens.state;
  }
  return result;
};

/** The type of the token covering the first occurrence of `needle`. */
const typeOf = (text, needle, from = 0) => {
  const start = text.indexOf(needle, from);
  assert.ok(start >= 0, `${needle} not in text`);
  let pos = 0;
  const types = new Set();
  for (const token of tokenize(text)) {
    const end = pos + token.value.length;
    if (end > start && pos < start + needle.length) types.add(token.type);
    pos = end;
  }
  assert.equal(types.size, 1, `${needle} spans ${[...types].join(", ")}`);
  return [...types][0];
};

const illegal = (text) =>
  tokenize(text)
    .filter((t) => t.type.includes("invalid"))
    .map((t) => t.value);

test("the clingo 6 sample has no illegal tokens", () => {
  const sample = readFileSync(new URL("fixtures/clingo6.lp", import.meta.url), "utf8");
  assert.deepEqual(illegal(sample), []);
});

test("demo examples and guide blocks have no illegal tokens", () => {
  for (const program of programs()) {
    for (const file of program.files.filter((f) => f.type === "clingo")) {
      assert.deepEqual(illegal(file.content), [], program.name);
    }
  }
});

test("highlighting of clingo 6 constructs", () => {
  const cases = [
    // [text, part, expected token type (substring)]
    ["X = Y \\ 3.", "\\", "keyword.operator"],
    ["X = Y ** 3.", "**", "keyword.operator"],
    ["X = Y <> 3.", "<>", "keyword.operator"],
    ["X = 1..3.", "..", "keyword.operator"],
    ["p(1'000'000).", "1'000'000", "constant.numeric"],
    ["p(0x1F).", "0x1F", "constant.numeric"],
    ['p("a\\u{48}b").', "\\u{48}", "constant.language.escape"],
    ['p("a\\tb").', "\\t", "constant.language.escape"],
    ['p(f"{X:>3}").', ":>3", "support.function"],
    ['p(f"{X!r}").', "!r", "support.function"],
    ['p(f"{T.a}").', ".a", "entity.other.attribute-name"],
    ['p(f"{{x}}").', "{{", "constant.language.escape"],
    ["#const n = 10. [default]", "default", "keyword"],
    ["#external f. [release]", "release", "keyword"],
    ["#include <incmode>.", "<incmode>", "string"],
    ['#include "a.lp".', '"a.lp"', "string"],
    ["#show -q/1.", "#show", "keyword"],
    ["#maximise { 1 }.", "#maximise", "keyword"],
    ["X = #infimum.", "#infimum", "constant.language"],
    ["a :- not not b.", "not", "keyword.operator"],
    ["&diff { x } <= 3.", "&diff", "keyword"],
    [":- X&Y = 1.", "&", "keyword.operator"],
    ["p(X') :- q(X').", "X'", "variable"],
    ["p(_).", "_", "variable.language"],
    ["#!/usr/bin/env clingo", "/usr/bin", "comment"],
    ["%* a %* b *% c *% d.", " c ", "comment"],
    ["%* a %* b *% c *% d.", "d", "entity.name"],
    ["%*! edge(X, Y)\nHolds.\nArgs:\n- X: source\n*%", "edge", "entity.name.function"],
    ["%*! edge(X, Y)\nHolds.\nArgs:\n- X: source\n*%", "Y", "variable.parameter"],
    ["%*! edge(X, Y)\nHolds.\nArgs:\n- X: source\n*%", "Args:", "markup.heading"],
    ["%*! edge(X, Y)\nHolds.\nArgs:\n- X: source\n*% zz.", "zz", "entity.name"],
    ["#theory t { term { + : 1, binary, left }; &a/0 : term, any }.", "binary", "keyword"],
    ["#theory t { term { + : 1, binary, left }; &a/0 : term, any }.", "term", "support.type"],
    ["#theory t { term { <? : 1, unary } }.", "<?", "keyword.operator"],
    ["#theory t { a { } }. p.", "p", "entity.name"],
  ];
  for (const [text, part, expected] of cases) {
    assert.ok(
      typeOf(text, part).includes(expected),
      `${JSON.stringify(part)} in ${JSON.stringify(text)}: ${typeOf(text, part)}`,
    );
  }
});

test("scripts embed Python and end at #end.", () => {
  const python = "#script (python)\ndef f(x):\n    return x  # comment\n#end.\np(X).";
  assert.match(typeOf(python, "def"), /keyword/);
  assert.match(typeOf(python, "# comment"), /comment/);
  assert.match(typeOf(python, "#end."), /keyword/);
  assert.match(typeOf(python, "X", python.indexOf("p(X)")), /variable/);

  // Other languages (clingo 6 has no Lua) are shown as plain text.
  const other = "#script (lua)\nfunction main(prg) end\n#end.\nzz.";
  assert.match(typeOf(other, "function main(prg) end"), /string/);
  assert.match(typeOf(other, "zz"), /entity.name/);
});

const clingoish = fc
  .array(
    fc.oneof(
      fc.constantFrom(
        "p(X)", ":-", ".", "%", "%*", "*%", "%*!", '"', 'f"', "{", "}", "\\",
        "#script (python)", "#end.", "#theory t {", "&", "[", "]", "\n", " ",
        "#include", "<", ">", "#const", "Args:", "- X:",
      ),
      fc.string({ maxLength: 3 }),
    ),
    { maxLength: 40 },
  )
  .map((xs) => xs.join(""));

test("fuzz: tokenizing never fails or loses text", () =>
  fc.assert(
    fc.property(clingoish, (text) => {
      const tokens = tokenize(text);
      assert.equal(tokens.map((t) => t.value).join(""), text);
    }),
    { numRuns: Number(process.env.FUZZ_RUNS) || 500 },
  ));
