const accountService = require("../service/accountService");
const { getClientIp, readJson, sendJson } = require("../utils/http");

async function handleAccount(url, req, res, user) {
  if (url.pathname === "/api/account/profile" && req.method === "GET") {
    const result = await accountService.getProfile(user);
    sendJson(res, result.body, result.status);
    return true;
  }

  if (url.pathname === "/api/account/profile" && req.method === "PUT") {
    const result = await accountService.updateProfile(user, await readJson(req));
    sendJson(res, result.body, result.status);
    return true;
  }

  if (url.pathname === "/api/account/email-code" && req.method === "POST") {
    const result = await accountService.sendEmailChangeCode(user, await readJson(req), { ip: getClientIp(req) });
    sendJson(res, result.body, result.status);
    return true;
  }

  if (url.pathname === "/api/account/email" && req.method === "PUT") {
    const result = await accountService.changeEmail(user, await readJson(req));
    sendJson(res, result.body, result.status);
    return true;
  }

  if (url.pathname === "/api/account/password" && req.method === "PUT") {
    const result = await accountService.changePassword(user, await readJson(req));
    sendJson(res, result.body, result.status);
    return true;
  }

  if (url.pathname === "/api/admin/users" && req.method === "GET") {
    const result = await accountService.listUsers(user);
    sendJson(res, result.body, result.status);
    return true;
  }

  const passwordCodeMatch = url.pathname.match(/^\/api\/admin\/users\/([^/]+)\/password-code$/);
  if (passwordCodeMatch && req.method === "POST") {
    const result = await accountService.sendPasswordCode(user, decodeURIComponent(passwordCodeMatch[1]));
    sendJson(res, result.body, result.status);
    return true;
  }

  const passwordMatch = url.pathname.match(/^\/api\/admin\/users\/([^/]+)\/password$/);
  if (passwordMatch && req.method === "PUT") {
    const result = await accountService.resetPassword(user, decodeURIComponent(passwordMatch[1]), await readJson(req));
    sendJson(res, result.body, result.status);
    return true;
  }

  const deleteMatch = url.pathname.match(/^\/api\/admin\/users\/([^/]+)$/);
  if (deleteMatch && req.method === "DELETE") {
    const result = await accountService.deleteUser(user, decodeURIComponent(deleteMatch[1]));
    sendJson(res, result.body, result.status);
    return true;
  }

  return false;
}

module.exports = { handleAccount };
