import { describe, expect, test } from "bun:test";
import { contentSecurityPolicy, devUrlOf, routeRendererRequest } from "./security";

describe("devUrlOf", () => {
  test("loads the Vite server only in an app started from the source", () => {
    const url = "http://localhost:8150/";
    expect([
      devUrlOf({ packaged: false, devUrl: url }),
      devUrlOf({ packaged: true, devUrl: url }),
      devUrlOf({ packaged: false, devUrl: undefined }),
      devUrlOf({ packaged: false, devUrl: "" }),
    ]).toEqual([url, undefined, undefined, undefined]);
  });
});

/** The policy's directives, each with its sources. */
const directives = (policy: string): Record<string, ReadonlyArray<string>> =>
  Object.fromEntries(
    policy.split(";").map((directive) => {
      const [name = "", ...sources] = directive.trim().split(/\s+/);
      return [name, sources];
    }),
  );

describe("contentSecurityPolicy", () => {
  test("connects to the app's own files and the given API origins only", () => {
    const policy = directives(contentSecurityPolicy(["https://api.example.com", "https://time.example.com"]));
    expect(policy["connect-src"]).toEqual(["'self'", "https://api.example.com", "https://time.example.com"]);
    expect(policy["default-src"]).toEqual(["'none'"]);
  });

  test("runs no inline or evaluated script, and allows inline styles on attributes only", () => {
    const policy = directives(contentSecurityPolicy(["https://api.example.com"]));
    const loosened = Object.entries(policy)
      .filter(([, sources]) => sources.includes("'unsafe-inline'") || sources.includes("'unsafe-eval'"))
      .map(([name]) => name);
    expect(loosened).toEqual(["style-src-attr"]);
    expect(policy["script-src"]).toEqual(["'self'", "'wasm-unsafe-eval'"]);
  });
});

describe("routeRendererRequest", () => {
  const dir = "/app/renderer";
  const route = (url: string, method = "GET") => routeRendererRequest(dir, method, url);

  test("serves the web build's files, and index.html for client routes", () => {
    expect([
      route("app://linday/today"),
      route("app://linday/"),
      route("app://linday/assets/index-1.js"),
      route("app://linday/assets/index-1.js", "HEAD"),
      route("app://linday/tasks/a%20b"),
    ]).toEqual([
      { _tag: "File", file: "/app/renderer/today", orIndex: true },
      { _tag: "File", file: "/app/renderer/", orIndex: true },
      { _tag: "File", file: "/app/renderer/assets/index-1.js", orIndex: false },
      { _tag: "File", file: "/app/renderer/assets/index-1.js", orIndex: false },
      { _tag: "File", file: "/app/renderer/tasks/a b", orIndex: true },
    ]);
  });

  test("refuses other methods, other hosts and schemes, bad encoding and paths out of the build", () => {
    expect([
      route("app://linday/today", "POST"),
      route("app://linday/today", "PUT"),
      route("app://other/today"),
      route("app://linday.evil/today"),
      route("https://linday/today"),
      route("app://linday/%E0%A4%A"),
      route("app://linday/today%00.js"),
      route("app://linday/%2e%2e%2f%2e%2e%2fetc%2fpasswd"),
      route("app://linday/..%2Frenderer-copy/index.html"),
    ]).toEqual([
      { _tag: "Refuse", status: 405 },
      { _tag: "Refuse", status: 405 },
      { _tag: "Refuse", status: 404 },
      { _tag: "Refuse", status: 404 },
      { _tag: "Refuse", status: 404 },
      { _tag: "Refuse", status: 400 },
      { _tag: "Refuse", status: 400 },
      { _tag: "Refuse", status: 404 },
      { _tag: "Refuse", status: 404 },
    ]);
  });
});
