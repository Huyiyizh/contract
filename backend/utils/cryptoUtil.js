const crypto = require("node:crypto");

function cryptoId() {
  return `id_${Math.random().toString(16).slice(2)}${Date.now().toString(16)}`;
}

function hashPassword(password, salt) {
  return crypto.createHash("sha256").update(`${salt}:${password}`).digest("hex");
}

function randomHex(bytes = 32) {
  return crypto.randomBytes(bytes).toString("hex");
}

module.exports = { cryptoId, hashPassword, randomHex };
