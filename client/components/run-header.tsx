import React, { useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Glyph } from "./glyph";
import { Rotate } from "./motion";
import { PulseDot } from "./pulse-dot";
import { radius } from "./theme-tokens";
import type { ExtendedThemeTokens } from "./theme-tokens";
import { unselectable } from "./selection";
import type { RunInfo } from "../row-gap";

interface RunHeaderProps {
  info: RunInfo;
  folded: boolean;
  onToggle: () => void;
  tokens: ExtendedThemeTokens;
}

/**
 * Local patch: one quiet row over a run of tool and reasoning cards. Folded,
 * it stands in for the whole run ("12 steps  shell 8 · reasoning 4"); open, it
 * sits above the first card so the run can be folded again. Deliberately
 * lighter than a card (no fill, dashed hairline) so it reads as a divider, not
 * as another step.
 */
export function RunHeader({ info, folded, onToggle, tokens }: RunHeaderProps) {
  const styles = useMemo(
    () =>
      StyleSheet.create({
        row: {
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          marginVertical: 4,
          paddingHorizontal: 10,
          paddingVertical: 5,
          borderRadius: radius.card,
          borderWidth: 1,
          borderStyle: "dashed",
          borderColor: tokens.borderSubtle,
          ...unselectable,
        },
        count: {
          fontFamily: tokens.fontUi,
          fontSize: tokens.fs(11.5),
          fontWeight: "600",
          color: tokens.foregroundMuted,
        },
        summary: {
          flex: 1,
          fontFamily: tokens.fontUi,
          fontSize: tokens.fs(11),
          color: tokens.foregroundSubtle,
        },
      }),
    [tokens],
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: !folded }}
      accessibilityLabel={`${info.size} steps, ${info.summary}`}
      onPress={onToggle}
      style={styles.row}
    >
      <Rotate active={!folded} degrees={90}>
        <Glyph name="ChevronRight" size={13} color={tokens.foregroundMuted} />
      </Rotate>
      <Glyph name="Layers" size={12} color={tokens.foregroundSubtle} />
      <Text style={styles.count}>{info.size} steps</Text>
      <Text style={styles.summary} numberOfLines={1}>
        {info.summary}
      </Text>
      {info.live ? (
        <View>
          <PulseDot color={tokens.accent} size={6} />
        </View>
      ) : null}
    </Pressable>
  );
}
