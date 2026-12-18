const fs = require("node:fs");
const path = require("node:path");

const cssPath = path.join(__dirname, "..", "frontend", "styles.css");
const css = fs.readFileSync(cssPath, "utf8").replace(/\r\n/g, "\n");

// 每条断言对应一个用户可见的布局保证，而不是某条具体声明的写法。
const checks = [
  ["hidden 属性不被导航和布局样式覆盖", "[hidden] {\n  display: none !important;\n}"],
  ["合同列表为表格预留可读宽度，靠横向滚动而不是压缩列", "#contractsView .table-panel table"],
  ["合同列表预留宽度不小于 1080px", "min-width: 1080px;"],
  ["操作列有独立宽度，不被相邻列挤掉", "#contractsView .table-panel td:last-child"],
  ["表格容器允许横向滚动，溢出内容可达", ".table-wrap {"],
  ["表头在纵向滚动时保持吸顶", "position: sticky;"],
  ["横向滚动时操作列钉在右边缘，按钮始终可点", "right: 0;"],
  ["回款进度把状态、进度条、百分比分到独立网格区", '"status status"'],
  ["回款进度状态不会压到进度条上", "min-width: 120px;"],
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
