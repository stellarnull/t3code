import {
  findActiveMarkdownHeading,
  type MarkdownHeading,
  type MountedHeadingPosition,
} from "@t3tools/shared/markdownHeadings";
import { T, useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { type CSSProperties, useEffect, useRef, useState } from "react";

import { renderedMarkdownFragmentId } from "~/components/chat/markdownFragments";
import { RightPanelResizeHandle } from "~/components/preview/RightPanelResizeHandle";
import { Button } from "~/components/ui/button";
import { ScrollArea } from "~/components/ui/scroll-area";
import { RESIZABLE_WIDTH_PROPERTY, useResizableWidth } from "~/hooks/useResizableWidth";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";

const MIN_WIDTH = 160;
const MAX_WIDTH = 560;
const DEFAULT_WIDTH = 240;
const CONTENT_MIN_WIDTH = 256;
const STORAGE_KEY = "t3code.markdownTocWidth";

const DEPTH_INDENT_CLASSES = ["pl-2", "pl-5", "pl-8", "pl-11", "pl-14", "pl-16"] as const;

const HEADING_SELECTOR = "h1, h2, h3, h4, h5, h6";

function visibleHeadingElements(row: HTMLElement): HTMLElement[] {
  const result: HTMLElement[] = [];
  for (const element of row.querySelectorAll<HTMLElement>(HEADING_SELECTOR)) {
    if (!element.classList.contains("sr-only")) result.push(element);
  }
  return result;
}

/** Finds the rendered heading element for `heading` inside its mounted chunk row. */
export function findRenderedHeadingElement(
  row: HTMLElement,
  heading: MarkdownHeading,
): HTMLElement | null {
  const elements = visibleHeadingElements(row);
  if (elements.length === 0) return null;

  if (heading.localId) {
    const byId = elements.find(
      (element) => element.id !== "" && renderedMarkdownFragmentId(element.id) === heading.localId,
    );
    if (byId) return byId;
  }

  const byIndex = elements[heading.indexInChunk];
  if (byIndex && byIndex.tagName === `H${heading.level}`) return byIndex;

  const expectedTag = `H${heading.level}`;
  const normalizedTarget = heading.text.replace(/\s+/g, " ").trim();
  const byText = elements.find(
    (element) =>
      element.tagName === expectedTag &&
      (element.textContent ?? "").replace(/\s+/g, " ").trim() === normalizedTarget,
  );
  if (byText) return byText;

  return byIndex ?? null;
}

/** Computes the active TOC heading key from the currently mounted Markdown rows. */
export function resolveActiveHeadingInContainer(
  container: HTMLElement,
  headings: ReadonlyArray<MarkdownHeading>,
): string | null {
  if (headings.length === 0) return null;

  const headingsByChunk = new Map<number, MarkdownHeading[]>();
  for (const heading of headings) {
    const bucket = headingsByChunk.get(heading.chunkIndex);
    if (bucket) bucket.push(heading);
    else headingsByChunk.set(heading.chunkIndex, [heading]);
  }

  const rows = Array.from(container.querySelectorAll<HTMLElement>("[data-markdown-find-row]")).sort(
    (a, b) => Number(a.dataset.markdownFindRow) - Number(b.dataset.markdownFindRow),
  );
  const firstMountedChunkIndex = rows.length > 0 ? Number(rows[0]!.dataset.markdownFindRow) : null;
  const viewportTop = container.getBoundingClientRect().top;
  const mounted: MountedHeadingPosition[] = [];

  for (const row of rows) {
    const chunkIndex = Number(row.dataset.markdownFindRow);
    const chunkHeadings = headingsByChunk.get(chunkIndex);
    if (!chunkHeadings) continue;
    for (const heading of chunkHeadings) {
      const element = findRenderedHeadingElement(row, heading);
      if (!element) continue;
      mounted.push({
        key: heading.key,
        top: element.getBoundingClientRect().top - viewportTop,
      });
    }
  }

  return findActiveMarkdownHeading(headings, mounted, firstMountedChunkIndex);
}

/** A collapsible, persisted, left-edge resizable Markdown table-of-contents sidebar. */
export function MarkdownTocPane(props: {
  readonly headings: ReadonlyArray<MarkdownHeading>;
  readonly activeKey: string | null;
  readonly loading?: boolean;
  readonly onSelectHeading: (heading: MarkdownHeading) => void;
  readonly onClose?: (() => void) | undefined;
}) {
  const gt = useGT();
  const listRef = useRef<HTMLUListElement | null>(null);
  const [maxWidth, setMaxWidth] = useState(MAX_WIDTH);
  const { width, setWidth, handlers } = useResizableWidth({
    storageKey: STORAGE_KEY,
    defaultWidth: DEFAULT_WIDTH,
    minWidth: MIN_WIDTH,
    maxWidth,
    edge: "left",
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the active TOC item visible in the sidebar scroller when the active heading changes
  useEffect(() => {
    if (!props.activeKey) return;
    const list = listRef.current;
    if (!list) return;
    for (const item of list.querySelectorAll<HTMLElement>("[data-toc-key]")) {
      if (item.dataset.tocKey === props.activeKey) {
        item.scrollIntoView({ block: "nearest" });
        break;
      }
    }
  }, [props.activeKey]);

  let minLevel = 6;
  for (const heading of props.headings) {
    if (heading.level < minLevel) minLevel = heading.level;
  }

  const label = gt`Table of contents`;
  const resizeLabel = gt`Resize table of contents`;

  return (
    <aside
      ref={(host) => {
        const row = host?.parentElement;
        if (!row) return;
        const measure = () => {
          const availableWidth = Math.max(MIN_WIDTH, row.clientWidth - CONTENT_MIN_WIDTH);
          setMaxWidth(Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, availableWidth)));
        };
        measure();
        return observeResize(row, measure);
      }}
      aria-label={label}
      data-markdown-toc-pane=""
      className="relative flex min-h-0 min-w-0 shrink-0 flex-col border-l border-border/60 bg-background"
      style={
        {
          [RESIZABLE_WIDTH_PROPERTY]: `${width}px`,
          width: `var(${RESIZABLE_WIDTH_PROPERTY})`,
        } as CSSProperties
      }
    >
      <RightPanelResizeHandle
        handlers={handlers}
        label={resizeLabel}
        tabIndex={0}
        aria-valuenow={width}
        aria-valuemin={MIN_WIDTH}
        aria-valuemax={maxWidth}
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey) return;
          let nextWidth: number;
          switch (event.key) {
            case "ArrowLeft":
              nextWidth = width + 16;
              break;
            case "ArrowRight":
              nextWidth = width - 16;
              break;
            case "Home":
              nextWidth = MIN_WIDTH;
              break;
            case "End":
              nextWidth = maxWidth;
              break;
            default:
              return;
          }
          event.preventDefault();
          event.stopPropagation();
          setWidth(nextWidth);
        }}
      />
      <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3">
        <span className="truncate text-2xs font-medium tracking-wide text-muted-foreground uppercase">
          <T>Table of contents</T>
        </span>
        {props.onClose ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={gt`Hide table of contents`}
            onClick={props.onClose}
          >
            <XIcon className="size-3.5" />
          </Button>
        ) : null}
      </div>
      <ScrollArea className="min-h-0 flex-1" radius="none">
        {props.headings.length === 0 ? (
          <div className="px-3 py-4 text-xs text-muted-foreground">
            {props.loading ? <T>Loading headings…</T> : <T>No headings in this document</T>}
          </div>
        ) : (
          <ul ref={listRef} className="space-y-0.5 px-1.5 py-2">
            {props.headings.map((heading) => {
              const depth = Math.max(
                0,
                Math.min(DEPTH_INDENT_CLASSES.length - 1, heading.level - minLevel),
              );
              const isActive = heading.key === props.activeKey;
              return (
                <li key={heading.key}>
                  <button
                    type="button"
                    data-toc-key={heading.key}
                    aria-current={isActive ? "location" : undefined}
                    onClick={() => props.onSelectHeading(heading)}
                    className={cn(
                      "flex w-full items-center rounded-md py-1 pr-2 text-left text-xs leading-5 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset",
                      DEPTH_INDENT_CLASSES[depth],
                      isActive
                        ? "bg-accent font-medium text-accent-foreground"
                        : depth === 0
                          ? "text-foreground/85 hover:bg-accent/50 hover:text-foreground"
                          : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                    )}
                  >
                    <span dir="auto" className="min-w-0 truncate">
                      {heading.text}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </ScrollArea>
    </aside>
  );
}
