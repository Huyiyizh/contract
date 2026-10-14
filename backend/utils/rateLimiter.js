const crypto = require("node:crypto");

const buckets = new Map();
const CLEANUP_INTERVAL_MS = 60 * 1000;
let lastCleanupAt = 0;

function checkRateLimit(key, limit, windowMs) {
  const now = Date.now();
  cleanup(now);
  const current = buckets.get(key);
  if (!current || current.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSeconds: 0 };
  }
  if (current.count < limit) {
    current.count += 1;
    return { allowed: true, retryAfterSeconds: 0 };
  }
  return {
    allowed: false,
    retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
  };
}

function hashRateLimitKey(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

function cleanup(now) {
  if (now - lastCleanupAt < CLEANUP_INTERVAL_MS) return;
  lastCleanupAt = now;
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

module.exports = { checkRateLimit, hashRateLimitKey };
