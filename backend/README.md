# 后端

后端 API 默认监听 `127.0.0.1:3002`，数据库由根目录 `.env` 配置。本副本默认使用 MySQL：

```env
DB_DRIVER=mysql
DB_HOST=127.0.0.1
DB_PORT=3388
DB_NAME=contract_manager_local
```

业务表沿用 SQLite 原字段名，因此前端 API 数据结构无需变化。