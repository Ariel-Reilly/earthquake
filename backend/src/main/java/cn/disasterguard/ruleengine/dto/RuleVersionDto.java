package cn.disasterguard.ruleengine.dto;

/**
 * 规则版本摘要（v1.8.0），用于「版本历史 / 回滚」列表。
 *
 * <p>只暴露决策所需字段；conditions/actions 是 JSON 原文，页面上用 DSL 文本展示更可读，
 * 因此这里回传 {@code dslText} 而不是两份 JSON。
 */
public record RuleVersionDto(
    Long id,
    Long ruleId,
    String ruleCode,
    Integer version,
    String name,
    String level,
    String dslText,
    Boolean enabled,
    String changeType,
    Integer sourceVersion,
    String operator,
    String createdAt
) {}