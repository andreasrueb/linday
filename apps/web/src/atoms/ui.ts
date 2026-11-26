import * as Atom from "effect/reactivity/Atom";
import { type BacklogView, DEFAULT_VIEW } from "@/lib/backlogView";

/** Whether the backlog drawer is open; kept while the app runs. */
export const backlogOpenAtom = Atom.make(false).pipe(Atom.keepAlive, Atom.withLabel("backlogOpen"));

/** The command palette: closed, open on search, or open on the title of a new task. */
export type PaletteMode = "closed" | "search" | "create";
export const paletteAtom = Atom.make<PaletteMode>("closed").pipe(Atom.keepAlive, Atom.withLabel("palette"));

/**
 * How the backlog is sorted, grouped and filtered, in the list and the drawer
 * alike; kept while the app runs.
 */
export const backlogViewAtom = Atom.make<BacklogView>(DEFAULT_VIEW).pipe(Atom.keepAlive, Atom.withLabel("backlogView"));

/** The text the backlog is searched for; cleared when the list or drawer showing it closes. */
export const backlogSearchAtom = Atom.make("").pipe(Atom.keepAlive, Atom.withLabel("backlogSearch"));

/** What Review shows: the balance, or the timeline of days; kept while the app runs. */
export const reviewModeAtom = Atom.make<"balance" | "days">("balance").pipe(Atom.keepAlive, Atom.withLabel("reviewMode"));
