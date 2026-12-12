package cn.disasterguard.ruleengine;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

/**
 * DSL 往返一致性（v1.8.0）。
 *
 * <p>历史条件 JSON 用的是 gt/lt 这套操作符，而 parseDsl 只认符号；
 * 若 toDsl 原样输出 gt，生成的表达式就读不回来，回滚/展示都会出现「有文本但解析失败」。
 */
class RuleCompilerDslTest {

  private final RuleCompiler compiler = new RuleCompiler(new ObjectMapper());

  private RuleCompiler.ConditionNode leaf(String field, String op, Object value) {
    return new RuleCompiler.ConditionNode(field, op, value, null);
  }

  @Test
  void 生成的DSL把gt映射成大于号且能被自身解析回来() {
    RuleCompiler.ConditionNode node = new RuleCompiler.ConditionNode("AND", java.util.List.of(
        leaf("rainfall_24h", "gt", 80),
        leaf("displacement_rate", "ge", 5)));

    String dsl = compiler.toDsl(node);

    assertTrue(dsl.contains("rainfall_24h > 80"), dsl);
    assertTrue(dsl.contains("displacement_rate >= 5"), dsl);

    RuleCompiler.ConditionNode parsed = compiler.parseDsl(dsl);
    assertNotNull(parsed, "生成的 DSL 必须能被 parseDsl 读回");
    assertEquals(node.getChildren().size(), parsed.getChildren().size());
    assertEquals("rainfall_24h", parsed.getChildren().get(0).getField());
    assertEquals(">", parsed.getChildren().get(0).getOperator());
  }

  @Test
  void 符号操作符原样输出不受影响() {
    assertEquals("rainfall_24h <= 30",
        compiler.toDsl(leaf("rainfall_24h", "<=", 30)));
  }

  @Test
  void 括号与AND_OR嵌套的DSL能按优先级解析() {
    RuleCompiler.ConditionNode node = compiler.parseDsl("(a > 1 AND b > 2) OR c > 3");

    assertNotNull(node);
    assertEquals("OR", node.getOperator(), "最外层应是 OR（AND 优先级更高）");
    assertEquals(2, node.getChildren().size());
    assertEquals("AND", node.getChildren().get(0).getOperator());
    assertEquals("c", node.getChildren().get(1).getField());
  }

  @Test
  void 兼容双与双竖线的写法() {
    RuleCompiler.ConditionNode node = compiler.parseDsl("a > 1 && b > 2");

    assertNotNull(node);
    assertEquals("AND", node.getOperator());
    assertEquals(2, node.getChildren().size());
  }

  @Test
  void 字段名里的OR不会被误当逻辑符() {
    RuleCompiler.ConditionNode node = compiler.parseDsl("order_no in ['A1']");

    assertNotNull(node);
    assertEquals("order_no", node.getField());
    assertEquals("in", node.getOperator());
  }

  @Test
  void 组合条件生成后再解析结构保持一致() {
    RuleCompiler.ConditionNode source = new RuleCompiler.ConditionNode("AND", java.util.List.of(
        new RuleCompiler.ConditionNode("OR", java.util.List.of(
            leaf("rainfall_24h", "gt", 80), leaf("slope", "ge", 30))),
        leaf("displacement_rate", "gt", 5)));

    String dsl = compiler.toDsl(source);
    RuleCompiler.ConditionNode parsed = compiler.parseDsl(dsl);

    assertNotNull(parsed, "生成的 DSL 必须能被 parseDsl 读回: " + dsl);
    assertEquals("AND", parsed.getOperator(), dsl);
    assertEquals(2, parsed.getChildren().size(), dsl);
    assertEquals("OR", parsed.getChildren().get(0).getOperator(), dsl);
    assertEquals(">", parsed.getChildren().get(0).getChildren().get(0).getOperator(), dsl);
  }
}