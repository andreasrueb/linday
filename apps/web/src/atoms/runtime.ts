import * as Atom from "effect/reactivity/Atom";
import { AppLayer } from "@/data/AppLayer";
import type { TableName } from "@/data/schema";

/** Runs the data services for atoms; the database opens on first use. */
export const runtime = Atom.runtime(AppLayer);

/**
 * A query atom, labelled for debugging, that refreshes when one of the tables
 * it reads changes. Commands invalidate the tables they wrote once, after
 * their transaction commits.
 */
export const live =
  (label: string, tables: ReadonlyArray<TableName>) =>
  <A extends Atom.Atom<any>>(atom: A): A =>
    atom.pipe(Atom.withReactivity(tables), Atom.withLabel(label));
