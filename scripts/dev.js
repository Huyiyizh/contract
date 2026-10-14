const { spawn } = require("node:child_process");
const net = require("node:net");
const path = require("node:path");
const { loadEnv } = require("../backend/config/env");

loadEnv(path.resolve(__dirname, ".."));

let children = [];
let stopping = false;

main();

async function main() {
  const backendPort = await findFreePort(Number(process.env.API_PORT || 3001));
  const frontendPort = await findFreePort(Number(process.env.FRONTEND_PORT || 5173));
  const env = {
    ...process.env,
    API_PORT: String(backendPort),
    FRONTEND_PORT: String(frontendPort),
    API_BIND_HOST: process.env.API_BIND_HOST || process.env.BIND_HOST || "127.0.0.1",
    FRONTEND_BIND_HOST: process.env.FRONTEND_BIND_HOST || "0.0.0.0",
    FRONTEND_ORIGIN: process.env.FRONTEND_ORIGIN || `http://127.0.0.1:${frontendPort}`,
    CONTRACT_API_BASE: Object.hasOwn(process.env, "CONTRACT_API_BASE")
      ? process.env.CONTRACT_API_BASE
      : `http://127.0.0.1:${backendPort}`,
    CONTRACT_API_TARGET: process.env.CONTRACT_API_TARGET || `http://127.0.0.1:${backendPort}`,
  };

  const commands = [
    { name: "backend", command: process.execPath, args: ["backend/server.js"] },
    { name: "frontend", command: process.execPath, args: ["frontend/server.js"] },
  ];

  children = commands.map(({ name, command, args }) => startChild(name, command, args, env));

  process.on("SIGINT", () => {
    stopAll();
    process.exit(0);
  });

  process.on("SIGTERM", () => {
    stopAll();
    process.exit(0);
  });
}

function stopAll() {
  stopping = true;
  for (const child of children) if (!child.killed) child.kill();
}

function startChild(name, command, args, env) {
  const child = spawn(command, args, { cwd: process.cwd(), env, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", (chunk) => process.stdout.write(`[${name}] ${chunk}`));
  child.stderr.on("data", (chunk) => process.stderr.write(`[${name}] ${chunk}`));
  child.on("exit", (code, signal) => {
    if (stopping) return;
    const reason = signal ? `signal ${signal}` : `code ${code}`;
    console.error(`[${name}] exited with ${reason}`);
    stopAll();
    process.exit(code || 1);
  });
  return child;
}

function findFreePort(startPort) {
  return new Promise((resolve) => {
    const tryPort = (port) => {
      const server = net.createServer();
      server.once("error", () => tryPort(port + 1));
      server.once("listening", () => server.close(() => resolve(port)));
      server.listen(port);
    };
    tryPort(startPort);
  });
}
