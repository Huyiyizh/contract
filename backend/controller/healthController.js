const { DB_DRIVER } = require("../config/appConfig");
const { databaseDescription } = require("../config/database");
const { sendJson } = require("../utils/http");

function handleHealth(url, req, res) {
  if (url.pathname === "/api/health" && req.method === "GET") {
    sendJson(res, { ok: true, driver: DB_DRIVER, database: databaseDescription() });
    return true;
  }
  return false;
}

module.exports = { handleHealth };
