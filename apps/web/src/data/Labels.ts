import type { Label } from "@linday/shared";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import { findAll, LabelRow, run } from "./rows";

export class Labels extends Context.Service<
  Labels,
  {
    readonly list: Effect.Effect<ReadonlyArray<Label>>;
    create(input: { readonly name: string; readonly color: string }): Effect.Effect<Label>;
    update(id: string, changes: Partial<Pick<Label, "name" | "color">>): Effect.Effect<void>;
    /** Deletes the label and removes it from every task. */
    delete(id: string): Effect.Effect<void>;
  }
>()("linday/data/Labels") {
  static readonly layer = Layer.effect(
    Labels,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const random = yield* SecureRandom.SecureRandom;

      const create = Effect.fn("Labels.create")(function* (input: {
        readonly name: string;
        readonly color: string;
      }) {
        const label: Label = { id: yield* random.uuidV4(), ...input };
        yield* run(sql`INSERT INTO labels ${sql.insert(label)}`);
        return label;
      });

      const all = findAll({
        Request: Schema.Void,
        Result: LabelRow,
        execute: () => sql`SELECT * FROM labels ORDER BY name`,
      });

      return Labels.of({
        list: all().pipe(Effect.withSpan("Labels.list")),
        create,
        update: Effect.fn("Labels.update")(function* (
          id: string,
          changes: Partial<Pick<Label, "name" | "color">>,
        ) {
          if (Object.keys(changes).length === 0) return;
          yield* run(sql`UPDATE labels SET ${sql.update(changes)} WHERE id = ${id}`);
        }),
        delete: Effect.fn("Labels.delete")(function* (id: string) {
          yield* run(sql`DELETE FROM labels WHERE id = ${id}`);
        }),
      });
    }),
  );
}
