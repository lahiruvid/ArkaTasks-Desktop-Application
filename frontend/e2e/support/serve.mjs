// Serves the static export (out/) the way Cloudflare Pages does, for the browser tests.
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../out/", import.meta.url));
const port = Number(process.env.PORT ?? 4173);
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json",
};

createServer((req, res) => {
  const path = normalize(
    decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname)
  );
  let file = join(root, path);
  if (
    file.startsWith(root) &&
    existsSync(file) &&
    statSync(file).isDirectory()
  ) {
    file = join(file, "index.html");
  }
  if (!file.startsWith(root) || !existsSync(file)) {
    res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
    return;
  }
  res.writeHead(200, {
    "Content-Type": types[extname(file)] ?? "application/octet-stream",
  });
  createReadStream(file).pipe(res);
}).listen(port, "127.0.0.1", () =>
  console.log(`Serving out/ on http://127.0.0.1:${port}`)
);
