import { useCallback, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { ViewStyle } from "react-native";

/**
 * Local patch: draw a run of cards (tool calls, reasoning, checklists) close
 * together while keeping the host's full gap between a card and prose (a
 * reply, a prompt, a notice), so what the agent ran reads apart from what it
 * said.
 *
 * The host gives a renderer no row position (see `timeline-tail.ts`), so every
 * plugin row reports its arrival time and kind here, and a card whose next
 * row is also a card takes back most of the host's 16pt item gap with a
 * negative bottom margin. Rows the host draws itself are not known here.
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
    list = [...(agents.get(agentId)?.values() ?? [])].sort((a, b) => a.at - b.at || a.seq - b.seq);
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
  rows.set(key, { key, at, kind, label, seq: current?.seq ?? sequence++ });
  publish(agentId);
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

/**
 * Registers a row and returns the style its root takes. `kind: null` keeps the
 * row out (a renderer that draws nothing). `at` is read once: the host
 * rewrites a call's timestamp as its result arrives, which must not reorder it.
 */
export function useRowGap(
  agentId: string,
  key: string,
  at: number,
  kind: RowKind | null,
  label?: string,
): ViewStyle | undefined {
  const arrival = useRef<{ key: string; at: number } | null>(null);
  if (arrival.current?.key !== key) arrival.current = { key, at };
  const firstAt = arrival.current.at;

  useLayoutEffect(() => {
    if (kind === null) remove(agentId, key);
    else upsert(agentId, key, firstAt, kind, label);
  }, [agentId, key, firstAt, kind, label]);
  useLayoutEffect(() => () => remove(agentId, key), [agentId, key]);

  const getSnapshot = useCallback(() => cardFollows(agentId, key), [agentId, key]);
  const tight = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return tight ? TIGHT : undefined;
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
export const rowGapStore = { upsert, remove };
