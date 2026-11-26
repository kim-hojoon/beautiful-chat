// Local patch: a run of cards sits close; a card next to prose keeps the gap.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const ts = require("typescript");

function load() {
  const source = readFileSync(resolve(__dirname, "../client/row-gap.ts"), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  });
  const module = { exports: {} };
  const stubRequire = (name) => {
    if (name === "react") return { useCallback: (f) => f, useLayoutEffect() {}, useRef: () => ({ current: null }), useSyncExternalStore: (_s, get) => get() };
    if (name === "react-native") return {};
    throw new Error(`unexpected require ${name}`);
  };
  new Function("module", "exports", "require", outputText)(module, module.exports, stubRequire);
  return module.exports;
}

const { cardFollows, rowGapStore, resetRowGaps } = load();

test("cards followed by cards are tight; a card before prose is not", () => {
  resetRowGaps();
  const { upsert } = rowGapStore;
  upsert("a", "reasoning:1", 1, "card");
  upsert("a", "tool:x", 2, "card");
  upsert("a", "tool:y", 3, "card");
  upsert("a", "assistant:4", 4, "prose");
  upsert("a", "tool:z", 5, "card");
  assert.equal(cardFollows("a", "reasoning:1"), true);
  assert.equal(cardFollows("a", "tool:x"), true);
  assert.equal(cardFollows("a", "tool:y"), false);
  assert.equal(cardFollows("a", "assistant:4"), false);
  assert.equal(cardFollows("a", "tool:z"), false);
});

test("order follows arrival, ties by registration; agents are separate", () => {
  resetRowGaps();
  const { upsert, remove } = rowGapStore;
  upsert("a", "tool:late", 10, "card");
  upsert("a", "assistant:5", 5, "prose");
  upsert("a", "tool:same1", 7, "card");
  upsert("a", "tool:same2", 7, "card");
  upsert("b", "tool:other", 8, "card");
  assert.equal(cardFollows("a", "tool:same1"), true);
  assert.equal(cardFollows("a", "tool:same2"), true);
  remove("a", "tool:late");
  assert.equal(cardFollows("a", "tool:same2"), false);
});
