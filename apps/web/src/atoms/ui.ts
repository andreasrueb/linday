import * as Atom from "effect/reactivity/Atom";

/** Whether the backlog drawer is open; kept while the app runs. */
export const backlogOpenAtom = Atom.make(false).pipe(Atom.keepAlive, Atom.withLabel("backlogOpen"));
