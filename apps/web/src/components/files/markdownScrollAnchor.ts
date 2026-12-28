import { useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";

import { observeResize } from "~/lib/observeResize";

const VISIBILITY_EPSILON_PX = 2;
const SETTLED_DELTA_PX = 0.75;
const STABLE_FRAMES_REQUIRED = 2;
const MAX_RESTORE_FRAMES = 18;

const FALLBACK_ELEMENT_SELECTOR = "h1, h2, h3, h4, h5, h6, p, li, pre, tr, blockquote, img, hr";

export type MarkdownScrollAnchor =
  | { readonly kind: "top" }
  | {
      readonly kind: "text";
      readonly node: Text;
      readonly offset: number;
      readonly endOffset: number;
      readonly offsetFromViewportTop: number;
      readonly chunkIndex: number | null;
    }
  | {
      readonly kind: "element";
      readonly element: HTMLElement;
      readonly offsetFromViewportTop: number;
      readonly chunkIndex: number | null;
    };

function measureTextCharRect(
  range: Range,
  node: Text,
  offset: number,
  endOffset: number,
): DOMRect | null {
  const length = node.data.length;
  if (length === 0 || offset < 0 || offset >= length) return null;
  const clampedEnd = Math.min(length, Math.max(offset + 1, endOffset));
  range.setStart(node, offset);
  range.setEnd(node, clampedEnd);
  const rect = range.getBoundingClientRect();
  return rect.height > 0 ? rect : null;
}

function advanceCodePoint(text: string, index: number): number {
  const code = text.codePointAt(index);
  return code !== undefined && code > 0xffff ? Math.min(text.length, index + 2) : index + 1;
}

function findFirstVisibleTextAnchorInRow(
  row: HTMLElement,
  viewportTop: number,
  viewportBottom: number,
  chunkIndex: number | null,
): MarkdownScrollAnchor | null {
  const doc = row.ownerDocument;
  const range = doc.createRange();
  const walker = doc.createTreeWalker(row, NodeFilter.SHOW_TEXT);

  let current = walker.nextNode();
  while (current !== null) {
    const textNode = current as Text;
    const text = textNode.data;
    if (text.trim().length > 0) {
      range.selectNodeContents(textNode);
      const nodeRect = range.getBoundingClientRect();
      if (nodeRect.height > 0) {
        if (nodeRect.top >= viewportBottom) {
          break;
        }
        if (nodeRect.bottom > viewportTop + VISIBILITY_EPSILON_PX) {
          let index = 0;
          if (nodeRect.top < viewportTop - VISIBILITY_EPSILON_PX) {
            // range(0, mid + 1).bottom is monotonically non-decreasing across wrapped lines.
            let low = 0;
            let high = text.length - 1;
            while (low < high) {
              const mid = (low + high) >> 1;
              range.setStart(textNode, 0);
              range.setEnd(textNode, mid + 1);
              if (range.getBoundingClientRect().bottom > viewportTop + VISIBILITY_EPSILON_PX) {
                high = mid;
              } else {
                low = mid + 1;
              }
            }
            index = low;
          }

          while (index < text.length && /\s/.test(text[index]!)) {
            index += 1;
          }
          if (index < text.length) {
            const endOffset = advanceCodePoint(text, index);
            const charRect = measureTextCharRect(range, textNode, index, endOffset);
            if (charRect && charRect.bottom > viewportTop + VISIBILITY_EPSILON_PX) {
              return {
                kind: "text",
                node: textNode,
                offset: index,
                endOffset,
                offsetFromViewportTop: charRect.top - viewportTop,
                chunkIndex,
              };
            }
          }
        }
      }
    }
    current = walker.nextNode();
  }

  return null;
}

function findFirstVisibleElementAnchorInRow(
  row: HTMLElement,
  viewportTop: number,
  viewportBottom: number,
  chunkIndex: number | null,
): MarkdownScrollAnchor | null {
  for (const element of row.querySelectorAll<HTMLElement>(FALLBACK_ELEMENT_SELECTOR)) {
    if (element.classList.contains("sr-only")) continue;
    const rect = element.getBoundingClientRect();
    if (rect.height <= 0) continue;
    if (rect.top >= viewportBottom) break;
    if (rect.bottom > viewportTop + VISIBILITY_EPSILON_PX) {
      return {
        kind: "element",
        element,
        offsetFromViewportTop: rect.top - viewportTop,
        chunkIndex,
      };
    }
  }
  return null;
}

/** Captures the exact first visible line (or block) at the top of a Markdown scroll viewport. */
export function captureMarkdownTopAnchor(scrollElement: HTMLElement): MarkdownScrollAnchor | null {
  if (scrollElement.scrollTop <= 1) {
    return { kind: "top" };
  }

  const viewportRect = scrollElement.getBoundingClientRect();
  if (viewportRect.height <= 0) return null;

  const viewportTop = viewportRect.top;
  const viewportBottom = viewportRect.bottom;
  const rows = Array.from(
    scrollElement.querySelectorAll<HTMLElement>("[data-markdown-find-row]"),
  ).sort((a, b) => Number(a.dataset.markdownFindRow) - Number(b.dataset.markdownFindRow));

  for (const row of rows) {
    const rowRect = row.getBoundingClientRect();
    if (rowRect.bottom <= viewportTop + VISIBILITY_EPSILON_PX) continue;
    if (rowRect.top >= viewportBottom) break;

    const rawChunk = row.dataset.markdownFindRow;
    const parsedChunk = rawChunk !== undefined ? Number(rawChunk) : Number.NaN;
    const chunkIndex = Number.isFinite(parsedChunk) ? parsedChunk : null;

    const textAnchor = findFirstVisibleTextAnchorInRow(
      row,
      viewportTop,
      viewportBottom,
      chunkIndex,
    );
    if (textAnchor) return textAnchor;

    const elementAnchor = findFirstVisibleElementAnchorInRow(
      row,
      viewportTop,
      viewportBottom,
      chunkIndex,
    );
    if (elementAnchor) return elementAnchor;
  }

  return null;
}

/** Measures the vertical pixel delta needed to return `anchor` to its original viewport offset. */
export function measureAnchorScrollDelta(
  scrollElement: HTMLElement,
  anchor: MarkdownScrollAnchor,
): number | null {
  if (anchor.kind === "top") {
    return -scrollElement.scrollTop;
  }

  const viewportTop = scrollElement.getBoundingClientRect().top;

  if (anchor.kind === "text") {
    if (!anchor.node.isConnected) return null;
    const range = anchor.node.ownerDocument.createRange();
    const rect = measureTextCharRect(range, anchor.node, anchor.offset, anchor.endOffset);
    if (rect) {
      return rect.top - viewportTop - anchor.offsetFromViewportTop;
    }
    const parent = anchor.node.parentElement;
    if (!parent?.isConnected) return null;
    return parent.getBoundingClientRect().top - viewportTop - anchor.offsetFromViewportTop;
  }

  if (!anchor.element.isConnected) return null;
  return anchor.element.getBoundingClientRect().top - viewportTop - anchor.offsetFromViewportTop;
}

/** Adjusts `scrollElement.scrollTop` to restore `anchor`. Returns whether position changed. */
export function applyMarkdownTopAnchor(
  scrollElement: HTMLElement,
  anchor: MarkdownScrollAnchor,
): { readonly connected: boolean; readonly appliedDelta: number } {
  const delta = measureAnchorScrollDelta(scrollElement, anchor);
  if (delta === null) {
    return { connected: false, appliedDelta: 0 };
  }
  if (Math.abs(delta) < SETTLED_DELTA_PX) {
    return { connected: true, appliedDelta: 0 };
  }
  const previous = scrollElement.scrollTop;
  const maxScrollTop = Math.max(0, scrollElement.scrollHeight - scrollElement.clientHeight);
  const next = Math.min(maxScrollTop, Math.max(0, previous + delta));
  scrollElement.scrollTop = next;
  return { connected: true, appliedDelta: scrollElement.scrollTop - previous };
}

/**
 * Keeps the top visible line pinned when a Markdown scroll surface reflows (for example when
 * toggling or resizing the TOC sidebar, resizing the panel, or changing the preview font scale).
 */
export function usePreserveMarkdownTopLine(options: {
  readonly scrollElement: HTMLElement | null;
  readonly resetKey: string;
  readonly layoutTrigger: string;
}) {
  const { scrollElement, resetKey, layoutTrigger } = options;
  const anchorRef = useRef<MarkdownScrollAnchor | null>(null);
  const lastWidthRef = useRef<number | null>(null);
  const lastLayoutTriggerRef = useRef(layoutTrigger);
  const lastResetKeyRef = useRef(resetKey);
  const restoringRef = useRef(false);
  const restoreFrameRef = useRef<number | null>(null);
  const captureFrameRef = useRef<number | null>(null);

  const cancelRestore = () => {
    const view = scrollElement?.ownerDocument.defaultView;
    if (restoreFrameRef.current !== null) {
      view?.cancelAnimationFrame(restoreFrameRef.current);
      restoreFrameRef.current = null;
    }
    if (captureFrameRef.current !== null) {
      view?.cancelAnimationFrame(captureFrameRef.current);
      captureFrameRef.current = null;
    }
    restoringRef.current = false;
  };

  const scheduleCapture = () => {
    if (!scrollElement || restoringRef.current) return;
    const view = scrollElement.ownerDocument.defaultView;
    if (!view) {
      anchorRef.current = captureMarkdownTopAnchor(scrollElement);
      return;
    }
    if (captureFrameRef.current !== null) {
      view.cancelAnimationFrame(captureFrameRef.current);
    }
    captureFrameRef.current = view.requestAnimationFrame(() => {
      captureFrameRef.current = null;
      if (restoringRef.current || !scrollElement.isConnected) return;
      anchorRef.current = captureMarkdownTopAnchor(scrollElement);
    });
  };

  const startRestore = useEffectEvent((element: HTMLElement) => {
    const anchor = anchorRef.current;
    if (!anchor) return;

    const view = element.ownerDocument.defaultView;
    if (captureFrameRef.current !== null) {
      view?.cancelAnimationFrame(captureFrameRef.current);
      captureFrameRef.current = null;
    }
    if (restoreFrameRef.current !== null) {
      view?.cancelAnimationFrame(restoreFrameRef.current);
      restoreFrameRef.current = null;
    }
    restoringRef.current = true;

    applyMarkdownTopAnchor(element, anchor);

    if (!view) {
      restoringRef.current = false;
      return;
    }

    let stableFrames = 0;
    let remainingFrames = MAX_RESTORE_FRAMES;

    const step = () => {
      restoreFrameRef.current = null;
      if (!restoringRef.current || !element.isConnected) {
        restoringRef.current = false;
        return;
      }
      const currentAnchor = anchorRef.current;
      if (!currentAnchor) {
        restoringRef.current = false;
        return;
      }
      const result = applyMarkdownTopAnchor(element, currentAnchor);
      if (result.connected && Math.abs(result.appliedDelta) < SETTLED_DELTA_PX) {
        stableFrames += 1;
      } else {
        stableFrames = 0;
      }
      remainingFrames -= 1;
      if (stableFrames >= STABLE_FRAMES_REQUIRED || remainingFrames <= 0) {
        restoringRef.current = false;
        return;
      }
      restoreFrameRef.current = view.requestAnimationFrame(step);
    };

    restoreFrameRef.current = view.requestAnimationFrame(step);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restores DOM scrollTop to the previously visible top line synchronously after TOC/font layout reflows or resets on file change
  useLayoutEffect(() => {
    const view = scrollElement?.ownerDocument.defaultView;
    if (lastResetKeyRef.current !== resetKey) {
      lastResetKeyRef.current = resetKey;
      lastLayoutTriggerRef.current = layoutTrigger;
      anchorRef.current = null;
      lastWidthRef.current = null;
      if (restoreFrameRef.current !== null) {
        view?.cancelAnimationFrame(restoreFrameRef.current);
        restoreFrameRef.current = null;
      }
      if (captureFrameRef.current !== null) {
        view?.cancelAnimationFrame(captureFrameRef.current);
        captureFrameRef.current = null;
      }
      restoringRef.current = false;
      if (scrollElement) {
        anchorRef.current = captureMarkdownTopAnchor(scrollElement);
      }
      return;
    }

    const previousTrigger = lastLayoutTriggerRef.current;
    lastLayoutTriggerRef.current = layoutTrigger;
    if (!scrollElement) return;
    if (previousTrigger !== layoutTrigger && anchorRef.current !== null) {
      startRestore(scrollElement);
    } else if (anchorRef.current === null) {
      anchorRef.current = captureMarkdownTopAnchor(scrollElement);
    }
  }, [resetKey, layoutTrigger, scrollElement]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- attaches DOM scroll, user-input, and ResizeObserver listeners to keep the top visible line pinned across width changes
  useEffect(() => {
    if (!scrollElement) return;
    const view = scrollElement.ownerDocument.defaultView;
    lastWidthRef.current = Math.round(scrollElement.clientWidth);
    if (anchorRef.current === null) {
      anchorRef.current = captureMarkdownTopAnchor(scrollElement);
    }

    const stopPendingFrames = () => {
      if (restoreFrameRef.current !== null) {
        view?.cancelAnimationFrame(restoreFrameRef.current);
        restoreFrameRef.current = null;
      }
      if (captureFrameRef.current !== null) {
        view?.cancelAnimationFrame(captureFrameRef.current);
        captureFrameRef.current = null;
      }
      restoringRef.current = false;
    };

    const handleUserInteraction = () => {
      if (restoringRef.current) {
        stopPendingFrames();
      }
    };
    const handleScroll = () => {
      if (restoringRef.current) return;
      anchorRef.current = captureMarkdownTopAnchor(scrollElement);
    };

    scrollElement.addEventListener("scroll", handleScroll, { passive: true });
    scrollElement.addEventListener("wheel", handleUserInteraction, { passive: true });
    scrollElement.addEventListener("touchstart", handleUserInteraction, { passive: true });
    scrollElement.addEventListener("pointerdown", handleUserInteraction, { passive: true });
    scrollElement.addEventListener("keydown", handleUserInteraction);

    const stopResize = observeResize(scrollElement, () => {
      const nextWidth = Math.round(scrollElement.clientWidth);
      const previousWidth = lastWidthRef.current;
      lastWidthRef.current = nextWidth;
      if (previousWidth !== null && nextWidth > 0 && nextWidth !== previousWidth) {
        startRestore(scrollElement);
      }
    });

    return () => {
      scrollElement.removeEventListener("scroll", handleScroll);
      scrollElement.removeEventListener("wheel", handleUserInteraction);
      scrollElement.removeEventListener("touchstart", handleUserInteraction);
      scrollElement.removeEventListener("pointerdown", handleUserInteraction);
      scrollElement.removeEventListener("keydown", handleUserInteraction);
      stopResize();
      stopPendingFrames();
    };
  }, [scrollElement]);

  return {
    cancelRestore,
    scheduleCapture,
  };
}
