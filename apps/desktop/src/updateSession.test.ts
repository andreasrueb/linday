import { expect, test } from "bun:test";
import { updateSession } from "./updateSession";

test("a ZIP alone cannot trigger restart, and a rejected native update can be retried", async () => {
  const events: string[] = [];
  const session = updateSession({
    latest: async () => "0.2.0",
    download: async () => events.push("zip"),
    onReady: (version) => events.push(version),
    install: () => events.push("install"),
  });
  await session.check();
  session.restart();
  await session.check();
  expect(events).toEqual(["zip"]);
  session.failed();
  session.verified();
  expect(session.state()).toEqual({ _tag: "Failed" });
  await session.check();
  session.verified();
  session.verified();
  await session.check();
  session.restart();
  session.restart();
  expect(events).toEqual(["zip", "zip", "0.2.0", "install"]);
});

test("feed and download rejections are consumed and a later check can find no update", async () => {
  let checks = 0;
  const session = updateSession({
    latest: async () => {
      if (++checks === 1) throw new Error("404");
      return checks === 2 ? "0.2.0" : null;
    },
    download: async () => {
      throw new Error("checksum mismatch");
    },
    onReady: () => {
      throw new Error("unexpected offer");
    },
    install: () => {
      throw new Error("unexpected install");
    },
  });
  await session.check();
  expect(session.state()._tag).toBe("Failed");
  await session.check();
  expect(session.state()._tag).toBe("Failed");
  await session.check();
  expect(session.state()._tag).toBe("Idle");
});
