import { Platform } from "react-native";

/**
 * Local patch: hide the host's own wrapper around a plugin row.
 *
 * Paseo wraps every timeline item in a `streamItemWrapper` View (centred,
 * capped at the content width) with a 16pt bottom margin under every plugin
 * item. A row that draws nothing still keeps that margin, so a folded run of
 * twelve cards would leave ~180pt of blank space. On web the wrapper is a DOM
 * element, so a folded member hides it outright; native hosts have no such
 * handle: there the row after a folded run pulls itself up over the blank
 * space instead (`useRunAbovePull` in `row-gap.ts`).
 */
export const HIDES_HOST_ROWS = Platform.OS === "web";

const MAX_DEPTH = 12;

function hostWrapper(node: unknown): HTMLElement | null {
  if (!HIDES_HOST_ROWS || typeof HTMLElement === "undefined" || !(node instanceof HTMLElement)) return null;
  let element = node.parentElement;
  for (let depth = 0; element && depth < MAX_DEPTH; depth++, element = element.parentElement) {
    const style = window.getComputedStyle(element);
    // The nearest centred, width-capped box is the item wrapper. Its bottom
    // margin is the host's gap (16, or 0 on the last item); anything else is
    // not the wrapper, and hiding the wrong box could blank the whole chat.
    if (style.alignSelf === "center" && style.maxWidth !== "none") {
      return style.marginBottom === "16px" || style.marginBottom === "0px" ? element : null;
    }
  }
  return null;
}

/** Shows or hides the host wrapper around the row whose root is `node`. */
export function setHostRowHidden(node: unknown, hidden: boolean): void {
  const wrapper = hostWrapper(node);
  if (!wrapper) return;
  const display = hidden ? "none" : "";
  if (wrapper.style.display !== display) wrapper.style.display = display;
}
