// The programs shown on the website, for running them in tests: the demo
// examples (clingo/run/examples/*.lp) and every runnable block of the guide:
//
//     [.clingo-code]
//     [source]
//     ----
//     program
//     ----

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

import { extractOptions } from "../assets/js/clingo/options.js";
import { sanitizeFileName, splitInput } from "../assets/js/clingo/tabs.js";

export const root = new URL("../", import.meta.url);

const examplesDir = new URL("clingo/run/examples/", root);
const guideDir = new URL("guide/", root);
const BLOCK = /^\[\.clingo-code\]\n(?:\[[^\]\n]*\]\n)*(-{4,})\n([\s\S]*?)\n\1$/gm;

const listDir = (dir, ext) =>
  readdirSync(dir)
    .filter((f) => f.endsWith(ext))
    .sort();

/** Demo examples, split into files like the demo does. */
const examples = () =>
  listDir(examplesDir, ".lp").map((example) => {
    const text = readFileSync(new URL(example, examplesDir), "utf8").trim();
    const { options, text: program } = extractOptions(text);
    const used = new Set();
    const files = splitInput(program, example).map((tab) => ({
      ...tab,
      name: sanitizeFileName(tab.name, used),
    }));
    return { name: `example ${example}`, files, options };
  });

/** Guide blocks, as a single file like the guide does. */
const guideBlocks = () =>
  listDir(guideDir, ".adoc").flatMap((page) => {
    const source = readFileSync(new URL(page, guideDir), "utf8");
    return [...source.matchAll(BLOCK)].map((match) => {
      const line = source.slice(0, match.index).split("\n").length;
      const { options, text } = extractOptions(match[2].trim());
      return {
        name: `guide/${page}:${line}`,
        files: [{ name: "input.lp", type: "clingo", content: text.trim() }],
        options,
      };
    });
  });

/** @returns {{name: string, files: object[], options: string[]}[]} */
export const programs = () => [...examples(), ...guideBlocks()];

/** Checks that clingo's output for a program looks like a successful run. */
export const assertSuccess = ({ options }, { stdout, stderr }) => {
  const details = `stdout:\n${stdout}\nstderr:\n${stderr}`;
  assert.doesNotMatch(stderr, /error|traceback/i, details);
  // Programs that are only parsed or grounded print the program instead.
  if (options.some((o) => /^--(mode|convert)\b/.test(o))) {
    assert.notEqual(stdout.trim(), "", details);
  } else {
    assert.match(stdout, /^(SATISFIABLE|UNSATISFIABLE|OPTIMUM FOUND)$/m, details);
  }
};
