# 合同回款管理系统（本地 MySQL）

这是原项目的独立副本。原目录 `../contract-mysql` 不会被此副本修改；本副本默认连接本机 `127.0.0.1:3388` 的隔离 MySQL 8 实例。

> 注意：未配置 `.env` 时，`DB_DRIVER` 的代码默认值为 `sqlite`，应用实际使用 `data/contract-manager.sqlite`。要使用上述 MySQL 实例，请先复制 `.env.example` 为 `.env` 并设置 `DB_DRIVER=mysql`。

## 数据字段原则

MySQL 业务表按现有 SQLite 数据库一对一映射：

- `contracts` 仍保存原有 `no/company/project/signed_date/amount/pay_by_ratio/total_installments/user_id/deleted_at`。
- `payments` 仍保存原有分期字段。
- `users`、`departments`、`teams`、`positions`、`staff_profiles`、`email_codes`、`sessions`、`user_sessions` 均按 SQLite 已存在列迁移。
- 没有拆出虚构的客户、项目、币种、联系人等业务字段。
- `payment_collections`、`user_state_revisions`、`audit_logs` 只承载项目当前已经使用的部分回款、并发版本和审计能力。

SQLite 文件 `data/contract-manager.sqlite` 只作为迁移来源和原始备份；应用运行时使用 MySQL。

生产环境必须设置 `ADMIN_INITIAL_PASSWORD` 和 `DEFAULT_USER_PASSWORD`，且每个密码至少 12 个字符；不能使用示例值或 `123456`。应用账号必须是最小权限 MySQL 用户，禁止使用 `root`。

## 首次初始化

要求：Node.js 22.5+、MySQL 8（本机已安装 `mysqld.exe`）。

```powershell
npm install
npm run mysql:local:init
npm run migrate:mysql
npm start
```

访问：<http://127.0.0.1:5174/>

本地 MySQL helper 使用独立端口和独立数据目录，不修改 Windows 中原有的 MySQL 服务：

```powershell
npm run mysql:local:status
npm run mysql:local:start
npm run mysql:local:stop
```

本地实例数据位于 `mysql/local-data/`，运行配置及管理员凭据均已加入 `.gitignore`。

## 迁移保护

`npm run migrate:mysql` 会先检查 SQLite 的所有用户表和列：

- 出现未映射的真实表或字段时直接停止，避免漏数据。
- 目标库已有合同或分期时默认拒绝覆盖。
- 迁移在事务内执行，并逐表比对行数及合同/分期金额总计。
- 只有已备份且明确要覆盖目标库时，才使用 `npm run migrate:mysql -- --force`。

## 常用命令

```powershell
npm run check
npm run mysql:schema
npm run backup:mysql
npm run start:backend
npm run start:frontend
```

前端同源 API 地址为 `http://127.0.0.1:5174/api`，后端直连为 `http://127.0.0.1:3002/api`。

安全回归测试：

```powershell
npm test
```
