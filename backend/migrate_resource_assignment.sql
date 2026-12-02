-- 资源指派落库（v1.4.0）
--
-- 背景：/api/resources/assign 此前只校验参数与资源存在性，然后拼一个 Map 返回
-- 「资源分配成功」，全程没有写库。页面刷新后分配状态消失，调度记录也无从追溯。
--
-- 本脚本新增 resource_assignment 表：一条记录 = 一次「资源 → 灾害点」的调度动作。
-- 释放或改派时把旧行置 RELEASED 并写 released_at，不物理删除，保留审计链。
--
-- 同时授予「现场运维(maintenance)」resource:assign 权限：它是资源派出的执行者，
-- 原权限表里只有 admin / emergency_commander 有该码，导致其看不到「一键指派」按钮。
--
-- 执行：psql -h <host> -p <port> -U <user> -d <db> -1 -f migrate_resource_assignment.sql

BEGIN;

CREATE TABLE IF NOT EXISTS resource_assignment (
  id BIGSERIAL PRIMARY KEY,
  resource_id BIGINT NOT NULL,
  hazard_code VARCHAR(64),
  priority VARCHAR(8),
  note VARCHAR(255),
  operator VARCHAR(64),
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status VARCHAR(16) NOT NULL DEFAULT 'ASSIGNED',
  released_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_resource_assignment_resource
  ON resource_assignment(resource_id);
CREATE INDEX IF NOT EXISTS idx_resource_assignment_status
  ON resource_assignment(status);
CREATE INDEX IF NOT EXISTS idx_resource_assignment_hazard
  ON resource_assignment(hazard_code);

COMMENT ON TABLE resource_assignment IS
  '资源指派记录；status=ASSIGNED 为当前生效，RELEASED 为已释放（保留审计链）';

-- 现场运维授予资源指派权限
INSERT INTO sys_role_permission (role_id, perm_code)
SELECT r.id, 'resource:assign'
FROM sys_role r
WHERE r.role_code = 'maintenance'
ON CONFLICT (role_id, perm_code) DO NOTHING;

COMMIT;
