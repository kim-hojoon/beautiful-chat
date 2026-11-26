import { createElement, useCallback, useLayoutEffect, useRef, useState } from "react";
import type { ComponentType } from "react";
import { View } from "react-native";
import type { LayoutChangeEvent, ViewStyle } from "react-native";
import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { setRunFolded, useRowGap, useRun, useRunAbovePull, type RowKind } from "./row-gap";
import { HIDES_HOST_ROWS, setHostRowHidden } from "./host-row";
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
 * - A folded member renders nothing. On web it hides the host's wrapper; on
 *   native the row after the run pulls itself up over the wrappers' margins.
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
    const run = useRun(props.agentId, key, kind === "card");
    const [height, setHeight] = useState(0);
    const pull = useRunAbovePull(props.agentId, key, !HIDES_HOST_ROWS && kind === "prose", height);
    const onLayout = useCallback((event: LayoutChangeEvent) => {
      setHeight(event.nativeEvent.layout.height);
    }, []);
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
    const style: ViewStyle | undefined = pull > 0 ? { ...gapStyle, marginTop: -pull } : showCard ? gapStyle : undefined;
    return createElement(
      View,
      { ref: root, style, onLayout: HIDES_HOST_ROWS || kind !== "prose" ? undefined : onLayout },
      header,
      showCard ? createElement(Component, props) : null,
    );
  }
  RowGapped.displayName = `RowGap(${Component?.displayName ?? Component?.name ?? "Row"})`;
  return RowGapped;
}
