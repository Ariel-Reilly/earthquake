package cn.disasterguard.ruleengine;

import cn.disasterguard.ruleengine.dto.RuleDto;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * 规则编译器：DSL 解析与条件树构建
 */
@Component
public class RuleCompiler {

  private static final Logger log = LoggerFactory.getLogger(RuleCompiler.class);

  private final ObjectMapper objectMapper;

  // DSL 操作符到评估函数的映射
  private static final Map<String, String> OP_LABELS = Map.of(
      ">", "大于",
      "<", "小于",
      ">=", "大于等于",
      "<=", "小于等于",
      "==", "等于",
      "!=", "不等于",
      "contains", "包含",
      "in", "在范围内"
  );

  public RuleCompiler(ObjectMapper objectMapper) {
    this.objectMapper = objectMapper;
  }

  /**
   * 从条件对象构建条件树
   */
  public ConditionNode buildConditionTree(RuleDto.RuleConditions conditions) {
    if (conditions == null || conditions.items() == null || conditions.items().isEmpty()) {
      return null;
    }
    return buildNode(conditions);
  }

  private ConditionNode buildNode(RuleDto.RuleConditions conditions) {
    List<ConditionNode> children = new ArrayList<>();
    for (RuleDto.ConditionItem item : conditions.items()) {
      children.add(new ConditionNode(item.field(), item.op(), item.value(), item.unit()));
    }
    return new ConditionNode(conditions.operator(), children);
  }

  /**
   * 解析 DSL 文本为条件树
   *
   * <p>DSL 示例：{@code rainfall_24h > 50 AND slope > 30}、{@code (a > 1 AND b > 2) OR c > 3}。
   * AND 优先级高于 OR；同时兼容 {@code &&} / {@code ||} 写法。
   */
  public ConditionNode parseDsl(String dslText) {
    if (dslText == null || dslText.isBlank()) {
      return null;
    }

    try {
      String normalized = dslText.replace("&&", " AND ").replace("||", " OR ").trim();
      return parseExpression(normalized);
    } catch (Exception e) {
      log.error("DSL 解析失败: {}", e.getMessage());
      return null;
    }
  }

  /**
   * 递归解析：先按 OR 切（优先级最低），再按 AND 切，最后是单条件。
   * 只在括号外层切分，因此 "(a > 1 AND b > 2) OR c > 3" 的组合关系不会丢。
   */
  private ConditionNode parseExpression(String text) {
    String expr = stripOuterParens(text.trim());
    if (expr.isBlank()) {
      return null;
    }

    List<String> orParts = splitTopLevel(expr, "OR");
    if (orParts.size() > 1) {
      return combine("OR", orParts);
    }

    List<String> andParts = splitTopLevel(expr, "AND");
    if (andParts.size() > 1) {
      return combine("AND", andParts);
    }

    return parseSingleCondition(expr);
  }

  private ConditionNode combine(String operator, List<String> parts) {
    List<ConditionNode> nodes = parts.stream()
        .map(this::parseExpression)
        .filter(java.util.Objects::nonNull)
        .collect(Collectors.toList());
    if (nodes.isEmpty()) {
      return null;
    }
    return nodes.size() == 1 ? nodes.get(0) : new ConditionNode(operator, nodes);
  }

  /** 剥掉包裹整个表达式的最外层括号；"(a AND b)" → "a AND b"。 */
  private String stripOuterParens(String text) {
    String s = text.trim();
    while (s.length() > 1 && s.startsWith("(") && s.endsWith(")")) {
      int depth = 0;
      boolean wrapsAll = true;
      boolean inQuote = false;
      for (int i = 0; i < s.length(); i++) {
        char c = s.charAt(i);
        if (c == '\'' || c == '"') {
          inQuote = !inQuote;
          continue;
        }
        if (inQuote) {
          continue;
        }
        if (c == '(') {
          depth++;
        } else if (c == ')') {
          depth--;
          if (depth == 0 && i < s.length() - 1) {
            wrapsAll = false;
            break;
          }
        }
      }
      if (!wrapsAll) {
        break;
      }
      s = s.substring(1, s.length() - 1).trim();
    }
    return s;
  }

  /**
   * 按指定逻辑符在括号外层切分，并要求前后是词边界，
   * 避免把字段名里的字母（如 "ORDER"）当成 OR。
   */
  private List<String> splitTopLevel(String text, String op) {
    List<String> result = new ArrayList<>();
    int depth = 0;
    boolean inQuote = false;
    int start = 0;
    int i = 0;
    while (i < text.length()) {
      char c = text.charAt(i);
      if (c == '\'' || c == '"') {
        inQuote = !inQuote;
        i++;
        continue;
      }
      if (!inQuote) {
        if (c == '(') {
          depth++;
        } else if (c == ')') {
          depth--;
        } else if (depth == 0 && text.regionMatches(i, op, 0, op.length())
            && isWordBoundary(text, i, op.length())) {
          result.add(text.substring(start, i).trim());
          i += op.length();
          start = i;
          continue;
        }
      }
      i++;
    }
    result.add(text.substring(start).trim());
    return result;
  }

  private boolean isWordBoundary(String text, int start, int length) {
    boolean leftOk = start == 0 || !isWordChar(text.charAt(start - 1));
    int end = start + length;
    boolean rightOk = end >= text.length() || !isWordChar(text.charAt(end));
    return leftOk && rightOk;
  }

  private boolean isWordChar(char c) {
    return Character.isLetterOrDigit(c) || c == '_';
  }

  private ConditionNode parseSingleCondition(String cond) {
    // 解析 field > value 或 field >= value 等格式
    Pattern pattern = Pattern.compile("([\\w_]+)\\s*(>=|<=|>|<|==|!=|contains|in)\\s*([\\d.]+|\\[[^\\]]+\\]|'[^']*'|\"[^\"]*\")");
    Matcher matcher = pattern.matcher(cond);

    if (matcher.find()) {
      String field = matcher.group(1);
      String op = matcher.group(2);
      String valueStr = matcher.group(3);

      Object value = parseValue(valueStr);

      return new ConditionNode(field, op, value, null);
    }

    log.warn("无法解析条件: {}", cond);
    return new ConditionNode("ERROR", cond, null, null);
  }

  private Object parseValue(String valueStr) {
    valueStr = valueStr.trim();

    // 数组格式: [1, 2, 3]
    if (valueStr.startsWith("[")) {
      List<String> items = new ArrayList<>();
      String content = valueStr.substring(1, valueStr.length() - 1);
      for (String item : content.split(",")) {
        items.add(item.trim());
      }
      return items;
    }

    // 字符串格式
    if (valueStr.startsWith("'") || valueStr.startsWith("\"")) {
      return valueStr.substring(1, valueStr.length() - 1);
    }

    // 数字格式
    try {
      if (valueStr.contains(".")) {
        return Double.parseDouble(valueStr);
      } else {
        return Integer.parseInt(valueStr);
      }
    } catch (NumberFormatException e) {
      return valueStr;
    }
  }

  /**
   * 从条件树生成 DSL 文本
   */
  public String toDsl(ConditionNode node) {
    if (node == null) return "";

    if (node.isLeaf()) {
      return formatLeafCondition(node);
    }

    List<String> childDsls = node.getChildren().stream()
        .map(this::toDsl)
        .collect(Collectors.toList());

    return "(" + String.join(" " + node.getOperator() + " ", childDsls) + ")";
  }

  private String formatLeafCondition(ConditionNode node) {
    if (node.getValue() == null) {
      return node.getField();
    }

    Object value = node.getValue();
    String valueStr;

    if (value instanceof String) {
      valueStr = "'" + value + "'";
    } else if (value instanceof List) {
      valueStr = "[" + String.join(", ", ((List<?>) value).stream().map(String::valueOf).toList()) + "]";
    } else {
      valueStr = String.valueOf(value);
    }

    return node.getField() + " " + dslOperator(node.getOperator()) + " " + valueStr;
  }

  /**
   * 条件 JSON 里的操作符常用 gt/lt/ge/le（历史种子数据、前端老表单都是这套），
   * 但 {@link #parseDsl} 只认符号形式。生成 DSL 时统一成符号，保证文本能被自己解析回来。
   */
  private String dslOperator(String op) {
    if (op == null) {
      return "";
    }
    return switch (op) {
      case "gt" -> ">";
      case "lt" -> "<";
      case "ge" -> ">=";
      case "le" -> "<=";
      case "eq" -> "==";
      case "ne" -> "!=";
      default -> op;
    };
  }

  /**
   * 获取操作符标签
   */
  public String getOpLabel(String op) {
    return OP_LABELS.getOrDefault(op, op);
  }

  /**
   * 获取所有可用操作符
   */
  public List<Map<String, String>> getAvailableOperators() {
    return List.of(
        Map.of("value", ">", "label", "大于"),
        Map.of("value", "<", "label", "小于"),
        Map.of("value", ">=", "label", "大于等于"),
        Map.of("value", "<=", "label", "小于等于"),
        Map.of("value", "==", "label", "等于"),
        Map.of("value", "!=", "label", "不等于"),
        Map.of("value", "contains", "label", "包含"),
        Map.of("value", "in", "label", "在范围内")
    );
  }

  /**
   * 条件节点
   */
  public static class ConditionNode {
    private final String operator;
    private final Object value;
    private final String unit;
    private final List<ConditionNode> children;
    private final String field;

    // 内部节点（组合条件）
    public ConditionNode(String operator, List<ConditionNode> children) {
      this.operator = operator;
      this.children = children;
      this.value = null;
      this.unit = null;
      this.field = null;
    }

    // 叶子节点（单条件）
    public ConditionNode(String field, String operator, Object value, String unit) {
      this.field = field;
      this.operator = operator;
      this.value = value;
      this.unit = unit;
      this.children = null;
    }

    public boolean isLeaf() {
      return children == null;
    }

    public String getOperator() { return operator; }
    public Object getValue() { return value; }
    public String getUnit() { return unit; }
    public List<ConditionNode> getChildren() { return children; }
    public String getField() { return field; }
  }
}
