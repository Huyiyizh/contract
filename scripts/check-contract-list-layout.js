const fs = require("node:fs");
const path = require("node:path");

const cssPath = path.join(__dirname, "..", "frontend", "styles.css");
const css = fs.readFileSync(cssPath, "utf8");

const checks = [
  ["contract table has a wider fixed inspection width", "#contractsView .table-panel table"],
  ["contract table preserves the action column edge", "min-width: 1420px;"],
  ["contract action column has enough room", "#contractsView .table-panel th:last-child"],
  ["contract table scroll keeps the right border visible", "padding-right: 12px;"],
  ["rate cell stacks status above progress", "grid-template-areas:"],
  ["rate status does not sit on the progress bar", "grid-area: status;"],
  ["rate progress uses its own row", "grid-area: progress;"],
  ["rate percent stays aligned beside the bar", "grid-area: percent;"],
];

const missing = checks.filter(([, needle]) => !css.includes(needle));

if (missing.length) {
  console.error("Missing contract list layout CSS rules:");
  for (const [name] of missing) {
    console.error(`- ${name}`);
  }
  process.exit(1);
}

console.log("Contract list layout CSS checks passed.");
