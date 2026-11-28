#!/usr/bin/env node
/**
 * Zero-dependency site checker for In-Between The Cushions.
 *
 *   node scripts/check-site.mjs              # HTML lint + internal link check
 *   node scripts/check-site.mjs --external   # also HEAD-check external links
 *
 * Exits 1 if any error is found, 0 otherwise. Warnings never fail the build.
 *
 * Why this exists: the site is served from a GitHub Pages *subpath*
 * (/In-Between-The-Cushions/), so a single root-relative href like "/feed.html"
 * would 404 in production while working fine on localhost. That class of bug is
 * exactly what this catches.
 */

import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, dirname, resolve, relative, extname, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const CHECK_EXTERNAL = process.argv.includes("--external");

const SKIP_DIRS = new Set(["node_modules", ".git", ".github", "scripts", "qc"]);
const errors = [];
const warnings = [];
const err = (file, msg) => errors.push(`${file}: ${msg}`);
const warn = (file, msg) => warnings.push(`${file}: ${msg}`);

/* ------------------------------------------------------------------ walk */

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") && entry.name !== ".nojekyll") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(full, out);
    } else {
      out.push(full);
    }
  }
  return out;
}

const allFiles = walk(ROOT);
const htmlFiles = allFiles.filter((f) => extname(f) === ".html").sort();
const rel = (f) => relative(ROOT, f).split(sep).join("/");

if (!htmlFiles.length) {
  console.error("No HTML files found — is the working directory right?");
  process.exit(1);
}

/* -------------------------------------------------------------- html lint */

// Tags that must be balanced. Void/self-closing elements are excluded.
const BALANCED = [
  "html", "head", "body", "div", "section", "article", "aside", "main",
  "nav", "header", "footer", "ul", "ol", "li", "table", "thead", "tbody",
  "tr", "td", "th", "form", "select", "button", "a", "p", "h1", "h2", "h3",
  "h4", "h5", "h6", "span", "label", "figure", "figcaption", "details",
  "summary", "video", "picture", "blockquote", "dl", "dt", "dd",
];

const localRefs = new Map(); // file -> [{ref, attr}]
const externalRefs = new Set();

/** True for "https://host" or "https://host/" with no path — a preconnect target. */
function isBareOrigin(url) {
  try {
    const u = new URL(url);
    return (u.pathname === "/" || u.pathname === "") && !u.search && !u.hash;
  } catch {
    return false;
  }
}

for (const file of htmlFiles) {
  const name = rel(file);
  const src = readFileSync(file, "utf8");

  // --- document basics
  if (!/^\s*<!doctype html>/i.test(src)) err(name, "missing <!doctype html>");
  if (!/<html[^>]*\slang=/i.test(src)) err(name, "missing lang attribute on <html>");
  if (!/<meta[^>]+charset=/i.test(src)) err(name, "missing <meta charset>");
  if (!/<meta[^>]+name=["']viewport["']/i.test(src)) err(name, "missing viewport meta");
  if (!/<title>[^<]+<\/title>/i.test(src)) err(name, "missing or empty <title>");

  // --- duplicate ids
  const ids = new Map();
  for (const m of src.matchAll(/\sid=["']([^"']+)["']/g)) {
    ids.set(m[1], (ids.get(m[1]) || 0) + 1);
  }
  for (const [id, count] of ids) {
    if (count > 1) err(name, `duplicate id "${id}" (${count}×)`);
  }

  // --- tag balance
  for (const tag of BALANCED) {
    const open = (src.match(new RegExp(`<${tag}(?=[\\s>/])`, "gi")) || []).length;
    const close = (src.match(new RegExp(`</${tag}\\s*>`, "gi")) || []).length;
    if (open !== close) {
      err(name, `unbalanced <${tag}>: ${open} open, ${close} close`);
    }
  }

  // --- images need alt text
  for (const m of src.matchAll(/<img\b[^>]*>/gi)) {
    if (!/\salt\s*=/i.test(m[0])) {
      err(name, `<img> without alt: ${m[0].slice(0, 70)}…`);
    }
  }

  // --- collect references
  const refs = [];
  for (const m of src.matchAll(/\s(href|src|poster|action)\s*=\s*["']([^"']*)["']/gi)) {
    refs.push({ attr: m[1].toLowerCase(), ref: m[2].trim() });
  }
  localRefs.set(file, refs);

  for (const { attr, ref } of refs) {
    if (!ref) continue;
    if (/^(https?:)?\/\//i.test(ref)) {
      // A bare origin (https://fonts.gstatic.com) is a preconnect / dns-prefetch
      // target, not a navigable link — those legitimately answer 404 at "/".
      if (/^https?:\/\//i.test(ref) && !isBareOrigin(ref)) externalRefs.add(ref);
      continue;
    }
    if (/^(mailto:|tel:|data:|javascript:|blob:)/i.test(ref)) continue;
    if (ref.startsWith("#")) {
      // in-page anchor — verify the target id exists
      const id = ref.slice(1);
      if (id && !ids.has(id)) err(name, `anchor "${ref}" has no matching id`);
      continue;
    }
    if (ref.startsWith("/")) {
      err(
        name,
        `root-relative ${attr}="${ref}" — breaks on the GitHub Pages subpath; use a relative path`
      );
      continue;
    }
    // strip query + hash, resolve against the file's own directory
    const clean = ref.split("#")[0].split("?")[0];
    if (!clean) continue;
    const target = resolve(dirname(file), clean);
    if (!target.startsWith(ROOT)) {
      err(name, `${attr}="${ref}" escapes the repository root`);
      continue;
    }
    if (!existsSync(target)) {
      err(name, `broken ${attr}="${ref}" — no such file`);
      continue;
    }
    if (statSync(target).isDirectory() && !existsSync(join(target, "index.html"))) {
      err(name, `${attr}="${ref}" points at a directory with no index.html`);
    }
  }
}

/* --------------------------------------------------- referenced-but-unused */

const referenced = new Set();
for (const refs of localRefs.values()) {
  for (const { ref } of refs) {
    const clean = ref.split("#")[0].split("?")[0];
    if (!clean || /^(https?:)?\/\//i.test(clean) || clean.startsWith("/")) continue;
    if (/^(mailto:|tel:|data:|javascript:|blob:)/i.test(clean)) continue;
    referenced.add(clean);
  }
}

// Every page should be reachable from somewhere (nav, footer, or a link).
for (const file of htmlFiles) {
  const name = rel(file);
  if (name === "index.html") continue;
  const base = name.split("/").pop();
  const linked = [...referenced].some((r) => r === base || r.endsWith("/" + base));
  if (!linked) warn(name, "not linked from any other page");
}

/* --------------------------------------------------------- external links */

async function checkExternal() {
  const urls = [...externalRefs].sort();
  if (!urls.length) return;
  console.log(`\nChecking ${urls.length} external link(s)…`);
  for (const url of urls) {
    let status = 0;
    let note = "";
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 12000);
        const res = await fetch(url, {
          method: "GET",
          redirect: "follow",
          signal: ctrl.signal,
          headers: { "user-agent": "in-between-the-cushions-link-check" },
        });
        clearTimeout(timer);
        status = res.status;
        if (status < 400) break;
      } catch (e) {
        note = e.name === "AbortError" ? "timed out" : e.message;
      }
    }
    if (status === 404 || status === 410) {
      err("external", `${url} → HTTP ${status}`);
    } else if (status >= 400) {
      warn("external", `${url} → HTTP ${status}`);
    } else if (!status) {
      warn("external", `${url} → unreachable (${note || "network error"})`);
    } else {
      console.log(`  ok  ${status}  ${url}`);
    }
  }
}

/* ------------------------------------------------------------------ report */

console.log(`\nIn-Between The Cushions — site check`);
console.log(`  ${htmlFiles.length} HTML pages, ${allFiles.length} files total\n`);

if (CHECK_EXTERNAL) await checkExternal();

if (warnings.length) {
  console.log(`\n${warnings.length} warning(s):`);
  for (const w of warnings) console.log(`  ! ${w}`);
}

if (errors.length) {
  console.log(`\n${errors.length} error(s):`);
  for (const e of errors) console.log(`  ✗ ${e}`);
  console.log("\nFAILED\n");
  process.exit(1);
}

console.log(`\nAll checks passed${warnings.length ? ` (${warnings.length} warning(s))` : ""}.\n`);
