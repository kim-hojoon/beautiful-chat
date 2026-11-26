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

// A minimal DOM: nodes ordered by an index, as in the document.
class FakeNode {
  constructor(index) { this.index = index; this.isConnected = true; }
  compareDocumentPosition(other) {
    return other.index > this.index ? FakeNode.DOCUMENT_POSITION_FOLLOWING : FakeNode.DOCUMENT_POSITION_PRECEDING;
  }
}
FakeNode.DOCUMENT_POSITION_PRECEDING = 2;
FakeNode.DOCUMENT_POSITION_FOLLOWING = 4;
globalThis.Node = FakeNode;

const { cardFollows, rowGapStore, resetRowGaps, runOf, runFolded, setRunFolded, runAbove } = load();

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

test("runs of three or more cards fold once a reply follows", () => {
  resetRowGaps();
  const { upsert } = rowGapStore;
  upsert("a", "tool:1", 1, "card", "shell");
  upsert("a", "reasoning:2", 2, "card", "reasoning");
  upsert("a", "tool:3", 3, "card", "shell");
  let run = runOf("a", "tool:3");
  assert.equal(run.runKey, "tool:1");
  assert.equal(run.size, 3);
  assert.equal(run.live, true);
  assert.equal(run.summary, "shell 2 · reasoning 1");
  assert.equal(runOf("a", "tool:1").start, true);
  assert.equal(runFolded(run), false);
  upsert("a", "assistant:4", 4, "prose");
  run = runOf("a", "tool:3");
  assert.equal(run.live, false);
  assert.equal(runFolded(run), true);
  setRunFolded("a", "tool:1", false);
  assert.equal(runFolded(runOf("a", "tool:3")), false);
  assert.equal(runOf("a", "assistant:4"), null);
});

test("two cards are not a run; unchanged runs keep their object", () => {
  resetRowGaps();
  const { upsert } = rowGapStore;
  upsert("a", "tool:1", 1, "card", "shell");
  upsert("a", "tool:2", 2, "card", "shell");
  assert.equal(runOf("a", "tool:1"), null);
  upsert("a", "tool:3", 3, "card", "read");
  upsert("a", "assistant:9", 9, "prose");
  const before = runOf("a", "tool:2");
  upsert("b", "tool:x", 1, "card", "shell");
  upsert("a", "assistant:10", 10, "prose");
  assert.equal(runOf("a", "tool:2"), before);
});

test("the row after a run knows how many members it hides", () => {
  resetRowGaps();
  const { upsert } = rowGapStore;
  upsert("a", "assistant:0", 0, "prose");
  upsert("a", "tool:1", 1, "card", "shell");
  upsert("a", "tool:2", 2, "card", "shell");
  upsert("a", "tool:3", 3, "card", "shell");
  upsert("a", "tool:4", 4, "card", "read");
  assert.equal(runAbove("a", "assistant:0"), null);
  upsert("a", "assistant:5", 5, "prose");
  const above = runAbove("a", "assistant:5");
  assert.equal(above.runKey, "tool:1");
  assert.equal(above.hidden, 3);
  assert.equal(above.live, false);
});

test("drawn order wins over timestamps (a call restamped on completion)", () => {
  resetRowGaps();
  const { upsert, attach } = rowGapStore;
  // The shell call finished last, so its timestamp is the newest, but the
  // host keeps it in its first slot.
  upsert("a", "assistant:0", 0, "prose");
  upsert("a", "tool:shell", 50, "card", "shell");
  upsert("a", "tool:note", 10, "card", "plain_text");
  upsert("a", "tool:other", 20, "card", "shell");
  upsert("a", "assistant:9", 60, "prose");
  assert.equal(runOf("a", "tool:note").runKey, "tool:note");
  attach("a", "assistant:0", new FakeNode(0));
  attach("a", "tool:shell", new FakeNode(1));
  attach("a", "tool:note", new FakeNode(2));
  attach("a", "tool:other", new FakeNode(3));
  attach("a", "assistant:9", new FakeNode(4));
  assert.equal(runOf("a", "tool:shell").start, true);
  assert.equal(runOf("a", "tool:note").runKey, "tool:shell");
  assert.equal(runAbove("a", "assistant:9").runKey, "tool:shell");
});
