const { sendJson } = require("../utils/http");

function handleHealth(url, req, res) {
  if (url.pathname === "/api/health" && req.method === "GET") {
    sendJson(res, { ok: true });
    return true;
  }
  return false;
}

module.exports = { handleHealth };
