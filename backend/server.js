const http = require("node:http");
const { BIND_HOST, DB_DRIVER, FRONTEND_ORIGIN, PORT } = require("./config/appConfig");
const { initializeDatabase, databaseDescription } = require("./config/database");
const { handleAccount } = require("./controller/accountController");
const { handlePublicAuth, handleSession } = require("./controller/authController");
const { handleContract } = require("./controller/contractController");
const { handleHealth } = require("./controller/healthController");
const authService = require("./service/authService");
const contractService = require("./service/contractService");
const sessionMapper = require("./mapper/sessionMapper");
const { sendJson, setCorsHeaders } = require("./utils/http");

const server = http.createServer(async (req, res) => {
  setCorsHeaders(req, res);

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  try {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);

    if (handleHealth(url, req, res)) return;
    if (await handlePublicAuth(url, req, res)) return;

    const user = await authService.requireAuth(req);
    if (!user) {
      sendJson(res, { error: "Unauthorized" }, 401);
      return;
    }

    if (await handleSession(url, req, res, user)) return;
    if (await handleAccount(url, req, res, user)) return;
    if (await handleContract(url, req, res, user)) return;

    sendJson(res, { error: "Not found" }, 404);
  } catch (error) {
    if (error && Number.isInteger(error.statusCode)) {
      sendJson(res, { error: error.message }, error.statusCode);
      return;
    }
    console.error(error);
    sendJson(res, { error: "Server error" }, 500);
  }
});

start().catch((error) => {
  console.error("Failed to start API server:", error);
  process.exitCode = 1;
});

async function start() {
  await initializeDatabase();
  await authService.initDefaultUsers();
  await contractService.initContractData();
  await pruneSessions();
  const sessionPruneTimer = setInterval(pruneSessions, 24 * 60 * 60 * 1000);
  if (typeof sessionPruneTimer.unref === "function") sessionPruneTimer.unref();

  server.listen(PORT, BIND_HOST, () => {
    console.log(`API server: http://${BIND_HOST}:${PORT}`);
    console.log(`Database driver: ${DB_DRIVER}`);
    console.log(`Database: ${databaseDescription()}`);
    console.log(`Allowed frontend: ${FRONTEND_ORIGIN}`);
  });
}

async function pruneSessions() {
  try {
    await sessionMapper.deleteStale();
  } catch (error) {
    console.error("Session prune failed:", error);
  }
}

