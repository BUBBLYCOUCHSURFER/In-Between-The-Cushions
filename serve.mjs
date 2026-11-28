#!/usr/bin/env node
/**
 * Zero-dependency static server for the In-Between The Cushions demo.
 *
 *   npm start            -> http://localhost:3000
 *   PORT=8080 npm start  -> http://localhost:8080
 *
 * A server is required (rather than opening index.html directly) because the
 * feed loads video files and the upload flow uses IndexedDB, both of which
 * behave inconsistently under the file:// protocol.
 */
import { createServer } from "node:http";
import { createReadStream, statSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)));
const PORT = Number(process.env.PORT) || 3000;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8"
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", ...headers });
  res.end(body);
}

const server = createServer((req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  } catch {
    return send(res, 400, "Bad request");
  }

  // Resolve inside ROOT only — no path traversal.
  let filePath = normalize(join(ROOT, pathname));
  if (!filePath.startsWith(ROOT)) return send(res, 403, "Forbidden");

  try {
    if (statSync(filePath).isDirectory()) filePath = join(filePath, "index.html");
  } catch {
    return send(res, 404, "Not found");
  }

  let stat;
  try {
    stat = statSync(filePath);
  } catch {
    return send(res, 404, "Not found");
  }

  const type = MIME[extname(filePath).toLowerCase()] || "application/octet-stream";
  const headers = {
    "Content-Type": type,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-cache"
  };

  // Range requests keep video seeking and autoplay smooth.
  const range = req.headers.range;
  if (range && /^bytes=/.test(range)) {
    const [startRaw, endRaw] = range.replace(/^bytes=/, "").split("-");
    let start = Number.parseInt(startRaw, 10);
    let end = endRaw ? Number.parseInt(endRaw, 10) : stat.size - 1;
    if (Number.isNaN(start)) start = 0;
    if (Number.isNaN(end) || end >= stat.size) end = stat.size - 1;
    if (start > end) {
      return send(res, 416, "Range not satisfiable", {
        "Content-Range": `bytes */${stat.size}`
      });
    }
    res.writeHead(206, {
      ...headers,
      "Content-Range": `bytes ${start}-${end}/${stat.size}`,
      "Content-Length": end - start + 1
    });
    return createReadStream(filePath, { start, end }).pipe(res);
  }

  res.writeHead(200, { ...headers, "Content-Length": stat.size });
  if (req.method === "HEAD") return res.end();
  createReadStream(filePath).pipe(res);
});

server.listen(PORT, () => {
  console.log(`\n  In-Between The Cushions running at http://localhost:${PORT}\n`);
  console.log("  Feed        /feed.html");
  console.log("  Upload      /upload.html");
  console.log("  Dashboard   /dashboard.html\n");
});
