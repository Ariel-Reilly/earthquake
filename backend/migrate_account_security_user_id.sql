-- 账号安全数据按人隔离（v1.4.0）
--
-- 背景：login_session / login_history_entry / account_audit_entry 原表只有
-- id + payload(jsonb) + created_at，没有用户维度。任何拿到 profile:view 的
-- 角色（值班员、专家、指挥员…）都能读到全部人的 IP、设备、登录时间与审计。
--
-- 本脚本只做结构变更，不动数据：
--   1) 新增 user_id（指向 sys_user.id）
--   2) 建索引（按人查询是绝对主路径）
--
-- 存量演示数据的 user_id 保持 NULL。应用查询时一律排除 NULL，
-- 因此老数据不会被任何账号看到，但仍留在库里可审计追溯。
--
-- 执行：psql -h <host> -p <port> -U <user> -d <db> -1 -f migrate_account_security_user_id.sql

BEGIN;

ALTER TABLE login_session        ADD COLUMN IF NOT EXISTS user_id BIGINT;
ALTER TABLE login_history_entry  ADD COLUMN IF NOT EXISTS user_id BIGINT;
ALTER TABLE account_audit_entry  ADD COLUMN IF NOT EXISTS user_id BIGINT;

CREATE INDEX IF NOT EXISTS idx_login_session_user_id
  ON login_session(user_id);
CREATE INDEX IF NOT EXISTS idx_login_history_user_id
  ON login_history_entry(user_id);
CREATE INDEX IF NOT EXISTS idx_account_audit_user_id
  ON account_audit_entry(user_id);

COMMENT ON COLUMN login_session.user_id IS
  '归属用户 sys_user.id；NULL = 升级前的演示数据，不向任何账号展示';
COMMENT ON COLUMN login_history_entry.user_id IS
  '归属用户 sys_user.id；NULL = 升级前的演示数据，不向任何账号展示';
COMMENT ON COLUMN account_audit_entry.user_id IS
  '归属用户 sys_user.id；NULL = 升级前的演示数据，不向任何账号展示';

-- 应用启动时会为每个真实用户补齐归属种子（仅当带归属的数据为空时执行一次）。
-- 若确认完全不需要保留旧演示数据，可手动执行以下语句释放空间：
--   DELETE FROM login_session       WHERE user_id IS NULL;
--   DELETE FROM login_history_entry WHERE user_id IS NULL;
--   DELETE FROM account_audit_entry WHERE user_id IS NULL;

COMMIT;
