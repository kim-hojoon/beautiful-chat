// Local patch: a run of cards sits close; a card next to prose keeps the gap.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const ts = require("typescript");

function load(platform = "web", file = "row-gap.ts", mocks = {}) {
  const source = readFileSync(resolve(__dirname, "../client", file), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  });
  const module = { exports: {} };
  const stubRequire = (name) => {
    if (name in mocks) return mocks[name];
    if (name === "react") return {
      createElement: (type, props, ...children) => ({ type, props, children }),
      useCallback: (f) => f,
      useLayoutEffect() {},
      useMemo: (fn) => fn(),
      useRef: () => ({ current: null }),
      useSyncExternalStore: (_s, get) => get(),
    };
    if (name === "react-native") return { View: "View", Platform: { OS: platform } };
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

const { cardFollows, rowGapStore, resetRowGaps, runOf, runFolded, setRunFolded } = load();

test("cards followed by cards are tight; a card before prose is not", async () => {
  resetRowGaps();
  const { upsert } = rowGapStore;
  upsert("a", "reasoning:1", 1, "card");
  upsert("a", "tool:x", 2, "card");
  upsert("a", "tool:y", 3, "card");
  upsert("a", "assistant:4", 4, "prose");
  upsert("a", "tool:z", 5, "card");
  await Promise.resolve();
  assert.equal(cardFollows("a", "reasoning:1"), true);
  assert.equal(cardFollows("a", "tool:x"), true);
  assert.equal(cardFollows("a", "tool:y"), false);
  assert.equal(cardFollows("a", "assistant:4"), false);
  assert.equal(cardFollows("a", "tool:z"), false);
});

test("order follows arrival, ties by registration; agents are separate", async () => {
  resetRowGaps();
  const { upsert, remove } = rowGapStore;
  upsert("a", "tool:late", 10, "card");
  upsert("a", "assistant:5", 5, "prose");
  upsert("a", "tool:same1", 7, "card");
  upsert("a", "tool:same2", 7, "card");
  upsert("b", "tool:other", 8, "card");
  await Promise.resolve();
  assert.equal(cardFollows("a", "tool:same1"), true);
  assert.equal(cardFollows("a", "tool:same2"), true);
  remove("a", "tool:late");
  await Promise.resolve();
  assert.equal(cardFollows("a", "tool:same2"), false);
});

test("runs of three or more cards fold once a reply follows", async () => {
  resetRowGaps();
  const { upsert } = rowGapStore;
  upsert("a", "tool:1", 1, "card", "shell");
  upsert("a", "reasoning:2", 2, "card", "reasoning");
  upsert("a", "tool:3", 3, "card", "shell");
  await Promise.resolve();
  let run = runOf("a", "tool:3");
  assert.equal(run.runKey, "tool:1");
  assert.equal(run.size, 3);
  assert.equal(run.live, true);
  assert.equal(run.summary, "shell 2 · reasoning 1");
  assert.equal(runOf("a", "tool:1").start, true);
  assert.equal(runFolded(run), false);
  upsert("a", "assistant:4", 4, "prose");
  await Promise.resolve();
  run = runOf("a", "tool:3");
  assert.equal(run.live, false);
  assert.equal(runFolded(run), true);
  setRunFolded("a", "tool:1", false);
  assert.equal(runFolded(runOf("a", "tool:3")), false);
  assert.equal(runOf("a", "assistant:4"), null);
});

test("two cards are not a run; unchanged runs keep their object", async () => {
  resetRowGaps();
  const { upsert } = rowGapStore;
  upsert("a", "tool:1", 1, "card", "shell");
  upsert("a", "tool:2", 2, "card", "shell");
  await Promise.resolve();
  assert.equal(runOf("a", "tool:1"), null);
  upsert("a", "tool:3", 3, "card", "read");
  upsert("a", "assistant:9", 9, "prose");
  await Promise.resolve();
  const before = runOf("a", "tool:2");
  upsert("b", "tool:x", 1, "card", "shell");
  upsert("a", "assistant:10", 10, "prose");
  await Promise.resolve();
  assert.equal(runOf("a", "tool:2"), before);
});

test("iOS keeps live and expanded cards inside their own timeline rows", async () => {
  const ios = load("ios");
  const web = load("web");
  for (const store of [ios, web]) {
    for (let i = 1; i <= 7; i++) store.rowGapStore.upsert("a", "tool:" + i, i, "card", "shell");
  }
  await Promise.resolve();
  const first = (store) => store.useRowGap("a", "tool:1", 1, "card");
  assert.equal(first(ios).style?.marginBottom ?? 0, 0);
  assert.ok(first(web).style.marginBottom < 0, "web retains its compact card spacing");
  ios.rowGapStore.upsert("a", "reply", 8, "prose");
  await Promise.resolve();
  const run = ios.runOf("a", "tool:1");
  assert.equal(ios.runFolded(run), true);
  ios.setRunFolded("a", run.runKey, false);
  assert.equal(first(ios).style?.marginBottom ?? 0, 0);
});

test("iOS leaves enhanced images and replies in their own cells across a folded run", () => {
  const { withRowGap } = load("ios", "row-gap-view.ts", {
    "./row-gap": load("ios"),
    "./host-row": {},
    "./components/run-header": {},
    "./components/theme-tokens": {},
    "./preferences": {},
  });
  const image = () => "image";
  const reply = () => "reply";
  assert.equal(withRowGap(image, "card", (p) => p.key), image);
  assert.equal(withRowGap(reply, "prose", (p) => p.key), reply);
});

test("drawn order wins over timestamps (a call restamped on completion)", async () => {
  resetRowGaps();
  const { upsert, attach } = rowGapStore;
  // The shell call finished last, so its timestamp is the newest, but the
  // host keeps it in its first slot.
  upsert("a", "assistant:0", 0, "prose");
  upsert("a", "tool:shell", 50, "card", "shell");
  upsert("a", "tool:note", 10, "card", "plain_text");
  upsert("a", "tool:other", 20, "card", "shell");
  upsert("a", "assistant:9", 60, "prose");
  await Promise.resolve();
  assert.equal(runOf("a", "tool:note").runKey, "tool:note");
  attach("a", "assistant:0", new FakeNode(0));
  attach("a", "tool:shell", new FakeNode(1));
  attach("a", "tool:note", new FakeNode(2));
  attach("a", "tool:other", new FakeNode(3));
  attach("a", "assistant:9", new FakeNode(4));
  await Promise.resolve();
  assert.equal(runOf("a", "tool:shell").start, true);
  assert.equal(runOf("a", "tool:note").runKey, "tool:shell");
  assert.equal(runFolded(runOf("a", "tool:shell")), true);
});

test("recycling rows in one commit keeps the published run stable", async () => {
  const store = load();
  const keys = ["tool:1", "tool:2", "tool:3"];
  const add = () => keys.forEach((key, i) => store.rowGapStore.upsert("a", key, i, "card"));
  add();
  store.rowGapStore.upsert("a", "reply", 4, "prose");
  await Promise.resolve();
  const before = store.runOf("a", keys[0]);
  assert.equal(before.size, 3);

  keys.forEach(key => store.rowGapStore.remove("a", key));
  assert.equal(store.runOf("a", keys[0]), before, "unmount cleanup must not expose a partial run");
  assert.equal(store.cardFollows("a", keys[0]), true);
  add();
  await Promise.resolve();
  assert.equal(store.runOf("a", keys[0]), before, "an identical remount must reuse the snapshot");

  store.rowGapStore.remove("a", keys[1]);
  await Promise.resolve();
  assert.equal(store.runOf("a", keys[0]), null, "a real removal must still reach readers");
  assert.equal(store.cardFollows("a", keys[0]), true);
});
