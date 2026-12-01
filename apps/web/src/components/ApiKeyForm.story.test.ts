import { expect, test } from "bun:test";
import * as Story from "@effect/ui/testing/Story";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import type * as Scope from "effect/Scope";
import { EverhourOtherAccount } from "@/integrations/everhour/EverhourSync";
import { ConnectEverhour } from "../io/everhour";
import { ApiKeyFormMessage, ApiKeyFormNoDeps } from "./ApiKeyForm";

const run = (body: Effect.Effect<void, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(body));

const everhourForm = Story.make(ApiKeyFormNoDeps, {
  service: "everhour",
  label: "Everhour API key",
  submitLabel: "Connect Everhour",
  hint: "",
});

const sent = (args: unknown) => {
  const { apiKey, startClean } = args as { apiKey: Redacted.Redacted<string>; startClean: boolean };
  return { apiKey: Redacted.value(apiKey), startClean };
};

const discards = "This key belongs to Other User (Acme), but Linday holds the Everhour data of Test User (Acme).";

test("story: a key of another Everhour account connects only after the user agrees to start clean", () =>
  run(
    Effect.gen(function* () {
      const s = yield* everhourForm;
      s.send(ApiKeyFormMessage.UpdatedKey({ value: "everhour_other_key" }))
        .send(ApiKeyFormMessage.Submitted())
        .expectExact(ConnectEverhour);
      const first = sent(s.pending[0]?.command.args);
      s.fail(ConnectEverhour, new EverhourOtherAccount({ message: discards })).expectNone();
      const asked = s.model.step;
      // Cancel asks nothing more; agreeing connects with a clean start.
      s.send(ApiKeyFormMessage.CancelledStartClean()).expectNone();
      const cancelled = s.model.step;
      s.send(ApiKeyFormMessage.Submitted()).expectExact(ConnectEverhour);
      s.fail(ConnectEverhour, new EverhourOtherAccount({ message: discards }));
      s.send(ApiKeyFormMessage.ConfirmedStartClean()).expectExact(ConnectEverhour);
      const confirmed = sent(s.pending[0]?.command.args);
      s.resolve(ConnectEverhour, undefined);
      expect({ first, asked, cancelled, confirmed, after: s.model.step }).toEqual({
        first: { apiKey: "everhour_other_key", startClean: false },
        asked: { _tag: "ConfirmStartClean", message: discards },
        cancelled: { _tag: "Idle" },
        confirmed: { apiKey: "everhour_other_key", startClean: true },
        after: { _tag: "Idle" },
      });
    }),
  ));
