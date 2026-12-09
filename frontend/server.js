const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { loadEnv } = require("../backend/config/env");

loadEnv(path.resolve(__dirname, ".."));

const PORT = Number(process.env.FRONTEND_PORT || process.env.PORT || 5173);
const BIND_HOST = process.env.FRONTEND_BIND_HOST || "0.0.0.0";
const API_BASE = process.env.CONTRACT_API_BASE ?? "";
const API_TARGET = process.env.CONTRACT_API_TARGET || "http://127.0.0.1:3001";
const ROOT = __dirname;

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  if (url.pathname.startsWith("/api/")) {
    proxyApi(req, res, url);
    return;
  }

  let cleanPath;
  try {
    cleanPath = decodeURIComponent(url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, ""));
  } catch {
    sendText(res, "Bad request", 400);
    return;
  }
  const filePath = path.normalize(path.join(ROOT, cleanPath));
  const relativePath = path.relative(ROOT, filePath);

  if (relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
    sendText(res, "Forbidden", 403);
    return;
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      if (!path.extname(filePath)) {
        fs.readFile(path.join(ROOT, "index.html"), (indexError, indexContent) => {
          if (indexError) {
            sendText(res, "Not found", 404);
            return;
          }
          res.writeHead(200, { "Content-Type": contentType("index.html") });
          res.end(injectRuntimeConfig(indexContent));
        });
        return;
      }
      sendText(res, "Not found", 404);
      return;
    }
    res.writeHead(200, { "Content-Type": contentType(filePath) });
    res.end(path.basename(filePath) === "index.html" ? injectRuntimeConfig(content) : content);
  });
});

server.listen(PORT, BIND_HOST, () => {
  console.log(`Frontend server: http://${BIND_HOST}:${PORT}`);
});

function sendText(res, text, status = 200) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(text);
}

function contentType(filePath) {
  const map = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".svg": "image/svg+xml",
  };
  return map[path.extname(filePath).toLowerCase()] || "application/octet-stream";
}

function injectRuntimeConfig(content) {
  const runtimeApiBase = API_BASE || "__SAME_ORIGIN__";
  const script =
    runtimeApiBase === "__SAME_ORIGIN__"
      ? "window.CONTRACT_API_BASE = window.location.origin;"
      : `window.CONTRACT_API_BASE = ${JSON.stringify(runtimeApiBase)};`;
  return String(content).replace(
    "</head>",
    `  <script>${script}</script>\n  </head>`
  );
}

function proxyApi(req, res, url) {
    const target = new URL(url.pathname + url.search, API_TARGET);
    // The backend sees this proxy as a loopback peer. Forward the real client
    // address so IP-based login/code throttling is not shared by all users.
    const clientIp = String(req.socket?.remoteAddress || "unknown").replace(/^::ffff:/, "");
    const proxyReq = http.request(
      target,
      {
        method: req.method,
        headers: { ...req.headers, host: target.host, "x-forwarded-for": clientIp },
      },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 500, proxyRes.headers);
      proxyRes.pipe(res);
    }
  );

  proxyReq.on("error", () => {
    if (!res.headersSent) sendText(res, "API proxy error", 502);
  });

  req.pipe(proxyReq);
}
