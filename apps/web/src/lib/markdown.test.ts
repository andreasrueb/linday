import { expect, test } from "bun:test";
import * as Option from "effect/Option";
import type * as Markdown from "effect/ui/html/Markdown";
import { parseDescription, safeHref } from "./markdown";

const text = (value: string): Markdown.Text => ({ _tag: "Text", value });
const link = (url: string, ...content: Markdown.Inline[]): Markdown.Link => ({
  _tag: "Link",
  url,
  title: Option.none(),
  content,
});
const paragraph = (...content: Markdown.Inline[]): Markdown.Paragraph => ({ _tag: "Paragraph", content });

test("HTML in a description is its source as text, never an element", () => {
  expect(parseDescription('Hello <img src=x onerror="alert(1)"> there\n\n<script>alert(1)</script>').blocks).toEqual([
    paragraph(text('Hello <img src=x onerror="alert(1)"> there')),
    paragraph(text("<script>alert(1)</script>")),
  ]);
});

test("only http and https links keep their address; any other link is its text", () => {
  expect(
    parseDescription(
      "[site](https://example.com/a) [run](javascript:alert(1)) [mail](mailto:a@example.com) [page](/settings) [**file**](file:///etc/passwd)",
    ).blocks,
  ).toEqual([
    paragraph(
      link("https://example.com/a", text("site")),
      // The parser itself refuses a scheme it does not allow, and shows the link as written.
      text(" [run](javascript:alert(1)) mail page ["),
      { _tag: "Strong", content: [text("file")] },
      text("](file:///etc/passwd)"),
    ),
  ]);
  expect([
    safeHref(" HTTPS://example.com/a "),
    safeHref("javascript:alert(1)"),
    safeHref("//example.com"),
    safeHref("/settings"),
  ]).toEqual(["HTTPS://example.com/a", null, null, null]);
});

test("a picture is a link to it under its description, and inside a link it is only its words", () => {
  expect(
    parseDescription(
      "![Board](https://example.com/a.png) ![](https://example.com/b.png) [![Demo](https://cdn.example.com/thumb.gif)](https://example.com/watch)",
    ).blocks,
  ).toEqual([
    paragraph(
      link("https://example.com/a.png", text("Board")),
      text(" "),
      link("https://example.com/b.png", text("Image")),
      text(" "),
      link("https://example.com/watch", text("Demo")),
    ),
  ]);
});

test("pictures in a list, a quote and a table are links too, so nothing in a description loads a picture", () => {
  const picture = "![Shot](https://example.com/s.png)";
  const shot = link("https://example.com/s.png", text("Shot"));
  const hasImage = (value: unknown): boolean =>
    Array.isArray(value)
      ? value.some(hasImage)
      : typeof value === "object" && value !== null
        ? (value as { _tag?: string })._tag === "Image" || Object.values(value).some(hasImage)
        : false;
  const document = parseDescription(
    `- ${picture}\n  - **${picture}**\n\n> ${picture}\n\n| A |\n| - |\n| ${picture} |\n\n# ${picture}`,
  );
  expect(hasImage(document)).toBe(false);
  expect(document.blocks.map((block) => block._tag)).toEqual(["List", "Blockquote", "Table", "Heading"]);
  expect(document.blocks.slice(1)).toEqual([
    { _tag: "Blockquote", blocks: [paragraph(shot)] },
    {
      _tag: "Table",
      alignments: ["None"],
      headerRow: { _tag: "TableRow", cells: [{ _tag: "TableCell", content: [text("A")] }] },
      bodyRows: [{ _tag: "TableRow", cells: [{ _tag: "TableCell", content: [shot] }] }],
    },
    { _tag: "Heading", level: 1, content: [shot] },
  ]);
});
