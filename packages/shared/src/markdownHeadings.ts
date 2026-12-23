import { LARGE_MARKDOWN_CHUNK_MAX_CHARS } from "./markdownChunks.ts";
import { maskMarkdownFrontmatter } from "./markdownFrontmatter.ts";
import { githubHeadingSlug } from "./markdownStreamBlocks.ts";

export type MarkdownHeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

export interface MarkdownHeading {
  readonly key: string;
  readonly level: MarkdownHeadingLevel;
  readonly text: string;
  readonly slug: string;
  /** Heading id as rendered inside its own chunk (numbering restarts per chunk). */
  readonly localId: string;
  readonly chunkIndex: number;
  readonly indexInChunk: number;
}

interface ChunkHeadingEntry {
  readonly level: MarkdownHeadingLevel;
  readonly text: string;
  readonly slug: string;
  readonly localId: string;
  readonly indexInChunk: number;
}

const FENCE_OPEN = /^ {0,3}(`{3,}(?![^`\n]*`)|~{3,})/;
const ATX_HEADING = /^(?: {0,3}> ?)* {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
const SETEXT_UNDERLINE = /^ {0,3}(=+|-+)[ \t]*$/;
const BLANK_LINE = /^[ \t]*$/;
const INDENTED_CODE = /^(?: {4}| {0,3}\t)/;
const NON_SETEXT_PARAGRAPH_START =
  /^ {0,3}(?:>|[-*+][ \t]|\d{1,9}[.)][ \t]|#{1,6}(?:[ \t]|$)|(?:-[ \t]*){3,}$|(?:\*[ \t]*){3,}$|(?:_[ \t]*){3,}$|\||\[[^\]]+\]:)/;
const HTML_SKIP_OPEN: ReadonlyArray<readonly [open: RegExp, close: RegExp]> = [
  [/^ {0,3}<(?:script|pre|style|textarea)(?=[ \t>]|$)/i, /<\/(?:script|pre|style|textarea)>/i],
  [/^ {0,3}<!--/, /-->/],
  [/^ {0,3}\$\$(?![^\n]*\$\$)/, /\$\$/],
  [/^ {0,3}\\\[[ \t]*$/, /\\\][ \t]*$/],
];
const ESCAPED_ASCII_PUNCTUATION = /\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g;

function cleanNonCodeSegment(segment: string): string {
  let out = segment;
  // Images keep their alt text; links keep their label.
  out = out.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
  out = out.replace(/!\[([^\]]*)\]\[[^\]]*\]/g, "$1");
  out = out.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  out = out.replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1");
  out = out.replace(/<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*?)?>/g, "");
  out = out.replace(/(\*\*|~~)([\s\S]*?)\1/g, "$2");
  out = out.replace(/(^|[^\p{L}\p{N}_])__([\s\S]*?)__(?=$|[^\p{L}\p{N}_])/gu, "$1$2");
  out = out.replace(/\*([^*\n]+)\*/g, "$1");
  out = out.replace(/(^|[^\p{L}\p{N}_])_([^_\n]+)_(?=$|[^\p{L}\p{N}_])/gu, "$1$2");
  out = out.replace(ESCAPED_ASCII_PUNCTUATION, "$1");
  return out;
}

/** Strips inline Markdown syntax so TOC items show plain readable text. */
export function stripInlineMarkdownHeading(raw: string): string {
  let result = "";
  let cursor = 0;
  while (cursor < raw.length) {
    const tickStart = raw.indexOf("`", cursor);
    if (tickStart === -1) {
      result += cleanNonCodeSegment(raw.slice(cursor));
      break;
    }
    let slashes = 0;
    while (tickStart - 1 - slashes >= cursor && raw[tickStart - 1 - slashes] === "\\") {
      slashes += 1;
    }
    if (slashes % 2 === 1) {
      result += cleanNonCodeSegment(raw.slice(cursor, tickStart + 1));
      cursor = tickStart + 1;
      continue;
    }
    let tickEnd = tickStart;
    while (tickEnd < raw.length && raw[tickEnd] === "`") tickEnd += 1;
    const fence = raw.slice(tickStart, tickEnd);
    let close = raw.indexOf(fence, tickEnd);
    while (close !== -1) {
      const before = close > tickEnd && raw[close - 1] === "`";
      const after = close + fence.length < raw.length && raw[close + fence.length] === "`";
      if (!before && !after) break;
      close = raw.indexOf(fence, close + 1);
    }
    if (close === -1) {
      result += cleanNonCodeSegment(raw.slice(cursor, tickEnd));
      cursor = tickEnd;
      continue;
    }
    result += cleanNonCodeSegment(raw.slice(cursor, tickStart));
    let code = raw.slice(tickEnd, close);
    if (code.length >= 2 && code.startsWith(" ") && code.endsWith(" ") && /[^ ]/.test(code)) {
      code = code.slice(1, -1);
    }
    result += code;
    cursor = close + fence.length;
  }
  return result.replace(/[ \t\r\n]+/g, " ").trim();
}

function stripClosingAtxHashes(raw: string): string {
  const trimmed = raw.trimEnd();
  if (/^#+$/.test(trimmed)) return "";
  return trimmed.replace(/[ \t]+#+$/, "");
}

function scanChunkHeadings(
  source: string,
  maskFrontmatter: boolean,
): ReadonlyArray<ChunkHeadingEntry> {
  if (source.length > LARGE_MARKDOWN_CHUNK_MAX_CHARS) return [];
  const text = maskFrontmatter ? maskMarkdownFrontmatter(source) : source;
  const lines = text.split(/\r\n?|\n/);
  const entries: ChunkHeadingEntry[] = [];
  const slugCounts = new Map<string, number>();

  let fenceChar: "`" | "~" | null = null;
  let fenceLen = 0;
  let skipClose: RegExp | null = null;
  let paragraphLines: string[] = [];

  const pushHeading = (level: MarkdownHeadingLevel, rawText: string) => {
    const label = stripInlineMarkdownHeading(rawText);
    if (!label) return;
    const slug = githubHeadingSlug(label);
    const seen = slug ? (slugCounts.get(slug) ?? 0) : 0;
    const localId = !slug ? "" : seen === 0 ? slug : `${slug}-${seen}`;
    if (slug) slugCounts.set(slug, seen + 1);
    entries.push({
      level,
      text: label,
      slug,
      localId,
      indexInChunk: entries.length,
    });
  };

  for (const line of lines) {
    if (fenceChar !== null) {
      const trimmed = line.replace(/^ {0,3}/, "");
      if (
        trimmed.startsWith(fenceChar.repeat(fenceLen)) &&
        /^[`~]+[ \t]*$/.test(trimmed) &&
        trimmed[0] === fenceChar
      ) {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }

    if (skipClose !== null) {
      if (skipClose.test(line)) skipClose = null;
      continue;
    }

    if (BLANK_LINE.test(line)) {
      paragraphLines = [];
      continue;
    }

    const fenceMatch = FENCE_OPEN.exec(line);
    if (fenceMatch) {
      paragraphLines = [];
      const marker = fenceMatch[1]!;
      fenceChar = marker[0] as "`" | "~";
      fenceLen = marker.length;
      continue;
    }

    let openedSkip = false;
    for (const [open, close] of HTML_SKIP_OPEN) {
      if (open.test(line)) {
        paragraphLines = [];
        // A single-line comment or block closes on the same line after its opener.
        const rest = line.replace(open, "");
        if (!close.test(rest)) skipClose = close;
        openedSkip = true;
        break;
      }
    }
    if (openedSkip) continue;

    if (paragraphLines.length > 0) {
      const setextMatch = SETEXT_UNDERLINE.exec(line);
      if (setextMatch) {
        const level: MarkdownHeadingLevel = setextMatch[1]![0] === "=" ? 1 : 2;
        pushHeading(level, paragraphLines.join(" "));
        paragraphLines = [];
        continue;
      }
    }

    const atxMatch = ATX_HEADING.exec(line);
    if (atxMatch) {
      paragraphLines = [];
      const level = atxMatch[1]!.length as MarkdownHeadingLevel;
      const body = stripClosingAtxHashes(atxMatch[2] ?? "");
      pushHeading(level, body);
      continue;
    }

    if (INDENTED_CODE.test(line) || NON_SETEXT_PARAGRAPH_START.test(line)) {
      paragraphLines = [];
      continue;
    }

    paragraphLines.push(line.trim());
  }

  return entries;
}

const chunkHeadingsCache = new WeakMap<object, ReadonlyArray<ChunkHeadingEntry>>();
const frontmatterChunkHeadingsCache = new WeakMap<object, ReadonlyArray<ChunkHeadingEntry>>();

/** Extracts document headings across Markdown chunks, caching per chunk object. */
export function extractMarkdownHeadings(
  chunks: ReadonlyArray<{ readonly text: string }>,
): ReadonlyArray<MarkdownHeading> {
  const result: MarkdownHeading[] = [];
  for (const [chunkIndex, chunk] of chunks.entries()) {
    const maskFrontmatter = chunkIndex === 0;
    const cache = maskFrontmatter ? frontmatterChunkHeadingsCache : chunkHeadingsCache;
    let entries = cache.get(chunk);
    if (entries === undefined) {
      entries = scanChunkHeadings(chunk.text, maskFrontmatter);
      cache.set(chunk, entries);
    }
    for (const entry of entries) {
      result.push({
        ...entry,
        key: `${chunkIndex}:${entry.indexInChunk}`,
        chunkIndex,
      });
    }
  }
  return result;
}

/** Extracts headings from an unchunked Markdown document. */
export function extractSingleMarkdownHeadings(text: string): ReadonlyArray<MarkdownHeading> {
  return scanChunkHeadings(text, true).map((entry) => ({
    ...entry,
    key: `0:${entry.indexInChunk}`,
    chunkIndex: 0,
  }));
}

export interface MountedHeadingPosition {
  readonly key: string;
  /** Distance in CSS pixels from the top of the scroll container. */
  readonly top: number;
}

const DEFAULT_ACTIVATION_OFFSET_PX = 32;

/**
 * Picks the active TOC heading from the currently mounted headings and the first mounted chunk.
 * Falls back to the last heading before the virtualized viewport when scrolling inside a long section.
 */
export function findActiveMarkdownHeading(
  headings: ReadonlyArray<MarkdownHeading>,
  mountedHeadings: ReadonlyArray<MountedHeadingPosition>,
  firstMountedChunkIndex: number | null,
  activationOffsetPx = DEFAULT_ACTIVATION_OFFSET_PX,
): string | null {
  if (headings.length === 0) return null;

  let activeKey: string | null = null;
  for (const item of mountedHeadings) {
    if (item.top <= activationOffsetPx) {
      activeKey = item.key;
    } else {
      break;
    }
  }
  if (activeKey !== null) return activeKey;

  if (firstMountedChunkIndex !== null) {
    for (let index = headings.length - 1; index >= 0; index -= 1) {
      const heading = headings[index]!;
      if (heading.chunkIndex < firstMountedChunkIndex) {
        return heading.key;
      }
    }
  }

  return headings[0]!.key;
}
