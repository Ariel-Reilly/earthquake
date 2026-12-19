INSERT INTO warning_rule (rule_code, rule_name, metric_code, expression, warning_level, enabled, remark, disaster_type)
VALUES
 ('R007','崩塌橙色预警（裂缝张开）','crack_width','crack_width > 1.5','橙色预警',true,'沙盘演示：裂缝宽度 1.5mm 对应坡体明显开裂','collapse'),
 ('R008','崩塌红色预警（裂缝贯通）','crack_width','crack_width > 3.0','红色预警',true,'沙盘演示：裂缝 3.0mm 对应滑面贯通、随时失稳','collapse')
ON CONFLICT (rule_code) DO UPDATE SET expression=EXCLUDED.expression, warning_level=EXCLUDED.warning_level, enabled=true;