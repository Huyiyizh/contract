const userMapper = require("../mapper/userMapper");
const { hashPassword, randomHex, verifyPassword } = require("../utils/cryptoUtil");
const authService = require("./authService");
const emailCodeService = require("./emailCodeService");
const permissionService = require("./permissionService");

function isAdmin(user) {
  return permissionService.canManageUsers(user);
}

function publicProfile(user) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName || user.username,
    flowerName: user.flowerName || "",
    email: user.email || "",
  };
}

async function currentAccount(currentUser) {
  if (!currentUser?.username) return null;
  return userMapper.findByUsername(currentUser.username);
}

async function getProfile(currentUser) {
  const account = await currentAccount(currentUser);
  if (!account) return { status: 404, body: { error: "User not found" } };
  return { status: 200, body: { user: publicProfile(account) } };
}

async function updateProfile(currentUser, raw) {
  const account = await currentAccount(currentUser);
  if (!account) return { status: 404, body: { error: "User not found" } };

  const displayName = String(raw.displayName || "").trim();
  if (!displayName || displayName.length > 100) {
    return { status: 400, body: { error: "Display name must be 1-100 characters" } };
  }

  await userMapper.updateProfile(account.username, {
    displayName,
    flowerName: account.flowerName,
    email: account.email,
  });
  const updated = await userMapper.findByUsername(account.username);
  return { status: 200, body: { ok: true, user: publicProfile(updated) } };
}

async function sendEmailChangeCode(currentUser, raw, context = {}) {
  const account = await currentAccount(currentUser);
  if (!account) return { status: 404, body: { error: "User not found" } };

  const email = emailCodeService.cleanEmail(raw.email);
  if (email === emailCodeService.cleanEmail(account.email)) {
    return { status: 400, body: { error: "Email is unchanged" } };
  }
  return emailCodeService.sendEmailChangeCode({ username: account.username, email }, context);
}

async function changeEmail(currentUser, raw) {
  const account = await currentAccount(currentUser);
  if (!account) return { status: 404, body: { error: "User not found" } };

  const email = emailCodeService.cleanEmail(raw.email);
  if (email === emailCodeService.cleanEmail(account.email)) {
    return { status: 400, body: { error: "Email is unchanged" } };
  }
  const valid = await emailCodeService.verifyCode(
    { username: account.username, email, code: raw.code },
    "profile-email"
  );
  if (!valid) return { status: 400, body: { error: "Invalid email code" } };

  await userMapper.updateProfile(account.username, {
    displayName: account.displayName,
    flowerName: account.flowerName,
    email,
  });
  const updated = await userMapper.findByUsername(account.username);
  return { status: 200, body: { ok: true, user: publicProfile(updated) } };
}

async function changePassword(currentUser, raw) {
  const account = await currentAccount(currentUser);
  if (!account) return { status: 404, body: { error: "User not found" } };

  const currentPassword = String(raw.currentPassword || "");
  const newPassword = String(raw.newPassword || "");
  if (!verifyPassword(currentPassword, account.passwordSalt, account.passwordHash).valid) {
    return { status: 400, body: { error: "Current password is incorrect" } };
  }
  if (newPassword.length < 6 || newPassword.length > 64) {
    return { status: 400, body: { error: "Password must be 6-64 characters" } };
  }
  if (newPassword === currentPassword) {
    return { status: 400, body: { error: "New password must be different" } };
  }

  const passwordSalt = randomHex(16);
  await userMapper.updatePassword(account.username, passwordSalt, hashPassword(newPassword, passwordSalt));
  await authService.clearSessionsForUsername(account.username);
  return { status: 200, body: { ok: true, logout: true } };
}

async function listUsers(currentUser) {
  if (!isAdmin(currentUser)) return { status: 403, body: { error: "Forbidden" } };
  return { status: 200, body: { users: await userMapper.listRegisteredUsers() } };
}

async function sendPasswordCode(currentUser, username) {
  if (!isAdmin(currentUser)) return { status: 403, body: { error: "Forbidden" } };
  const target = await userMapper.findByUsername(String(username || "").trim());
  if (!target || target.username === "admin") return { status: 404, body: { error: "User not found" } };
  if (!target.email) return { status: 400, body: { error: "User has no email" } };
  return emailCodeService.sendCode({ username: target.username, email: target.email, purpose: "admin-reset" });
}

async function resetPassword(currentUser, username, raw) {
  if (!isAdmin(currentUser)) return { status: 403, body: { error: "Forbidden" } };
  const target = await userMapper.findByUsername(String(username || "").trim());
  if (!target || target.username === "admin") return { status: 404, body: { error: "User not found" } };

  const password = String(raw.password || "");
  if (password.length < 6 || password.length > 64) {
    return { status: 400, body: { error: "Password must be 6-64 characters" } };
  }
  if (!(await emailCodeService.verifyCode({ username: target.username, email: target.email, code: raw.code }, "admin-reset"))) {
    return { status: 400, body: { error: "Invalid email code" } };
  }

  const passwordSalt = randomHex(16);
  await userMapper.updatePassword(target.username, passwordSalt, hashPassword(password, passwordSalt));
  await authService.clearSessionsForUsername(target.username);
  return { status: 200, body: { ok: true } };
}

async function deleteUser(currentUser, username) {
  if (!isAdmin(currentUser)) return { status: 403, body: { error: "Forbidden" } };
  if (!(await userMapper.deleteByUsername(String(username || "").trim()))) return { status: 404, body: { error: "User not found" } };
  await authService.clearSessionsForUsername(username);
  return { status: 200, body: { ok: true } };
}

module.exports = {
  changeEmail,
  changePassword,
  deleteUser,
  getProfile,
  listUsers,
  resetPassword,
  sendEmailChangeCode,
  sendPasswordCode,
  updateProfile,
};
