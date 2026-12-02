-- =====================================================================
-- sys_dict 存量重复清理（R11 D1 遗留，2026-12-02）
--
-- 问题：旧版 data.sql 每次启动都 INSERT sys_dict，且无唯一约束/幂等条件，
--       一个反复启动过的库里每个字典键会累积几十~上百份副本
--       （本机实测：8601 行 / 61 个唯一键，每键 141 份）。
--       新版 data.sql 已改为幂等插入，但**不会主动清理存量**。
--
-- 本脚本：先备份将被删除的行到快照表，再只删重复、每组保留 min(id)。
-- 安全性：同键的 label/description 全部一致（已实测），保留最早行不丢语义；
--         快照表 IF NOT EXISTS，重复执行不会用清理后的表覆盖首次快照。
-- 幂等：重复执行第二次 DELETE 0 行。
-- 事务：整脚本 BEGIN/COMMIT，可整体回滚。
--
-- 用法：psql -h <host> -U <user> -d <db> -f migrate_sys_dict_dedup.sql
--       （不要叠加 psql -1：脚本自带 BEGIN，叠加会产生无害的嵌套事务警告）
--
-- 执行前建议先做完整备份：
--   pg_dump -Fc -U <user> <db> > backup_before_dedup.dump
-- =====================================================================

BEGIN;

-- 1) 快照将被删除的行（重复组中除 min(id) 外的全部行）
CREATE TABLE IF NOT EXISTS migrate_backup_sys_dict_dup_20261202 AS
SELECT * FROM sys_dict
 WHERE id NOT IN (SELECT min(id) FROM sys_dict GROUP BY type, value);

-- 2) 删除重复，保留每组最早一行
DELETE FROM sys_dict
 WHERE id NOT IN (SELECT min(id) FROM sys_dict GROUP BY type, value);

-- 3) 自检：以下查询应返回 0 行
-- SELECT type, value, count(*) FROM sys_dict GROUP BY 1,2 HAVING count(*) > 1;

COMMIT;
