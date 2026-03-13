-- 记忆系统升级：为 agent_user_memories 添加向量 embedding 支持
-- 配合 text-embedding-v3 (512维) 实现语义检索
-- 执行方式：autoMigration 自动执行，或手动在 PolarDB DMS 中执行

-- 1. 添加 embedding 列（JSON 存储 512 维浮点向量）
ALTER TABLE agent_user_memories
  ADD COLUMN IF NOT EXISTS embedding JSON DEFAULT NULL
  COMMENT '512维向量 (text-embedding-v3)';

-- 2. 添加 embedding_model 列（记录生成向量的模型，便于后续升级时重新生成）
ALTER TABLE agent_user_memories
  ADD COLUMN IF NOT EXISTS embedding_model VARCHAR(30) DEFAULT NULL
  COMMENT '生成向量的模型名 (如 text-embedding-v3)';
