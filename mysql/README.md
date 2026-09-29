# MySQL 文件

- `schema.sql`：从现有 SQLite/应用字段一对一映射的 MySQL 8 表结构。
- `local-data/`：隔离的本地 MySQL 数据目录（不提交）。
- `local-my.ini`：本地实例运行配置（不提交）。
- `local-admin.json`：本地实例管理员凭据（不提交、不要分享）。
- `backups/`：`npm run backup:mysql` 生成的备份（不提交）。

初始化及迁移：

```powershell
npm run mysql:local:init
npm run migrate:mysql
```