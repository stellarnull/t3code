import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { MinusIcon, PlusIcon } from "lucide-react";
import type { CSSProperties } from "react";

import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { FileSurfaceAction } from "./fileSurfaceChrome";

export const MARKDOWN_PREVIEW_FONT_SCALE_STORAGE_KEY = "t3code.markdownPreviewFontScale";
export const DEFAULT_MARKDOWN_PREVIEW_FONT_SCALE = 100;
export const MIN_MARKDOWN_PREVIEW_FONT_SCALE = 75;
export const MAX_MARKDOWN_PREVIEW_FONT_SCALE = 150;
export const MARKDOWN_PREVIEW_FONT_SCALE_STEP = 5;

export function clampMarkdownPreviewFontScale(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_MARKDOWN_PREVIEW_FONT_SCALE;
  const snapped =
    Math.round(value / MARKDOWN_PREVIEW_FONT_SCALE_STEP) * MARKDOWN_PREVIEW_FONT_SCALE_STEP;
  return Math.min(
    MAX_MARKDOWN_PREVIEW_FONT_SCALE,
    Math.max(MIN_MARKDOWN_PREVIEW_FONT_SCALE, snapped),
  );
}

export function markdownPreviewScaleStyle(scale: number): CSSProperties | undefined {
  if (scale === DEFAULT_MARKDOWN_PREVIEW_FONT_SCALE) return undefined;
  return {
    "--markdown-preview-scale": String(scale / 100),
  } as CSSProperties;
}

export function useMarkdownPreviewFontScale() {
  const [storedScale, setStoredScale] = useLocalStorage(
    MARKDOWN_PREVIEW_FONT_SCALE_STORAGE_KEY,
    DEFAULT_MARKDOWN_PREVIEW_FONT_SCALE,
    Schema.Number,
  );
  const scale = clampMarkdownPreviewFontScale(storedScale);
  const setScale = (next: number | ((current: number) => number)) => {
    setStoredScale((current) => {
      const clampedCurrent = clampMarkdownPreviewFontScale(current);
      const resolved = typeof next === "function" ? next(clampedCurrent) : next;
      return clampMarkdownPreviewFontScale(resolved);
    });
  };

  return {
    scale,
    setScale,
    decrease: () => setScale((current) => current - MARKDOWN_PREVIEW_FONT_SCALE_STEP),
    increase: () => setScale((current) => current + MARKDOWN_PREVIEW_FONT_SCALE_STEP),
    reset: () => setScale(DEFAULT_MARKDOWN_PREVIEW_FONT_SCALE),
    canDecrease: scale > MIN_MARKDOWN_PREVIEW_FONT_SCALE,
    canIncrease: scale < MAX_MARKDOWN_PREVIEW_FONT_SCALE,
    isDefault: scale === DEFAULT_MARKDOWN_PREVIEW_FONT_SCALE,
  };
}

export function MarkdownFontScaleControl() {
  const gt = useGT();
  const { scale, decrease, increase, reset, canDecrease, canIncrease, isDefault } =
    useMarkdownPreviewFontScale();

  return (
    <div
      role="group"
      aria-label={gt`Markdown preview font size`}
      className="inline-flex shrink-0 items-center"
    >
      <FileSurfaceAction
        label={gt`Decrease reading size`}
        disabled={!canDecrease}
        onPress={decrease}
      >
        <MinusIcon className="size-3.5" />
      </FileSurfaceAction>
      <SharedTooltipTrigger
        label={gt`Reset reading size`}
        render={
          <Button
            type="button"
            variant={isDefault ? "ghost-muted" : "ghost"}
            size="compact"
            disabled={isDefault}
            onClick={reset}
            aria-label={gt`Reset reading size`}
          >
            <span className="min-w-8 text-center tabular-nums">{scale}%</span>
          </Button>
        }
      />
      <FileSurfaceAction
        label={gt`Increase reading size`}
        disabled={!canIncrease}
        onPress={increase}
      >
        <PlusIcon className="size-3.5" />
      </FileSurfaceAction>
    </div>
  );
}
