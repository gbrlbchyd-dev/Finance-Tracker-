import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".vite",
  ".pnpm-store",
]);
const IGNORED_FILES = new Set([
  "pnpm-lock.yaml",
  path.normalize("scripts/check-hygiene.mjs"),
]);

const CODE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
]);
const SCANNABLE_EXTENSIONS = new Set([
  ...CODE_EXTENSIONS,
  ".sql",
  ".json",
  ".yml",
  ".yaml",
  ".html",
  ".css",
]);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (IGNORED_DIRS.has(entry)) {
      continue;
    }
    const full = path.join(dir, entry);
    const rel = path.normalize(path.relative(ROOT, full));
    if (IGNORED_FILES.has(rel)) {
      continue;
    }
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walk(full, out);
      continue;
    }
    const ext = path.extname(entry);
    if (SCANNABLE_EXTENSIONS.has(ext) || entry === ".env.example") {
      out.push({ full, rel, ext });
    }
  }
  return out;
}

function isTestFile(rel) {
  const normalized = rel.split(path.sep).join("/");
  return normalized.includes("/__tests__/") || /\.test\.[mc]?[jt]sx?$/.test(normalized);
}

const SECRET_RULES = [
  {
    name: "private-key-block",
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
  },
  {
    name: "github-pat",
    regex: /\bghp_[A-Za-z0-9]{20,}\b/,
  },
  {
    name: "aws-access-key",
    regex: /\bAKIA[0-9A-Z]{16}\b/,
  },
  {
    name: "hardcoded-client-secret",
    regex: /"client_secret"\s*:\s*"[^"]{4,}"/,
  },
];

const VITE_SECRET_RULE =
  /\bVITE_[A-Z0-9_]*(?:DATABASE_URL|SERVICE_ROLE|SECRET|PRIVATE_KEY|PASSWORD|AUTH_TOKEN|API_KEY)\b/;

const TS_SUPPRESSION_RULE = /\/\/\s*@ts-(?:ignore|nocheck)\b|\/\*\s*@ts-(?:ignore|nocheck)\b/;

const TEST_ONLY_RULE = /\b(?:describe|it|test)\.only\s*\(/;
const TEST_BARE_SKIP_RULE = /\b(?:describe|it|test)\.skip\s*\(/;
const TAUTOLOGY_RULE = /expect\(\s*true\s*\)\.toBe\(\s*true\s*\)/;

const violations = [];

for (const file of walk(ROOT)) {
  const content = readFileSync(file.full, "utf8");
  const lines = content.split(/\r?\n/);
  const testFile = isTestFile(file.rel);
  const codeFile = CODE_EXTENSIONS.has(file.ext);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lineNum = i + 1;

    for (const rule of SECRET_RULES) {
      if (rule.regex.test(line)) {
        violations.push(`${file.rel}:${lineNum} [${rule.name}] Potential hardcoded secret detected`);
      }
    }

    if (VITE_SECRET_RULE.test(line)) {
      violations.push(`${file.rel}:${lineNum} [vite-secret] Secret-like variable must not use VITE_ prefix`);
    }

    if (codeFile && TS_SUPPRESSION_RULE.test(line)) {
      violations.push(`${file.rel}:${lineNum} [ts-suppression] Avoid @ts-ignore / @ts-nocheck`);
    }

    if (codeFile && testFile) {
      if (TEST_ONLY_RULE.test(line)) {
        violations.push(`${file.rel}:${lineNum} [test-only] Remove .only() before merging`);
      }
      if (TEST_BARE_SKIP_RULE.test(line)) {
        violations.push(`${file.rel}:${lineNum} [test-skip] Remove bare .skip() (use describe.skipIf for env-gated suites)`);
      }
      if (TAUTOLOGY_RULE.test(line)) {
        violations.push(`${file.rel}:${lineNum} [tautology] Remove meaningless expect(true).toBe(true) assertion`);
      }
    }
  }
}

if (violations.length > 0) {
  console.error(`Hygiene check failed (${violations.length} issue${violations.length === 1 ? "" : "s"}):`);
  for (const issue of violations) {
    console.error(`  - ${issue}`);
  }
  process.exit(1);
}

console.log("Hygiene check passed (0 issues).");
