const fs = require("node:fs");
const contractService = require("../service/contractService");
const { readJson, sendJson } = require("../utils/http");

async function handleContract(url, req, res, user) {
  const contractPath = /^\/api\/contracts\/([^/]+)$/.exec(url.pathname);
  if (contractPath && req.method === "DELETE") {
    let contractId;
    try {
      contractId = decodeURIComponent(contractPath[1]);
    } catch {
      sendJson(res, { error: "Contract ID is invalid" }, 400);
      return true;
    }
    const result = await contractService.deleteContract(contractId, await readJson(req), user.id);
    sendJson(res, { ok: !result.conflict, ...result }, result.conflict ? 409 : 200);
    return true;
  }

  if (url.pathname === "/api/state" && req.method === "GET") {
    sendJson(res, await contractService.readState(user.id));
    return true;
  }

  if (url.pathname === "/api/state" && req.method === "PUT") {
    const result = await contractService.writeState(await readJson(req), user.id);
    if (result && result.conflict) {
      sendJson(res, { ok: false, conflict: true, revision: result.revision }, 409);
      return true;
    }
    sendJson(res, { ok: true, revision: result && result.revision });
    return true;
  }

  if (url.pathname === "/api/collections" && req.method === "POST") {
    const result = await contractService.recordCollection(await readJson(req), user.id);
    if (result.conflict) {
      sendJson(res, { ok: false, ...result }, 409);
      return true;
    }
    sendJson(res, { ok: true, ...result });
    return true;
  }

  if (url.pathname === "/api/database/download" && req.method === "GET") {
    await downloadDatabase(res, user);
    return true;
  }

  return false;
}

async function downloadDatabase(res, user) {
  const exported = await contractService.createUserDatabaseExport(user);
  if (!exported) {
    sendJson(res, { error: "Database not found" }, 404);
    return;
  }

  res.writeHead(200, {
    "Content-Type": "application/vnd.sqlite3",
    "Content-Disposition": `attachment; filename="${exported.filename}"`,
    "Content-Length": fs.statSync(exported.path).size,
  });
  fs.createReadStream(exported.path)
    .on("close", () => fs.rm(exported.path, { force: true }, () => {}))
    .pipe(res);
}

module.exports = { handleContract };
