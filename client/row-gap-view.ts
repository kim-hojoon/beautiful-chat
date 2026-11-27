import { createElement, useCallback, useLayoutEffect, useRef } from "react";
import type { ComponentType } from "react";
import { Platform, View } from "react-native";
import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { setRunFolded, useRowGap, useRun, type RowKind } from "./row-gap";
import { setHostRowHidden } from "./host-row";
import { RunHeader } from "./components/run-header";
import { useThemeTokens } from "./components/theme-tokens";
import { useEnhancerPreferences } from "./preferences";

/**
 * Local patch: wraps a timeline renderer so its row joins the card run in
 * `row-gap.ts`.
 *
 * - Web can compact consecutive cards inside the host DOM.
 * - A run of `RUN_MIN`+ cards folds behind one header on its first card. It
 *   stays open while it is the live tail and folds once a reply follows,
 *   unless the reader chose otherwise.
 * - Folded members keep a measurable root. Native list cells own their
 *   spacing so recycled or unmounted siblings never shift another cell.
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
  // iOS groups work before virtualization; the remaining plugin rows (for
  // example, a photo) must stay visible regardless of which cells are mounted.
  if (Platform.OS === "ios") return Component;

  function RowGapped(props: PluginTimelineItemProps<Data>) {
    const { agentId } = props;
    const key = keyOf(props);
    const label = labelOf?.(props);
    const gap = useRowGap(agentId, key, props.timestamp.getTime(), kind, label);
    const run = useRun(agentId, key, kind === "card");
    const root = useRef<unknown>(null);
    const gapRef = gap.ref;
    const setRoot = useCallback((node: unknown) => {
      root.current = node;
      gapRef(node);
    }, [gapRef]);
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
      if (runKey) setRunFolded(agentId, runKey, !folded);
    }, [agentId, runKey, folded]);
    const preferences = useEnhancerPreferences();
    const tokens = useThemeTokens(props.theme.colors, preferences);

    const layoutProps = { ref: setRoot, onLayout: gap.onLayout, collapsable: false };
    if (hidden) return createElement(View, layoutProps);
    const header = run?.info.start
      ? createElement(RunHeader, { info: run.info, folded, onToggle: toggle, tokens })
      : null;
    const showCard = !(run?.info.start && folded);
    const gapStyle = showCard ? gap.style : undefined;
    return createElement(
      View,
      { ...layoutProps, style: gapStyle },
      header,
      showCard ? createElement(Component, props) : null,
    );
  }
  RowGapped.displayName = `RowGap(${Component?.displayName ?? Component?.name ?? "Row"})`;
  return RowGapped;
}
