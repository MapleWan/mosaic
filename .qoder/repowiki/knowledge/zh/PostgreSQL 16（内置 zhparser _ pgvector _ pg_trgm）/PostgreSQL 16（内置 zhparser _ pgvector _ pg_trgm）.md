---
kind: external_dependency
name: PostgreSQL 16（内置 zhparser / pgvector / pg_trgm）
slug: postgresql
category: external_dependency
category_hints:
    - vendor_identity
    - client_constraint
scope:
    - '**'
---

### ...
- 连接串由 compose 注入 `DATABASE_URL`，API 启动时自动执行 `prisma migrate deploy`。