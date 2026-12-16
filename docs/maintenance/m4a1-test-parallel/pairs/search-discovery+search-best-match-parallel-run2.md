# 测试报告

- 时间：2026-12-16 10:59:12
- 仓库：D:\workfunny\blog
- 结论：**PASS**
- 汇总：PASS 2 / FAIL 0 / SKIP 0 / BLOCKED 0
- 分组：full（开发辅助分组不代表发布验收）
- 总耗时：54.9 s（单调时钟）
- 环境准备：0.0 s；语法检查：0.0 s
- 分类耗时：browser 77.7 s

## 并行调度

- workers：请求 2 / 实际峰值 2
- 并行配对：search-discovery+search-best-match
- 串行套件：0 套
- 实测 wall：54.9s；套件累计：77.7s；重叠：22.8s
- 实际开始顺序：search-discovery → search-best-match

| 配对套件 | 开始(相对) | 结束(相对) | 结果 |
| --- | --- | --- | --- |
| `search-discovery` | 0.00s | 22.80s | PASS |
| `search-best-match` | 0.00s | 54.88s | PASS |

## 语法检查

| 文件 | 结果 |
| --- | --- |

## 测试

| 用例 | 说明 | 结果 | 项数 | 耗时 |
| --- | --- | --- | --- | --- |
| `search-discovery` | M3B：真实 Chromium 下术语别名召回/精确标题不退化/系列路线实验室入口真实跳转/索引失败降级/XSS/键盘/移动端/耗时 | PASS | 73/73 PASS, 0 FAIL | 22.8s |
| `search-best-match` | M3C-1：真实 Chromium 下最佳匹配（七类候选/置信度/去重/数量守恒/展开折叠/筛选排序/键盘竞态/移动深色XSS/降级/离线SW） | PASS | 47/47 PASS, 0 FAIL | 54.9s |

## Top 10 最慢套件

| # | 用例 | 类型 | 耗时 |
| --- | --- | --- | --- |
| 1 | `search-best-match` | browser | 54.9s |
| 2 | `search-discovery` | browser | 22.8s |

