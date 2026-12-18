const { StringDecoder } = require("node:string_decoder");
const { ALLOWED_ORIGINS } = require("../config/appConfig");

function readBody(req) {
  return new Promise((resolve, reject) => {
    // Decode incrementally so multi-byte characters split across TCP chunks
    // are not replaced with U+FFFD.
    const decoder = new StringDecoder("utf8");
    let body = "";
    let bytes = 0;
    let tooLarge = false;
    req.on("data", (chunk) => {
      if (tooLarge) return;
      const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += data.length;
      if (bytes > 5_000_000) {
        tooLarge = true;
        body = "";
        return;
      }
      body += decoder.write(data);
    });
    req.on("end", () => {
      if (tooLarge) {
        reject(new Error("Request body too large"));
        return;
      }
      resolve(body + decoder.end());
    });
    req.on("error", reject);
  });
}

async function readJson(req) {
  try {
    const body = JSON.parse((await readBody(req)) || "{}");
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      const error = new Error("JSON body must be an object");
      error.statusCode = 400;
      throw error;
    }
    return body;
  } catch (error) {
    if (error.message === "Request body too large") {
      error.statusCode = 413;
    } else if (error instanceof SyntaxError) {
      error.statusCode = 400;
      error.message = "Invalid JSON body";
    }
    throw error;
  }
}

function getClientIp(req) {
  const peer = normalizeIp(String(req.socket?.remoteAddress || "unknown"));
  // Trust X-Forwarded-For only when the immediate peer is the local reverse
  // proxy. A directly exposed backend must not accept a spoofed header.
  if (isLoopback(peer)) {
    const forwarded = String(req.headers?.["x-forwarded-for"] || "").split(",")[0].trim();
    if (forwarded) return normalizeIp(forwarded);
  }
  return peer;
}

function normalizeIp(value) {
  return value.startsWith("::ffff:") ? value.slice(7) : value;
}

function isLoopback(value) {
  return value === "127.0.0.1" || value === "::1" || value === "localhost";
}

function sendJson(res, data, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

function setCorsHeaders(req, res) {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("Cache-Control", "no-store");
}

module.exports = { getClientIp, readJson, sendJson, setCorsHeaders };
