import { createElement } from "react";
import type { ComponentType } from "react";
import { View } from "react-native";
import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { useRowGap, type RowKind } from "./row-gap";

/**
 * Local patch: wraps a timeline renderer so its row joins the card run in
 * `row-gap.ts`. The wrapper View is always drawn, so a row turning tight or
 * loose never remounts the card (and never loses its open state).
 */
export function withRowGap<Data>(
  Component: ComponentType<PluginTimelineItemProps<Data>>,
  kind: RowKind,
  keyOf: (props: PluginTimelineItemProps<Data>) => string,
): ComponentType<PluginTimelineItemProps<Data>> {
  function RowGapped(props: PluginTimelineItemProps<Data>) {
    const style = useRowGap(props.agentId, keyOf(props), props.timestamp.getTime(), kind);
    return createElement(View, { style }, createElement(Component, props));
  }
  RowGapped.displayName = `RowGap(${Component?.displayName ?? Component?.name ?? "Row"})`;
  return RowGapped;
}
