const { main } = require("./scripts/migrate-sqlite-to-mysql");

main().catch((error) => {
  console.error(error.stack || error);
  process.exitCode = 1;
});