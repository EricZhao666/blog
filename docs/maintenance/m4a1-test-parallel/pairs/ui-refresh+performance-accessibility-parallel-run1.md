# 测试报告

- 时间：2026-12-16 11:03:31
- 仓库：D:\workfunny\blog
- 结论：**PASS**
- 汇总：PASS 2 / FAIL 0 / SKIP 0 / BLOCKED 0
- 分组：full（开发辅助分组不代表发布验收）
- 总耗时：52.8 s（单调时钟）
- 环境准备：0.0 s；语法检查：0.0 s
- 分类耗时：browser 84.9 s

## 并行调度

- workers：请求 2 / 实际峰值 2
- 并行配对：ui-refresh+performance-accessibility
- 串行套件：0 套
- 实测 wall：52.8s；套件累计：84.9s；重叠：32.2s
- 实际开始顺序：ui-refresh → performance-accessibility

| 配对套件 | 开始(相对) | 结束(相对) | 结果 |
| --- | --- | --- | --- |
| `ui-refresh` | 0.00s | 32.16s | PASS |
| `performance-accessibility` | 0.00s | 52.77s | PASS |

## 语法检查

| 文件 | 结果 |
| --- | --- |

## 测试

| 用例 | 说明 | 结果 | 项数 | 耗时 |
| --- | --- | --- | --- | --- |
| `ui-refresh` | B8D3：全站 UI 2.0（页面渲染/导航/双主题/五档视口/长文本/键盘/目录与灯箱/编辑器/静态笔记） | PASS | 59/59 PASS, 0 FAIL | 32.2s |
| `performance-accessibility` | B8D4：性能与无障碍（chips aria-pressed/编辑器与搜索框可访问名称/浅色高亮对比度/键盘与 skip link/触控目标/六档视口+缩放+横屏/路由循环资源清理/passive 滚动/回归冒烟） | PASS | 59/59 PASS, 0 FAIL | 52.8s |

## Top 10 最慢套件

| # | 用例 | 类型 | 耗时 |
| --- | --- | --- | --- |
| 1 | `performance-accessibility` | browser | 52.8s |
| 2 | `ui-refresh` | browser | 32.2s |

