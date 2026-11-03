import * as Atom from "effect/reactivity/Atom";
import { AppLayer } from "@/data/AppLayer";
import { TABLES } from "@/data/schema";

/** Runs the data services for atoms; the database opens on first use. */
export const runtime = Atom.runtime(AppLayer);

/**
 * A query atom, labelled for debugging, that refreshes whenever a table
 * changes. SQLite reports every changed row to `Reactivity`, so queries need
 * no manual refresh after writes.
 */
export const live =
  (label: string) =>
  <A extends Atom.Atom<any>>(atom: A): A =>
    atom.pipe(Atom.withReactivity(TABLES), Atom.withLabel(label));
