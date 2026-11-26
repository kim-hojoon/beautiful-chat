import { createElement, useCallback, useLayoutEffect, useRef } from "react";
import type { ComponentType } from "react";
import { View } from "react-native";
import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { setRunFolded, useRowGap, useRun, type RowKind } from "./row-gap";
import { FOLDS_RUNS, setHostRowHidden } from "./host-row";
import { RunHeader } from "./components/run-header";
import { useThemeTokens } from "./components/theme-tokens";
import { useEnhancerPreferences } from "./preferences";

/**
 * Local patch: wraps a timeline renderer so its row joins the card run in
 * `row-gap.ts`.
 *
 * - Consecutive cards sit close (`useRowGap`).
 * - A run of `RUN_MIN`+ cards folds behind one header on its first card. It
 *   stays open while it is the live tail and folds once a reply follows,
 *   unless the reader chose otherwise.
 * - A folded member renders nothing and hides the host's wrapper (web only).
 *
 * The children keep fixed slots ([header, card]) so a row joining or leaving
 * a run never remounts its card.
 */
export function withRowGap<Data>(
  Component: ComponentType<PluginTimelineItemProps<Data>>,
  kind: RowKind,
  keyOf: (props: PluginTimelineItemProps<Data>) => string,
  labelOf?: (props: PluginTimelineItemProps<Data>) => string,
): ComponentType<PluginTimelineItemProps<Data>> {
  function RowGapped(props: PluginTimelineItemProps<Data>) {
    const key = keyOf(props);
    const label = labelOf?.(props);
    const gapStyle = useRowGap(props.agentId, key, props.timestamp.getTime(), kind, label);
    const run = useRun(props.agentId, key, FOLDS_RUNS && kind === "card");
    const root = useRef<View>(null);
    const hidden = Boolean(run && run.folded && !run.info.start);
    useLayoutEffect(() => {
      setHostRowHidden(root.current, hidden);
    });
    useLayoutEffect(() => {
      const node = root.current;
      return () => setHostRowHidden(node, false);
    }, []);

    const runKey = run?.info.runKey;
    const folded = run?.folded ?? false;
    const toggle = useCallback(() => {
      if (runKey) setRunFolded(props.agentId, runKey, !folded);
    }, [props.agentId, runKey, folded]);
    const preferences = useEnhancerPreferences();
    const tokens = useThemeTokens(props.theme.colors, preferences);

    if (hidden) return createElement(View, { ref: root });
    const header = run?.info.start
      ? createElement(RunHeader, { info: run.info, folded, onToggle: toggle, tokens })
      : null;
    const showCard = !(run?.info.start && folded);
    return createElement(
      View,
      { ref: root, style: showCard ? gapStyle : undefined },
      header,
      showCard ? createElement(Component, props) : null,
    );
  }
  RowGapped.displayName = `RowGap(${Component?.displayName ?? Component?.name ?? "Row"})`;
  return RowGapped;
}
