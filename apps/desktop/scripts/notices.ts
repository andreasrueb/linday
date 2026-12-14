/**
 * Writes dist/THIRD_PARTY_NOTICES.txt, which electron-builder puts into the
 * app's Resources: the licence of every installed package the app is built
 * from (the runtime `dependencies` of apps/web, packages/shared and
 * apps/desktop, and theirs), and Electron's and Chromium's. Run by
 * `bun run build`, so the file always matches what is installed and bundled.
 */
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { formatNotices, type InstalledPackage, shippedPackages } from "../src/notices";

const root = path.resolve(import.meta.dirname, "../../..");
const WORKSPACES = ["apps/web", "packages/shared", "apps/desktop"];

interface PackageJson {
  readonly name: string;
  readonly version: string;
  readonly author?: string | { readonly name?: string };
  readonly license?: string | { readonly type?: string };
  readonly licenses?: ReadonlyArray<{ readonly type?: string }>;
  readonly homepage?: string;
  readonly repository?: string | { readonly url?: string };
  readonly dependencies?: Record<string, string>;
  readonly optionalDependencies?: Record<string, string>;
}

const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8")) as PackageJson;

/** `name` as seen from `dir`, as Node resolves it: up the directories through each node_modules. */
const findPackage = (dir: string, name: string): string | null => {
  for (let at = dir; ; at = path.dirname(at)) {
    const candidate = path.basename(at) === "node_modules" ? path.join(at, name) : path.join(at, "node_modules", name);
    if (existsSync(path.join(candidate, "package.json"))) return realpathSync(candidate);
    if (path.dirname(at) === at) return null;
  }
};

const LICENSE_FILE = /^(licen[cs]e|copying|notice|third[_-]party[_-]notices)(\.(md|txt|markdown))?$/i;

const authorOf = (json: PackageJson): string | null =>
  typeof json.author === "string" ? json.author : (json.author?.name ?? null);

const fallbackMitLicense = (author: string | null): string =>
  [
    "MIT License",
    ...(author === null ? [] : ["", `Copyright (c) ${author}`]),
    "",
    "Permission is hereby granted, free of charge, to any person obtaining a copy",
    'of this software and associated documentation files (the "Software"), to deal',
    "in the Software without restriction, including without limitation the rights",
    "to use, copy, modify, merge, publish, distribute, sublicense, and/or sell",
    "copies of the Software, and to permit persons to whom the Software is",
    "furnished to do so, subject to the following conditions:",
    "",
    "The above copyright notice and this permission notice shall be included in all",
    "copies or substantial portions of the Software.",
    "",
    'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR',
    "IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,",
    "FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE",
    "AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER",
    "LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,",
    "OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE",
    "SOFTWARE.",
  ].join("\n");

const licenseOf = (json: PackageJson): string | null => {
  if (typeof json.license === "string") return json.license;
  if (json.license?.type !== undefined) return json.license.type;
  const types = (json.licenses ?? []).flatMap((entry) => (entry.type === undefined ? [] : [entry.type]));
  return types.length === 0 ? null : types.join(" OR ");
};

const homepageOf = (json: PackageJson): string | null => {
  const repository = typeof json.repository === "string" ? json.repository : json.repository?.url;
  return json.homepage ?? repository ?? null;
};

const read = (dir: string): InstalledPackage => {
  const json = readJson(path.join(dir, "package.json"));
  const license = licenseOf(json);
  const files = readdirSync(dir)
    .filter((file) => LICENSE_FILE.test(file))
    .sort()
    .map((file) => ({ file, text: readFileSync(path.join(dir, file), "utf8") }));
  return {
    name: json.name,
    version: json.version,
    license,
    homepage: homepageOf(json),
    licenseTexts: files.length > 0 || license !== "MIT" ? files : [{ file: "LICENSE", text: fallbackMitLicense(authorOf(json)) }],
    dependencies: [...Object.keys(json.dependencies ?? {}), ...Object.keys(json.optionalDependencies ?? {})],
  };
};

const roots = WORKSPACES.flatMap((workspace) => {
  const dir = path.join(root, workspace);
  return Object.keys(readJson(path.join(dir, "package.json")).dependencies ?? {}).map((name) => ({ from: dir, name }));
});

const packages = shippedPackages(roots, (from, name) => {
  const dir = findPackage(from, name);
  return dir === null ? null : { ref: dir, pkg: read(dir) };
}).filter((pkg) => !pkg.name.startsWith("@linday/"));

const electronDist = path.join(findPackage(path.join(root, "apps/desktop"), "electron") ?? "", "dist");
const electronVersion = readFileSync(path.join(electronDist, "version"), "utf8").trim();
const extras = [
  { title: `Electron ${electronVersion}`, text: readFileSync(path.join(electronDist, "LICENSE"), "utf8") },
  {
    title: `Chromium (in Electron ${electronVersion})`,
    text: "Chromium's licences ship next to this file, in LICENSES.chromium.html.",
  },
];

const out = path.resolve(import.meta.dirname, "../dist/THIRD_PARTY_NOTICES.txt");
writeFileSync(out, formatNotices(packages, extras));
const unstated = packages.filter((pkg) => pkg.license === null).map((pkg) => pkg.name);
process.stdout.write(
  `notices: ${packages.length} packages in ${path.relative(root, out)}${unstated.length === 0 ? "" : `; no licence stated by ${unstated.join(", ")}`}.\n`,
);
