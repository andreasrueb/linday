import * as Option from "effect/Option";
import type * as Markdown from "effect/ui/html/Markdown";
import * as MarkdownParser from "effect/ui/html/MarkdownParser";

/**
 * A link's address when it is safe to follow: only `http` and `https`, which
 * is also all the desktop window opens. Anything else (`mailto:`, a relative
 * path that would move the app itself) is `null`, and the link is shown as
 * its text.
 */
export const safeHref = (href: string): string | null => (/^https?:\/\//i.test(href.trim()) ? href.trim() : null);

const text = (value: string): Markdown.Text => ({ _tag: "Text", value });

/** A picture's words: its description, or "Image" without one. */
const altOf = (image: Markdown.Image): string => (image.alt.trim() === "" ? "Image" : image.alt);

/** Neighbouring pieces of text as one. */
const joined = (inlines: ReadonlyArray<Markdown.Inline>): Markdown.Inline[] => {
  const out: Markdown.Inline[] = [];
  for (const inline of inlines) {
    const last = out.at(-1);
    if (inline._tag === "Text" && last?._tag === "Text") out[out.length - 1] = text(last.value + inline.value);
    else out.push(inline);
  }
  return out;
};

/** `inLink`: inside a link already, where a second link cannot be. */
const inlinesOf = (inlines: ReadonlyArray<Markdown.Inline>, inLink: boolean): Markdown.Inline[] =>
  joined(
    inlines.flatMap((inline): Markdown.Inline[] => {
      switch (inline._tag) {
        case "Emphasis":
        case "Strong":
        case "Strikethrough":
          return [{ ...inline, content: inlinesOf(inline.content, inLink) }];
        case "Link": {
          const url = safeHref(inline.url);
          const content = inlinesOf(inline.content, true);
          return url === null || inLink ? content : [{ _tag: "Link", url, title: Option.none(), content }];
        }
        case "Image": {
          // Pictures are not loaded (Linear's need its sign-in): a link to it under its description.
          const url = safeHref(inline.url);
          const words = text(altOf(inline));
          return url === null || inLink ? [words] : [{ _tag: "Link", url, title: Option.none(), content: [words] }];
        }
        default:
          return [inline];
      }
    }),
  );

const blocksOf = (blocks: ReadonlyArray<Markdown.Block>): Markdown.Block[] =>
  blocks.flatMap((block): Markdown.Block[] => {
    switch (block._tag) {
      case "Heading":
      case "Paragraph":
        return [{ ...block, content: inlinesOf(block.content, false) }];
      case "Blockquote":
        return [{ ...block, blocks: blocksOf(block.blocks) }];
      case "List": {
        const [first, ...rest] = block.items;
        const item = (listItem: Markdown.ListItem): Markdown.ListItem => ({ ...listItem, blocks: blocksOf(listItem.blocks) });
        return [{ ...block, items: [item(first), ...rest.map(item)] }];
      }
      case "Table": {
        const row = (tableRow: Markdown.TableRow): Markdown.TableRow => ({
          ...tableRow,
          cells: tableRow.cells.map((cell) => ({ ...cell, content: inlinesOf(cell.content, false) })),
        });
        return [{ ...block, headerRow: row(block.headerRow), bodyRows: block.bodyRows.map(row) }];
      }
      case "Island":
        // No directive is known (`islands: {}`), so none is parsed; one would draw nothing.
        return blocksOf(block.blocks);
      default:
        return [block];
    }
  });

/**
 * Markdown someone else wrote (a Linear issue's description) as a document
 * that is safe to draw: parsed by Effect's parser, which keeps HTML and
 * anything it does not know as text, and then made to hold no picture (a
 * link under its description instead, so the window asks no other server
 * for anything) and no link but `http` and `https` ones (`safeHref`); a link
 * that is neither, and a picture inside a link, are their text.
 */
export const parseDescription = (source: string): Markdown.Document => ({
  blocks: blocksOf(MarkdownParser.parseMarkdownLenient(source, { islands: {} }).document.blocks),
});
