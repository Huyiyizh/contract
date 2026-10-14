const authService = require("../service/authService");
const emailCodeService = require("../service/emailCodeService");
const { getClientIp, readJson, sendJson } = require("../utils/http");

async function handlePublicAuth(url, req, res) {
  if (url.pathname === "/api/email/code" && req.method === "POST") {
    const result = await emailCodeService.sendCode(await readJson(req), { ip: getClientIp(req) });
    sendJson(res, result.body, result.status);
    return true;
  }
  if (url.pathname === "/api/login" && req.method === "POST") {
    const result = await authService.login(await readJson(req), { ip: getClientIp(req) });
    sendJson(res, result.body, result.status);
    return true;
  }
  if (url.pathname === "/api/register" && req.method === "POST") {
    const result = await authService.registerUser(await readJson(req));
    sendJson(res, result.body, result.status);
    return true;
  }
  if (url.pathname === "/api/password/reset" && req.method === "POST") {
    const result = await authService.resetPassword(await readJson(req));
    sendJson(res, result.body, result.status);
    return true;
  }
  return false;
}

async function handleSession(url, req, res, user) {
  if (url.pathname === "/api/session" && req.method === "GET") {
    sendJson(res, { ok: true, user });
    return true;
  }
  if (url.pathname === "/api/logout" && req.method === "POST") {
    await authService.logout(req);
    sendJson(res, { ok: true });
    return true;
  }
  return false;
}

module.exports = { handlePublicAuth, handleSession };
