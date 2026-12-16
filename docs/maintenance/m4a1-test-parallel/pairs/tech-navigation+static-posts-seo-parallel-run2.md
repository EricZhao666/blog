# 测试报告

- 时间：2026-12-16 11:08:25
- 仓库：D:\workfunny\blog
- 结论：**PASS**
- 汇总：PASS 2 / FAIL 0 / SKIP 0 / BLOCKED 0
- 分组：full（开发辅助分组不代表发布验收）
- 总耗时：96.4 s（单调时钟）
- 环境准备：0.0 s；语法检查：0.0 s
- 分类耗时：browser 104.0 s

## 并行调度

- workers：请求 2 / 实际峰值 2
- 并行配对：tech-navigation+static-posts-seo
- 串行套件：0 套
- 实测 wall：96.3s；套件累计：104.0s；重叠：7.7s
- 实际开始顺序：tech-navigation → static-posts-seo

| 配对套件 | 开始(相对) | 结束(相对) | 结果 |
| --- | --- | --- | --- |
| `tech-navigation` | 0.00s | 7.73s | PASS |
| `static-posts-seo` | 0.00s | 96.31s | PASS |

## 语法检查

| 文件 | 结果 |
| --- | --- |

## 测试

| 用例 | 说明 | 结果 | 项数 | 耗时 |
| --- | --- | --- | --- | --- |
| `tech-navigation` | M3A：技术导航（R1–R6 六系列 / 三条学习路线 / 动态增删文章 / 排序与论文案例入口 / 进度只读 / 旧 hash 与静态页兼容 / 桌面移动无溢出 / SW 降级） | PASS | 75/75 PASS, 0 FAIL | 7.7s |
| `static-posts-seo` | M2B：全站静态文章 SEO（54 页 HTTP/正文/canonical/JSON-LD/资源/双视口布局/hash 深链/维护反例/幂等/SW 离线） | PASS | 60/60 PASS, 0 FAIL | 96.3s |

## Top 10 最慢套件

| # | 用例 | 类型 | 耗时 |
| --- | --- | --- | --- |
| 1 | `static-posts-seo` | browser | 96.3s |
| 2 | `tech-navigation` | browser | 7.7s |

