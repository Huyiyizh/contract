const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { MYSQL_CONFIG, ROOT } = require("../backend/config/appConfig");

// Dump the MySQL database to mysql/backups/ and keep only the most recent
// BACKUP_KEEP files. Intended to be scheduled on the server, e.g. via cron:
//   0 3 * * *  cd /root/work/contract-mysql && npm run backup:mysql
//
// Requires `mysqldump` on PATH (installed with the MySQL server). The password
// is passed via the MYSQL_PWD environment variable so it never appears in the
// process argument list.

const KEEP = Math.max(1, Number(process.env.BACKUP_KEEP || 14));

async function main() {
  const backupsDir = path.join(ROOT, "mysql", "backups");
  fs.mkdirSync(backupsDir, { recursive: true });

  const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 19);
  const outPath = path.join(backupsDir, `${MYSQL_CONFIG.database}-${stamp}.sql`);

  await dump(outPath);
  rotate(backupsDir);
  console.log(`MySQL backup written: ${outPath}`);
}

function dump(outPath) {
  return new Promise((resolve, reject) => {
    const args = [
      `-h${MYSQL_CONFIG.host}`,
      `-P${String(MYSQL_CONFIG.port)}`,
      `-u${MYSQL_CONFIG.user}`,
      "--single-transaction",
      "--quick",
      "--no-tablespaces",
      "--default-character-set=utf8mb4",
      MYSQL_CONFIG.database,
    ];

    const out = fs.createWriteStream(outPath);
    const child = spawn("mysqldump", args, {
      env: { ...process.env, MYSQL_PWD: MYSQL_CONFIG.password },
    });

    let stderr = "";
    child.stdout.pipe(out);
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (error) => {
      out.close();
      fs.rm(outPath, { force: true }, () => {});
      reject(error.code === "ENOENT" ? new Error("mysqldump not found on PATH") : error);
    });
    child.on("close", (code) => {
      out.close();
      if (code === 0) {
        resolve();
        return;
      }
      fs.rm(outPath, { force: true }, () => {});
      reject(new Error(`mysqldump exited with code ${code}: ${stderr.trim()}`));
    });
  });
}

function rotate(dir) {
  const files = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .map((name) => ({ name, time: fs.statSync(path.join(dir, name)).mtimeMs }))
    .sort((a, b) => b.time - a.time);

  for (const file of files.slice(KEEP)) {
    fs.rm(path.join(dir, file.name), { force: true }, () => {});
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
