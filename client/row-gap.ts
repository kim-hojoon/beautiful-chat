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
}

const agents = new Map<string, Map<string, Row>>();
const sorted = new Map<string, Row[]>();
const listeners = new Set<() => void>();
let sequence = 0;

function publish(agentId: string): void {
  sorted.delete(agentId);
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

function upsert(agentId: string, key: string, at: number, kind: RowKind): void {
  let rows = agents.get(agentId);
  if (!rows) {
    rows = new Map();
    agents.set(agentId, rows);
  }
  const current = rows.get(key);
  if (current && current.at === at && current.kind === kind) return;
  rows.set(key, { key, at, kind, seq: current?.seq ?? sequence++ });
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
export function useRowGap(agentId: string, key: string, at: number, kind: RowKind | null): ViewStyle | undefined {
  const arrival = useRef<{ key: string; at: number } | null>(null);
  if (arrival.current?.key !== key) arrival.current = { key, at };
  const firstAt = arrival.current.at;

  useLayoutEffect(() => {
    if (kind === null) return undefined;
    upsert(agentId, key, firstAt, kind);
    return () => remove(agentId, key);
  }, [agentId, key, firstAt, kind]);

  const getSnapshot = useCallback(() => cardFollows(agentId, key), [agentId, key]);
  const tight = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return tight ? TIGHT : undefined;
}

const TIGHT: ViewStyle = { marginBottom: -CARD_GAP_TAKEBACK };

/** For tests. */
export function resetRowGaps(): void {
  agents.clear();
  sorted.clear();
  sequence = 0;
}

/** For tests: register without React. */
export const rowGapStore = { upsert, remove };
