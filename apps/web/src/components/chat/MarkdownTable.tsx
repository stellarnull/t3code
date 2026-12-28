import { T, useGT } from "gt-react";
import { CheckIcon, CopyIcon } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { observeResize } from "../../lib/observeResize";
import {
  serializeTableElementForChat,
  serializeTableElementToCsv,
  serializeTableElementToHtml,
  serializeTableElementToMarkdown,
} from "@t3tools/shared/markdownClipboard";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { ScrollArea } from "../ui/scroll-area";
import { reportMarkdownActionFailure, type TableCopyFormat } from "./markdownActionFailure";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

type TableTextFormat = Exclude<TableCopyFormat, "png" | "chat">;

const MIN_THUMB_WIDTH_PX = 32;
const OVERFLOW_EPSILON_PX = 1;

const TABLE_COPY_SERIALIZERS: Record<TableTextFormat, (table: Element) => string> = {
  markdown: serializeTableElementToMarkdown,
  csv: serializeTableElementToCsv,
  html: serializeTableElementToHtml,
};

// Loaded on first use; the clipboard write still starts inside the click.
const renderTablePng = (table: HTMLTableElement) =>
  import("./tablePng").then((module) => module.renderTablePng(table));

function computeThumbMetrics(viewport: HTMLElement, railWidth: number) {
  const { clientWidth, scrollWidth, scrollLeft } = viewport;
  const maxScrollLeft = Math.max(0, scrollWidth - clientWidth);
  const hasOverflow = maxScrollLeft > OVERFLOW_EPSILON_PX;
  if (!hasOverflow || railWidth <= 0 || scrollWidth <= 0) {
    return { hasOverflow, maxScrollLeft, thumbWidth: 0, maxThumbTravel: 0, thumbOffset: 0 };
  }
  const thumbWidth = Math.max(
    MIN_THUMB_WIDTH_PX,
    Math.min(railWidth, (clientWidth / scrollWidth) * railWidth),
  );
  const maxThumbTravel = Math.max(0, railWidth - thumbWidth);
  const thumbOffset = maxScrollLeft > 0 ? (scrollLeft / maxScrollLeft) * maxThumbTravel : 0;
  return { hasOverflow, maxScrollLeft, thumbWidth, maxThumbTravel, thumbOffset };
}

export function MarkdownTable({ children, ...props }: ComponentProps<"table">) {
  const gt = useGT();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [railElement, setRailElement] = useState<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const [hasHorizontalOverflow, setHasHorizontalOverflow] = useState(false);
  const dragStateRef = useRef<{
    readonly pointerId: number;
    readonly startClientX: number;
    readonly startScrollLeft: number;
    readonly maxScrollLeft: number;
    readonly maxThumbTravel: number;
  } | null>(null);

  const {
    copyToClipboard,
    copyPngToClipboard,
    isCopied: copied,
  } = useCopyToClipboard<TableCopyFormat>({
    timeout: 1200,
    onError: (cause, format) =>
      reportMarkdownActionFailure({ operation: "copy-table", format }, cause),
  });
  const copyLabel = copied ? gt`Copied` : gt`Copy table`;
  // Insecure origins (plain http over a LAN or tailnet) have no async clipboard for images.
  const canCopyPng =
    typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs the sticky horizontal scrollbar visibility and thumb geometry with DOM table overflow and scrollLeft
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const viewport = container.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]');
    const table = container.querySelector<HTMLElement>("table");
    if (!viewport) return;

    const sync = () => {
      const thumb = thumbRef.current;
      const railWidth = railElement?.clientWidth ?? 0;
      const metrics = computeThumbMetrics(viewport, railWidth);
      setHasHorizontalOverflow((previous) =>
        previous === metrics.hasOverflow ? previous : metrics.hasOverflow,
      );
      if (thumb && metrics.hasOverflow && railWidth > 0) {
        thumb.style.width = `${metrics.thumbWidth}px`;
        thumb.style.transform = `translateX(${metrics.thumbOffset}px)`;
      }
    };

    sync();
    viewport.addEventListener("scroll", sync, { passive: true });
    const stopViewportResize = observeResize(viewport, sync);
    const stopTableResize = table ? observeResize(table, sync) : () => {};
    const stopRailResize = railElement ? observeResize(railElement, sync) : () => {};

    return () => {
      viewport.removeEventListener("scroll", sync);
      stopViewportResize();
      stopTableResize();
      stopRailResize();
    };
  }, [railElement]);

  const handleRailPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const container = containerRef.current;
    const rail = railElement;
    const thumb = thumbRef.current;
    if (!container || !rail || !thumb) return;
    const viewport = container.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]');
    if (!viewport) return;

    const metrics = computeThumbMetrics(viewport, rail.clientWidth);
    if (!metrics.hasOverflow || metrics.maxThumbTravel <= 0) return;

    event.preventDefault();
    rail.setPointerCapture(event.pointerId);

    let startScrollLeft = viewport.scrollLeft;
    if (event.target !== thumb) {
      const railRect = rail.getBoundingClientRect();
      const clickX = event.clientX - railRect.left;
      const targetOffset = Math.min(
        metrics.maxThumbTravel,
        Math.max(0, clickX - metrics.thumbWidth / 2),
      );
      startScrollLeft = (targetOffset / metrics.maxThumbTravel) * metrics.maxScrollLeft;
      viewport.scrollLeft = startScrollLeft;
    }

    dragStateRef.current = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startScrollLeft,
      maxScrollLeft: metrics.maxScrollLeft,
      maxThumbTravel: metrics.maxThumbTravel,
    };
  };

  const handleRailPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const viewport = containerRef.current?.querySelector<HTMLElement>(
      '[data-slot="scroll-area-viewport"]',
    );
    if (!viewport) return;
    const deltaX = event.clientX - drag.startClientX;
    const nextScrollLeft =
      drag.startScrollLeft + (deltaX / drag.maxThumbTravel) * drag.maxScrollLeft;
    viewport.scrollLeft = Math.min(drag.maxScrollLeft, Math.max(0, nextScrollLeft));
  };

  const handleRailPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragStateRef.current = null;
    if (railElement?.hasPointerCapture(event.pointerId)) {
      railElement.releasePointerCapture(event.pointerId);
    }
  };

  const handleCopy = (format: TableTextFormat) => {
    const table = containerRef.current?.querySelector("table");
    if (!table) return;
    const text = TABLE_COPY_SERIALIZERS[format](table);
    // Plain-text targets get the markup; rich targets (mail, docs, wikis) paste a real table.
    copyToClipboard(
      text,
      format,
      format === "html" ? { "text/html": `<meta charset="utf-8">${text}` } : undefined,
      { requireHtml: format === "html" },
    );
  };

  const handleCopyForChat = () => {
    const table = containerRef.current?.querySelector("table");
    if (!table) return;
    const { text, html } = serializeTableElementForChat(table);
    copyToClipboard(text, "chat", { "text/html": html });
  };

  const handleCopyPng = () => {
    const table = containerRef.current?.querySelector("table");
    if (!table) return;
    copyPngToClipboard(() => renderTablePng(table), "png");
  };

  return (
    <div ref={containerRef} className="chat-markdown-table-container">
      <ScrollArea radius="none" chainVerticalScroll scrollFade className="w-full max-w-full">
        <table {...props}>{children}</table>
      </ScrollArea>
      {hasHorizontalOverflow ? (
        <div
          data-markdown-table-sticky-scrollbar=""
          aria-label={gt`Scroll table horizontally`}
          className="sticky bottom-1 z-10 mt-1 flex h-4 items-center rounded-full border border-border/50 bg-background/85 px-1.5 shadow-xs backdrop-blur-xs select-none"
        >
          <div
            ref={setRailElement}
            className="relative flex h-full w-full cursor-pointer items-center touch-none"
            onPointerDown={handleRailPointerDown}
            onPointerMove={handleRailPointerMove}
            onPointerUp={handleRailPointerEnd}
            onPointerCancel={handleRailPointerEnd}
          >
            <div
              ref={thumbRef}
              data-markdown-table-sticky-thumb=""
              className="h-2 rounded-full transition-colors"
            />
          </div>
        </div>
      ) : null}
      {/* Stays within the row's px-1: the chat lane clips sideways overflow. */}
      <div className="mt-0.5 -mx-1 flex items-center justify-end select-none">
        <Menu>
          <SharedTooltipTrigger
            render={
              <MenuTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost-muted"
                    size="icon-xs"
                    aria-label={copyLabel}
                  />
                }
              />
            }
            label={copyLabel}
          >
            {copied ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
          </SharedTooltipTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={() => handleCopy("markdown")}>
              <T>Copy as Markdown</T>
            </MenuItem>
            <MenuItem onClick={() => handleCopy("csv")}>
              <T>Copy as CSV</T>
            </MenuItem>
            <MenuItem onClick={() => handleCopy("html")}>
              <T>Copy as HTML</T>
            </MenuItem>
            <MenuItem onClick={handleCopyForChat}>
              <T>Copy for chat apps</T>
            </MenuItem>
            {canCopyPng ? (
              <MenuItem onClick={handleCopyPng}>
                <T>Copy as PNG</T>
              </MenuItem>
            ) : null}
          </MenuPopup>
        </Menu>
      </div>
    </div>
  );
}
