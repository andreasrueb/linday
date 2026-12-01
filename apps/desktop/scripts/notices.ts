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
    const candidate =
      path.basename(at) === "node_modules" ? path.join(at, name) : path.join(at, "node_modules", name);
    if (existsSync(path.join(candidate, "package.json"))) return realpathSync(candidate);
    if (path.dirname(at) === at) return null;
  }
};

const LICENSE_FILE = /^(licen[cs]e|copying|notice)(\.(md|txt|markdown))?$/i;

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
  return {
    name: json.name,
    version: json.version,
    license: licenseOf(json),
    homepage: homepageOf(json),
    licenseTexts: readdirSync(dir)
      .filter((file) => LICENSE_FILE.test(file))
      .sort()
      .map((file) => ({ file, text: readFileSync(path.join(dir, file), "utf8") })),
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
