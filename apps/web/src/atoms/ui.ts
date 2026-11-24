import * as Atom from "effect/reactivity/Atom";

/** Whether the backlog drawer is open; kept while the app runs. */
export const backlogOpenAtom = Atom.make(false).pipe(Atom.keepAlive, Atom.withLabel("backlogOpen"));

/** The command palette: closed, open on search, or open on the title of a new task. */
export type PaletteMode = "closed" | "search" | "create";
export const paletteAtom = Atom.make<PaletteMode>("closed").pipe(Atom.keepAlive, Atom.withLabel("palette"));
