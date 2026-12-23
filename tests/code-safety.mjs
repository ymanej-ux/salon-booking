// Run:  npm test   (reads the project's own files and looks for risky patterns)
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const root = new URL("../", import.meta.url);
const read = (file) => readFileSync(new URL(file, root), "utf8");
const tracked = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean);

let pass = 0, fail = 0;
function check(name, ok, extra = "") {
  console.log((ok ? "✅ " : "❌ ") + name + (ok ? "" : "  " + extra));
  ok ? pass++ : fail++;
}
const textFiles = tracked.filter((f) => /\.(js|mjs|ts|html|css|json|md|sql|webmanifest)$/.test(f) && f !== "package-lock.json");
const pages = ["index.html", "admin.html"];
const browserJs = ["booking.js", "admin.js", "common.js", "slots.js", "pwa.js", "config.js", "sw.js"];

// 1. Browser code must never turn text into HTML or run text as code (that is how XSS attacks work)
const dangerous = [/\.innerHTML\b/, /\.outerHTML\b/, /insertAdjacentHTML/, /document\.write/, /\beval\s*\(/, /new Function\s*\(/, /setTimeout\s*\(\s*["'`]/];
for (const file of browserJs) {
  const code = read(file);
  const hit = dangerous.find((re) => re.test(code));
  check(`${file}: no innerHTML / eval / document.write`, !hit, String(hit));
}

// 2. Pages: strict Content-Security-Policy, no inline scripts, no inline handlers, no outside files
const config = read("config.js");
const projectUrl = config.match(/SUPABASE_URL = "([^"]+)"/)[1];
for (const page of pages) {
  const html = read(page);
  const csp = (html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/) || [])[1] || "";
  check(`${page}: has a Content-Security-Policy`, csp.length > 0);
  check(`${page}: scripts only from this site (script-src 'self')`, /script-src 'self'(;|$)/.test(csp), csp);
  check(`${page}: default-src 'none' (everything not listed is blocked)`, /default-src 'none'/.test(csp));
  check(`${page}: the ONLY outside address allowed is our own Supabase project`,
    (csp.match(/https?:\/\/[^\s;]+/g) || []).every((u) => u === projectUrl), csp);
  check(`${page}: no inline <script> blocks`, !/<script(?![^>]*\ssrc=)[^>]*>/i.test(html));
  check(`${page}: no inline event handlers (onclick=...)`, !/\son[a-z]+\s*=\s*["']/i.test(html));
  check(`${page}: loads nothing from outside sites`, !/(src|href)=["']https?:\/\//i.test(html));
}
check("admin.html: asks search engines not to list it (noindex)", /name="robots" content="noindex"/.test(read("admin.html")));
check("CSP blocks other sites from taking the form (form-action 'none')", pages.every((p) => /form-action 'none'/.test(read(p))));

// 3. Secrets must not be in any file that goes to GitHub
const secretPatterns = [
  ["Maya key", /\b[sp]k-[A-Za-z0-9]{30,}/],
  ["Supabase secret key", /sb_secret_[A-Za-z0-9_-]{10,}/],
  ["Resend API key", /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9_]{10,}|\bre_[A-Za-z0-9]{24,}/],
  ["private key block", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["GitHub token", /\bgh[pousr]_[A-Za-z0-9]{30,}/],
  ["password written in code", /password\s*[:=]\s*["'][^"'\s]{4,}["']/i],
];
for (const [label, re] of secretPatterns) {
  const found = textFiles.filter((f) => !f.startsWith("tests/") && re.test(read(f)));
  check(`no ${label} in the files that go to GitHub`, found.length === 0, found.join(", "));
}
const jwtFiles = textFiles.filter((f) => !f.startsWith("tests/") && /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./.test(read(f)));
check("no old-style JWT keys (eyJ...) in the files that go to GitHub", jwtFiles.length === 0, jwtFiles.join(", "));
check(".env files are not tracked by git", !tracked.some((f) => /(^|\/)\.env($|\.)/.test(f) && !f.endsWith(".env.example")));
check(".gitignore ignores .env", /^\.env$/m.test(read(".gitignore")));

// 4. The Edge Function must never put its secret in an answer, and must check the login
const fn = read("supabase/functions/send-confirmation/index.ts");
check("email function: demands the owner's login (Authorization header)", /headers\.get\("authorization"\)/.test(fn));
check("email function: the Resend key comes from a Secret, not from the code", /Deno\.env\.get\("RESEND_API_KEY"\)/.test(fn));
check("email function: does not use the service_role key", !/SERVICE_ROLE/i.test(fn));
check("email function: CORS is limited to our site, not '*'", !/Allow-Origin["']?\s*:\s*["']\*/.test(fn));

// 5. The database file: every table is locked
const sql = read("supabase-setup.sql");
const tables = [...sql.matchAll(/create table if not exists public\.(\w+)/g)].map((m) => m[1]);
for (const t of tables) check(`database: row-level security is ON for ${t}`, new RegExp(`alter table public\\.${t} enable row level security`).test(sql));
check("database: functions run with search_path = '' (no look-alike tricks)",
  [...sql.matchAll(/security definer/g)].length === [...sql.matchAll(/security definer set search_path = ''/g)].length);
check("database: no table is opened to everyone with 'grant ... to anon'", !/grant\s+(all|insert|update|delete)[^;]*on\s+(table\s+)?public\.[^;]*\bto\b[^;]*\b(anon|public)\b/i.test(sql));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
