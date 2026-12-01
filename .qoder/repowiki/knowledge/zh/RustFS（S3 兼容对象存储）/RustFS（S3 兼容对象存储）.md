---
kind: external_dependency
name: RustFS（S3 兼容对象存储）
slug: rustfs
category: external_dependency
category_hints:
    - vendor_identity
    - auth_protocol
scope:
    - '**'
---

### ...
- 认证走 S3 AccessKey/SecretKey（环境变量 `S3_ACCESS_KEY` / `S3_SECRET_KEY`），bucket 为私有模式；控制台端口 9001 默认关闭，需 `RUSTFS_CONSOLE_ENABLE=true` 才监听。