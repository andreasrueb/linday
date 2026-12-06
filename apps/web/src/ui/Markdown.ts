import * as Option from "effect/Option";
import type * as Html from "effect/ui/html/Html";
import * as EffectMarkdown from "effect/ui/html/Markdown";
import { parseDescription } from "@/lib/markdown";
import { cn } from "@/lib/utils";

const HEADING = {
  1: "mt-5 text-[17px] font-semibold",
  2: "mt-5 text-[15px] font-semibold",
  3: "mt-4 text-[13px] font-semibold",
  4: "mt-4 text-[13px] font-medium",
  5: "mt-4 text-[13px] font-medium",
  6: "mt-4 text-[13px] font-medium",
} as const;

/** The page's own heading is the task's title, so the text's headings start one level below it. */
const headingTag = <M>(h: Html.H<M>, level: EffectMarkdown.HeadingLevel) =>
  level === 1 ? h.h2 : level === 2 ? h.h3 : level === 3 ? h.h4 : level === 4 ? h.h5 : h.h6;

const views = <M>(): Partial<EffectMarkdown.Views<M>> => ({
  InlineCode: (h, { value }) => h.code.class("rounded bg-muted px-1 py-0.5 font-mono text-[12px]").children(value),
  Strong: (h, _strong, content) => h.strong.class("font-semibold").children(content),
  Link: (h, { url }, content) =>
    h.a
      .attrs({ href: url, target: "_blank", rel: "noreferrer" })
      .class("text-primary underline underline-offset-2 hover:no-underline")
      .children(content),
  // `parseDescription` leaves no picture; should one come, it is its words and loads nothing.
  Image: (h, { alt }) => h.span.children(alt),
  Heading: (h, { level }, content) => headingTag(h, level).class(HEADING[level]).children(content),
  // A line break in the text is one on the page, as Linear shows it.
  Paragraph: (h, _paragraph, content) => h.p.class("mt-3 whitespace-pre-line").children(content),
  CodeBlock: (h, { value }) =>
    h.pre
      .class("mt-3 overflow-x-auto rounded-md border bg-muted/40 p-3 font-mono text-[12px] leading-relaxed")
      .children(h.code.children(value)),
  List: (h, { isOrdered, startNumber }, items) =>
    isOrdered
      ? h.ol
          .attr("start", Option.getOrUndefined(Option.map(startNumber, String)))
          .class("mt-3 list-decimal pl-5")
          .children(items)
      : h.ul.class("mt-3 list-disc pl-5").children(items),
  ListItem: (h, { checked }, blocks) =>
    Option.isSome(checked)
      ? h.li.class("-ml-5 mt-1 flex list-none items-start gap-2").children(
          h.input
            .attrs({ type: "checkbox", "aria-label": checked.value ? "Done" : "Not done" })
            .disabled(true)
            .checked(checked.value)
            .class("mt-[5px]"),
          h.div.class("min-w-0 flex-1").children(blocks),
        )
      : h.li.class("mt-1").children(blocks),
  Blockquote: (h, _blockquote, blocks) => h.blockquote.class("mt-3 border-l-2 pl-3 text-muted-foreground").children(blocks),
  ThematicBreak: (h) => h.hr.class("mt-4"),
  Table: (h, _table, headerRow, bodyRows) =>
    h.div
      .class("mt-3 overflow-x-auto")
      .children(h.table.class("border-collapse text-left").children(h.thead.children(headerRow), h.tbody.children(bodyRows))),
  TableCell: (h, _cell, content, _alignment, isHeader) =>
    isHeader
      ? h.th.class("border px-2 py-1 font-medium").children(content)
      : h.td.class("border px-2 py-1 align-top").children(content),
});

/**
 * Markdown someone else wrote, drawn as elements, never as HTML
 * (`parseDescription` in `lib/markdown.ts`): text to read and select, with
 * links that open outside the app. The first block has no space above it,
 * so the caller places the whole.
 */
export const Markdown = <M>(h: Html.H<M>, text: string, className?: string) =>
  h.div
    .class(
      cn(
        "text-[13px] leading-relaxed [overflow-wrap:anywhere] [&>:first-child]:mt-0 [&_li>:first-child]:mt-0 [&_li>div>:first-child]:mt-0 [&_li_ol]:mt-1 [&_li_p]:mt-1 [&_li_ul]:mt-1",
        className,
      ),
    )
    .children(EffectMarkdown.viewBlocks(h, parseDescription(text), { views: views<M>() }));
