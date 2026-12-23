import { describe, expect, it } from "vite-plus/test";
import {
  extractMarkdownHeadings,
  extractSingleMarkdownHeadings,
  findActiveMarkdownHeading,
  stripInlineMarkdownHeading,
} from "./markdownHeadings.ts";
import { splitMarkdown } from "./markdownChunks.ts";

describe("stripInlineMarkdownHeading", () => {
  it("strips inline links, emphasis, code spans, and escapes while preserving snake_case", () => {
    expect(
      stripInlineMarkdownHeading("Using `foo_bar` and [the **guide**](https://example.com) \\#1"),
    ).toBe("Using foo_bar and the guide #1");
    expect(stripInlineMarkdownHeading("Keep snake_case_name and _italic_")).toBe(
      "Keep snake_case_name and italic",
    );
    expect(stripInlineMarkdownHeading("Image ![diagram](img.png) and ~~old~~")).toBe(
      "Image diagram and old",
    );
  });
});

describe("extractSingleMarkdownHeadings", () => {
  it("extracts ATX and setext headings while ignoring frontmatter, code fences, comments, and math", () => {
    const markdown = [
      "---",
      "title: Example",
      "---",
      "",
      "# Overview",
      "",
      "```md",
      "# Not a heading inside fence",
      "```",
      "",
      "~~~",
      "## Not a heading in tilde fence",
      "~~~",
      "",
      "<!--",
      "## Not a heading in HTML comment",
      "-->",
      "",
      "$$",
      "# Not a heading in math",
      "$$",
      "",
      "## Architecture ##",
      "",
      "Setup Guide",
      "===========",
      "",
      "Details",
      "-------",
      "",
      "### 中文标题 `API`",
    ].join("\n");

    expect(extractSingleMarkdownHeadings(markdown)).toEqual([
      {
        key: "0:0",
        level: 1,
        text: "Overview",
        slug: "overview",
        localId: "overview",
        chunkIndex: 0,
        indexInChunk: 0,
      },
      {
        key: "0:1",
        level: 2,
        text: "Architecture",
        slug: "architecture",
        localId: "architecture",
        chunkIndex: 0,
        indexInChunk: 1,
      },
      {
        key: "0:2",
        level: 1,
        text: "Setup Guide",
        slug: "setup-guide",
        localId: "setup-guide",
        chunkIndex: 0,
        indexInChunk: 2,
      },
      {
        key: "0:3",
        level: 2,
        text: "Details",
        slug: "details",
        localId: "details",
        chunkIndex: 0,
        indexInChunk: 3,
      },
      {
        key: "0:4",
        level: 3,
        text: "中文标题 API",
        slug: "中文标题-api",
        localId: "中文标题-api",
        chunkIndex: 0,
        indexInChunk: 4,
      },
    ]);
  });

  it("numbers repeated heading slugs inside a chunk identically to rehypeHeadingIds", () => {
    const headings = extractSingleMarkdownHeadings("## Notes\n\n## Notes\n\n### Notes\n");
    expect(headings.map((h) => h.localId)).toEqual(["notes", "notes-1", "notes-2"]);
  });
});

describe("extractMarkdownHeadings", () => {
  it("tracks chunk indices and per-chunk local IDs across long split documents", () => {
    const filler = "Paragraph words here. ".repeat(260);
    const markdown = [
      "# Part One",
      "",
      filler,
      "",
      "## Section A",
      "",
      filler,
      "",
      "## Section A",
    ].join("\n");
    const { chunks } = splitMarkdown(markdown);
    expect(chunks.length).toBeGreaterThan(1);

    const headings = extractMarkdownHeadings(chunks);
    expect(headings.map((h) => ({ level: h.level, text: h.text }))).toEqual([
      { level: 1, text: "Part One" },
      { level: 2, text: "Section A" },
      { level: 2, text: "Section A" },
    ]);
    expect(headings[0]!.chunkIndex).toBe(0);
    expect(headings[2]!.chunkIndex).toBeGreaterThan(0);
  });
});

describe("findActiveMarkdownHeading", () => {
  const headings = [
    {
      key: "0:0",
      level: 1 as const,
      text: "Intro",
      slug: "intro",
      localId: "intro",
      chunkIndex: 0,
      indexInChunk: 0,
    },
    {
      key: "2:0",
      level: 2 as const,
      text: "Middle",
      slug: "middle",
      localId: "middle",
      chunkIndex: 2,
      indexInChunk: 0,
    },
    {
      key: "5:0",
      level: 2 as const,
      text: "End",
      slug: "end",
      localId: "end",
      chunkIndex: 5,
      indexInChunk: 0,
    },
  ];

  it("picks the last mounted heading at or above the activation offset", () => {
    expect(
      findActiveMarkdownHeading(
        headings,
        [
          { key: "0:0", top: -120 },
          { key: "2:0", top: 18 },
          { key: "5:0", top: 340 },
        ],
        0,
      ),
    ).toBe("2:0");
  });

  it("falls back to the last heading before the first mounted chunk when scrolled inside a long section", () => {
    expect(findActiveMarkdownHeading(headings, [{ key: "5:0", top: 420 }], 3)).toBe("2:0");
  });

  it("falls back to the first heading when near the top of the document", () => {
    expect(findActiveMarkdownHeading(headings, [{ key: "0:0", top: 80 }], 0)).toBe("0:0");
  });
});
