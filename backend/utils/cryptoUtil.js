const crypto = require("node:crypto");

function cryptoId() {
  return `id_${crypto.randomUUID()}`;
}

const SCRYPT_PREFIX = "scrypt$";
const SCRYPT_OPTIONS = {
  N: 16_384,
  r: 8,
  p: 1,
  maxmem: 32 * 1024 * 1024,
};

function hashPassword(password, salt) {
  const derivedKey = crypto.scryptSync(String(password), String(salt), 64, SCRYPT_OPTIONS);
  return `${SCRYPT_PREFIX}${derivedKey.toString("hex")}`;
}

function verifyPassword(password, salt, storedHash) {
  const value = String(storedHash || "");
  if (value.startsWith(SCRYPT_PREFIX)) {
    const expected = Buffer.from(value.slice(SCRYPT_PREFIX.length), "hex");
    const actual = crypto.scryptSync(String(password), String(salt), expected.length || 64, SCRYPT_OPTIONS);
    return {
      valid: expected.length === actual.length && crypto.timingSafeEqual(expected, actual),
      needsUpgrade: false,
    };
  }

  // Existing installations stored a single SHA-256 digest. Accept it once so
  // a successful login can transparently upgrade the account to scrypt.
  const legacy = crypto.createHash("sha256").update(`${salt}:${password}`).digest("hex");
  const legacyBuffer = Buffer.from(legacy);
  const storedBuffer = Buffer.from(value);
  return {
    valid: storedBuffer.length === legacyBuffer.length && crypto.timingSafeEqual(legacyBuffer, storedBuffer),
    needsUpgrade: true,
  };
}

function randomHex(bytes = 32) {
  return crypto.randomBytes(bytes).toString("hex");
}

module.exports = { cryptoId, hashPassword, randomHex, verifyPassword };
