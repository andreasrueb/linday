import type * as Html from "@effect/ui/html/Html";
import { cn } from "@/lib/utils";

/*
 * A breadcrumb's pieces: a `nav` named "breadcrumb" around a list of items
 * and the current page. Each returns its builder; add the children.
 */

export const Breadcrumb = <M>(h: Html.H<M>) => h.nav.attr("aria-label", "breadcrumb");

export const BreadcrumbList = <M>(h: Html.H<M>, className?: string) =>
  h.ol.class(
    cn("flex flex-wrap items-center gap-1.5 break-words text-sm text-muted-foreground sm:gap-2.5", className),
  );

export const BreadcrumbItem = <M>(h: Html.H<M>, className?: string) =>
  h.li.class(cn("inline-flex items-center gap-1.5", className));

export const BreadcrumbPage = <M>(h: Html.H<M>, className?: string) =>
  h.span
    .attrs({ role: "link", "aria-disabled": "true", "aria-current": "page" })
    .class(cn("font-normal text-foreground", className));
