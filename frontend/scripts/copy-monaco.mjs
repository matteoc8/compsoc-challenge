// Copies Monaco (the editor inside VS Code) into public/monaco so the compiler page loads it
// from this site, not a CDN that a school network might block. Runs before dev and build.
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const from = join(root, "node_modules", "monaco-editor", "min", "vs");
const to = join(root, "public", "monaco", "vs");
const version = JSON.parse(readFileSync(join(root, "node_modules", "monaco-editor", "package.json"), "utf8")).version;
const stamp = join(to, ".version");

if (existsSync(stamp) && readFileSync(stamp, "utf8") === version) process.exit(0);
cpSync(from, to, { recursive: true });
cpSync(join(root, "node_modules", "monaco-editor", "package.json"), join(to, "..", "package.json"));
writeFileSync(stamp, version);
console.log(`Copied Monaco ${version} to public/monaco`);
