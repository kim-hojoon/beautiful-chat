import { useCallback, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import type { ViewStyle } from "react-native";

/**
 * Local patch: draw a run of cards (tool calls, reasoning, checklists) close
 * together while keeping the host's full gap between a card and prose (a
 * reply, a prompt, a notice), so what the agent ran reads apart from what it
 * said.
 *
 * The host gives a renderer no row position (see `timeline-tail.ts`), so every
 * plugin row reports itself here, and a card whose next row is also a card
 * takes back most of the host's 16pt item gap with a negative bottom margin.
 * Rows the host draws itself are not known here.
 *
 * Order is where the rows are drawn, not their timestamps: the host rewrites
 * a call's timestamp when its result arrives but keeps its slot, so time
 * order can put a later card above an earlier one. On web the DOM order is
 * the drawn order (the stream is not inverted, and a hidden row stays in the
 * DOM). On native every row is measured in the window together, with its own
 * pull-up added back. Timestamps only break ties before a row is attached.
 */
export type RowKind = "card" | "prose";

/** Host item gap (16) plus most of the cards' own vertical margins. */
export const CARD_GAP_TAKEBACK = 18;

interface Row {
  key: string;
  at: number;
  seq: number;
  kind: RowKind;
  /** What a card is ("shell", "read", "reasoning"), for a folded run's summary. */
  label: string;
  /** The row's root (a DOM element on web, a host view on native). */
  node?: unknown;
  /** Native only: window y of the row's unpulled top, from the last measure. */
  y?: number;
  /** Native only: how far the row currently pulls itself up (`useRunAbovePull`). */
  pull: number;
}

const NATIVE = Platform?.OS !== undefined && Platform.OS !== "web";

/** Document order of two DOM nodes, or 0 when either is not an attached node. */
function domOrder(a: unknown, b: unknown): number {
  if (typeof Node === "undefined" || !(a instanceof Node) || !(b instanceof Node) || a === b) return 0;
  if (!a.isConnected || !b.isConnected) return 0;
  const position = a.compareDocumentPosition(b);
  if (position & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
  if (position & Node.DOCUMENT_POSITION_PRECEDING) return 1;
  return 0;
}

function compareRows(a: Row, b: Row): number {
  const dom = domOrder(a.node, b.node);
  if (dom !== 0) return dom;
  if (a.y !== undefined && b.y !== undefined && a.y !== b.y) return a.y - b.y;
  return a.at - b.at || a.seq - b.seq;
}

/**
 * A run of consecutive cards. Only runs of `RUN_MIN` or more fold; the first
 * card carries the run's header and the rest hide while it is folded.
 */
export interface RunInfo {
  runKey: string;
  start: boolean;
  size: number;
  /** Nothing follows the run yet: the agent is still working through it. */
  live: boolean;
  /** "shell 8 · reasoning 4", most frequent first. */
  summary: string;
}

export const RUN_MIN = 3;

/** The host's bottom margin under every plugin item (`getGapBetweenStreamItems`). */
export const HOST_ITEM_GAP = 16;

/**
 * The row right after a run, which (on native) closes the blank space the
 * run's hidden members leave: `hidden` empty host wrappers of 16pt each.
 */
export interface RunAbove {
  runKey: string;
  hidden: number;
  live: boolean;
}

const agents = new Map<string, Map<string, Row>>();
const sorted = new Map<string, Row[]>();
const runs = new Map<string, Map<string, RunInfo>>();
const aboves = new Map<string, Map<string, RunAbove>>();
/** The reader's choice per run; absent means "fold once the run is over". */
const folded = new Map<string, boolean>();
const listeners = new Set<() => void>();
let sequence = 0;

function publish(agentId: string): void {
  sorted.delete(agentId);
  rebuildRuns(agentId);
  for (const listener of listeners) listener();
}

function rowsOf(agentId: string): Row[] {
  let list = sorted.get(agentId);
  if (!list) {
    list = [...(agents.get(agentId)?.values() ?? [])].sort(compareRows);
    sorted.set(agentId, list);
  }
  return list;
}

function sameRun(a: RunInfo | undefined, b: RunInfo): boolean {
  return Boolean(a) && a!.runKey === b.runKey && a!.start === b.start && a!.size === b.size &&
    a!.live === b.live && a!.summary === b.summary;
}

/** Recomputes the runs, keeping each unchanged RunInfo object so rows do not re-render. */
function rebuildRuns(agentId: string): void {
  const previous = runs.get(agentId);
  const next = new Map<string, RunInfo>();
  const previousAbove = aboves.get(agentId);
  const nextAbove = new Map<string, RunAbove>();
  const list = rowsOf(agentId);
  let index = 0;
  while (index < list.length) {
    if (list[index]!.kind !== "card") {
      index++;
      continue;
    }
    let end = index;
    while (end + 1 < list.length && list[end + 1]!.kind === "card") end++;
    const size = end - index + 1;
    if (size >= RUN_MIN) {
      const counts = new Map<string, number>();
      for (let at = index; at <= end; at++) {
        const label = list[at]!.label;
        counts.set(label, (counts.get(label) ?? 0) + 1);
      }
      const summary = [...counts.entries()].sort((a, b) => b[1] - a[1])
        .map(([label, count]) => `${label} ${count}`).join(" · ");
      const runKey = list[index]!.key;
      const live = end === list.length - 1;
      for (let at = index; at <= end; at++) {
        const key = list[at]!.key;
        const info: RunInfo = { runKey, start: at === index, size, live, summary };
        const old = previous?.get(key);
        next.set(key, old && sameRun(old, info) ? old : info);
      }
      const after = list[end + 1];
      if (after) {
        const above: RunAbove = { runKey, hidden: size - 1, live };
        const old = previousAbove?.get(after.key);
        const same = old && old.runKey === above.runKey && old.hidden === above.hidden && old.live === above.live;
        nextAbove.set(after.key, same ? old : above);
      }
    }
    index = end + 1;
  }
  runs.set(agentId, next);
  aboves.set(agentId, nextAbove);
}

function upsert(agentId: string, key: string, at: number, kind: RowKind, label: string = kind): void {
  let rows = agents.get(agentId);
  if (!rows) {
    rows = new Map();
    agents.set(agentId, rows);
  }
  const current = rows.get(key);
  if (current && current.at === at && current.kind === kind && current.label === label) return;
  rows.set(key, {
    key, at, kind, label, seq: current?.seq ?? sequence++,
    node: current?.node, y: current?.y, pull: current?.pull ?? 0,
  });
  publish(agentId);
  scheduleMeasure(agentId);
}

/** Gives a registered row its root, which decides its place. */
function attach(agentId: string, key: string, node: unknown): void {
  const row = agents.get(agentId)?.get(key);
  if (!row || row.node === node) return;
  row.node = node;
  publish(agentId);
  scheduleMeasure(agentId);
}

/** Records a row's pull so its measured y can be read back unpulled. */
export function notePull(agentId: string, key: string, pull: number): void {
  const row = agents.get(agentId)?.get(key);
  if (row) row.pull = pull;
}

const pendingMeasure = new Map<string, ReturnType<typeof setTimeout>>();

interface Measurable {
  measureInWindow(callback: (x: number, y: number, width: number, height: number) => void): void;
}

/** Native: re-measure every row of the agent soon, once per burst of changes. */
export function scheduleMeasure(agentId: string): void {
  if (!NATIVE || pendingMeasure.has(agentId)) return;
  pendingMeasure.set(agentId, setTimeout(() => {
    pendingMeasure.delete(agentId);
    measureAll(agentId);
  }, 60));
}

/**
 * Measures all rows in one pass so their window positions share one scroll
 * offset, then re-sorts; publishes only when the order actually changed.
 */
function measureAll(agentId: string): void {
  const rows = [...(agents.get(agentId)?.values() ?? [])].filter(
    (row) => typeof (row.node as Partial<Measurable> | undefined)?.measureInWindow === "function",
  );
  if (rows.length === 0) return;
  const ys = new Map<string, number>();
  let applied = false;
  const apply = () => {
    if (applied) return;
    applied = true;
    const current = agents.get(agentId);
    if (!current) return;
    const before = rowsOf(agentId).map((row) => row.key).join("|");
    for (const [key, y] of ys) {
      const row = current.get(key);
      if (row) row.y = y;
    }
    sorted.delete(agentId);
    const after = rowsOf(agentId).map((row) => row.key).join("|");
    if (before !== after) publish(agentId);
  };
  let left = rows.length;
  for (const row of rows) {
    (row.node as Measurable).measureInWindow((_x, y) => {
      ys.set(row.key, y + row.pull);
      left -= 1;
      if (left === 0) apply();
    });
  }
  // A view that unmounted mid-measure never answers; use what arrived.
  setTimeout(apply, 400);
}

function remove(agentId: string, key: string): void {
  const rows = agents.get(agentId);
  if (!rows?.delete(key)) return;
  if (rows.size === 0) agents.delete(agentId);
  publish(agentId);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** True when this row and the row right after it are both cards. */
export function cardFollows(agentId: string, key: string): boolean {
  const list = rowsOf(agentId);
  const index = list.findIndex((row) => row.key === key);
  if (index < 0 || index === list.length - 1) return false;
  return list[index]!.kind === "card" && list[index + 1]!.kind === "card";
}

export interface RowGap {
  /** The style the row's root takes (tight above another card). */
  style: ViewStyle | undefined;
  /** Ref callback for the row's root: the root decides the row's place. */
  ref: (node: unknown) => void;
  /** Native: re-measure positions when the row's layout changes. */
  onLayout: (() => void) | undefined;
}

/**
 * Registers a row. `kind: null` keeps the row out (a renderer that draws
 * nothing). `at` is read once and only breaks ties before the row's root is
 * attached.
 */
export function useRowGap(
  agentId: string,
  key: string,
  at: number,
  kind: RowKind | null,
  label?: string,
): RowGap {
  const arrival = useRef<{ key: string; at: number } | null>(null);
  if (arrival.current?.key !== key) arrival.current = { key, at };
  const firstAt = arrival.current.at;
  const node = useRef<unknown>(null);

  useLayoutEffect(() => {
    if (kind === null) remove(agentId, key);
    else {
      upsert(agentId, key, firstAt, kind, label);
      if (node.current) attach(agentId, key, node.current);
    }
  }, [agentId, key, firstAt, kind, label]);
  useLayoutEffect(() => () => remove(agentId, key), [agentId, key]);

  const ref = useCallback((value: unknown) => {
    node.current = value;
    if (value) attach(agentId, key, value);
  }, [agentId, key]);
  const onLayout = useMemo(() => (NATIVE ? () => scheduleMeasure(agentId) : undefined), [agentId]);

  const getSnapshot = useCallback(() => cardFollows(agentId, key), [agentId, key]);
  const tight = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return { style: tight ? TIGHT : undefined, ref, onLayout };
}

const TIGHT: ViewStyle = { marginBottom: -CARD_GAP_TAKEBACK };

/** The run this row belongs to, or null when it is in no foldable run. */
export function runOf(agentId: string, key: string): RunInfo | null {
  return runs.get(agentId)?.get(key) ?? null;
}

/** Folded: the reader's choice, else folded once something follows the run. */
export function runFolded(info: RunInfo): boolean {
  return folded.get(info.runKey) ?? !info.live;
}

export function setRunFolded(agentId: string, runKey: string, value: boolean): void {
  folded.set(runKey, value);
  for (const listener of listeners) listener();
}

/** This row's run and whether it is folded; null outside a foldable run. */
export function useRun(agentId: string, key: string, enabled: boolean): { info: RunInfo; folded: boolean } | null {
  const getInfo = useCallback(() => (enabled ? runOf(agentId, key) : null), [agentId, key, enabled]);
  const info = useSyncExternalStore(subscribe, getInfo, getInfo);
  const getFolded = useCallback(() => (info ? runFolded(info) : false), [info]);
  const isFolded = useSyncExternalStore(subscribe, getFolded, getFolded);
  return info ? { info, folded: isFolded } : null;
}

/** The run right above this row, or null. */
export function runAbove(agentId: string, key: string): RunAbove | null {
  return aboves.get(agentId)?.get(key) ?? null;
}

/**
 * How far this row pulls itself up to close a folded run's blank space above
 * it: the hidden wrappers' margins, capped below the row's own height (a
 * wrapper cannot shrink below zero, and the row must not cover the header).
 */
export function useRunAbovePull(agentId: string, key: string, enabled: boolean, height: number): number {
  const getAbove = useCallback(() => (enabled ? runAbove(agentId, key) : null), [agentId, key, enabled]);
  const above = useSyncExternalStore(subscribe, getAbove, getAbove);
  const getFolded = useCallback(
    () => (above ? folded.get(above.runKey) ?? !above.live : false),
    [above],
  );
  const isFolded = useSyncExternalStore(subscribe, getFolded, getFolded);
  if (!above || !isFolded) return 0;
  return Math.max(0, Math.min(above.hidden * HOST_ITEM_GAP, height - 1));
}

/** For tests. */
export function resetRowGaps(): void {
  agents.clear();
  sorted.clear();
  runs.clear();
  aboves.clear();
  folded.clear();
  sequence = 0;
}

/** For tests: register without React. */
export const rowGapStore = { upsert, remove, attach };
