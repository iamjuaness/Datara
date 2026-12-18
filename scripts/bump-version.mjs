// Sets the app version in every manifest. It does not create a tag: see docs/development/release-policy.md.
//
//   node scripts/bump-version.mjs 0.1.0-alpha.1          writes the version, then updates Cargo.lock
//   node scripts/bump-version.mjs --check 0.1.0-alpha.1  fails if a manifest has another version
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// SemVer with the channels of the release policy: stable, beta.N or alpha.N.
const VERSION = /^\d+\.\d+\.\d+(-(alpha|beta)\.\d+)?$/;
const MANIFESTS = [
  ["Cargo.toml", /(\[workspace\.package\]\r?\nversion = ")([^"]+)(")/],
  ["apps/desktop/package.json", /("version": ")([^"]+)(")/],
  ["apps/desktop/src-tauri/tauri.conf.json", /("version": ")([^"]+)(")/],
];

const args = process.argv.slice(2);
const check = args[0] === "--check";
const version = check ? args[1] : args[0];
if (!version || !VERSION.test(version)) {
  console.error("Give a version such as 0.1.0, 0.2.0-beta.1 or 0.1.0-alpha.1.");
  process.exit(1);
}

let wrong = 0;
for (const [file, pattern] of MANIFESTS) {
  const path = join(root, file);
  const text = readFileSync(path, "utf8");
  const match = text.match(pattern);
  if (!match) {
    console.error(`${file}: the version field was not found.`);
    process.exit(1);
  }
  if (check) {
    if (match[2] !== version) {
      console.error(`${file}: ${match[2]}, expected ${version}.`);
      wrong++;
    }
  } else {
    writeFileSync(path, text.replace(pattern, `$1${version}$3`));
    console.log(`${file}: ${match[2]} -> ${version}`);
  }
}
if (check) {
  if (wrong) process.exit(1);
  console.log(`All manifests have version ${version}.`);
} else {
  // Cargo.lock keeps the versions of the workspace crates.
  execSync("cargo update --workspace", { cwd: root, stdio: "inherit" });
}
