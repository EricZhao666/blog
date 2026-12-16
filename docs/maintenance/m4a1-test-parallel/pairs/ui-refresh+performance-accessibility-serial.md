# 测试报告

- 时间：2026-12-16 11:02:05
- 仓库：D:\workfunny\blog
- 结论：**PASS**
- 汇总：PASS 2 / FAIL 0 / SKIP 0 / BLOCKED 0
- 分组：full（开发辅助分组不代表发布验收）
- 总耗时：85.1 s（单调时钟）
- 环境准备：0.0 s；语法检查：0.0 s
- 分类耗时：browser 85.1 s

## 并行调度

- workers：请求 1 / 实际峰值 1
- 并行配对：无
- 串行套件：2 套
- 串行原因：workers=1 2
- 实测 wall：85.1s；套件累计：85.1s；重叠：0.0s
- 实际开始顺序：ui-refresh → performance-accessibility

## 语法检查

| 文件 | 结果 |
| --- | --- |

## 测试

| 用例 | 说明 | 结果 | 项数 | 耗时 |
| --- | --- | --- | --- | --- |
| `ui-refresh` | B8D3：全站 UI 2.0（页面渲染/导航/双主题/五档视口/长文本/键盘/目录与灯箱/编辑器/静态笔记） | PASS | 59/59 PASS, 0 FAIL | 32.4s |
| `performance-accessibility` | B8D4：性能与无障碍（chips aria-pressed/编辑器与搜索框可访问名称/浅色高亮对比度/键盘与 skip link/触控目标/六档视口+缩放+横屏/路由循环资源清理/passive 滚动/回归冒烟） | PASS | 59/59 PASS, 0 FAIL | 52.7s |

## Top 10 最慢套件

| # | 用例 | 类型 | 耗时 |
| --- | --- | --- | --- |
| 1 | `performance-accessibility` | browser | 52.7s |
| 2 | `ui-refresh` | browser | 32.4s |

