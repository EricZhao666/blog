# 测试报告

- 时间：2026-12-16 11:00:07
- 仓库：D:\workfunny\blog
- 结论：**PASS**
- 汇总：PASS 2 / FAIL 0 / SKIP 0 / BLOCKED 0
- 分组：full（开发辅助分组不代表发布验收）
- 总耗时：57.4 s（单调时钟）
- 环境准备：0.0 s；语法检查：0.0 s
- 分类耗时：browser 57.4 s

## 并行调度

- workers：请求 1 / 实际峰值 1
- 并行配对：无
- 串行套件：2 套
- 串行原因：workers=1 2
- 实测 wall：57.4s；套件累计：57.4s；重叠：0.0s
- 实际开始顺序：learning-connections → learning-progress

## 语法检查

| 文件 | 结果 |
| --- | --- |

## 测试

| 用例 | 说明 | 结果 | 项数 | 耗时 |
| --- | --- | --- | --- | --- |
| `learning-connections` | M3C-2：文章/论文/实验室/路线双向学习导航（显式引用/去重数量/按需展开/深链键盘/动态删除/搜索切换/索引故障/移动深色XSS/SW） | PASS | — | 27.8s |
| `learning-progress` | M3C-3：个人学习进度与继续学习闭环（路线/阶段进度计算去重、确定性续学与有效续读、只读快照与完整性降级、跨标签/导入同步、异步乱序/快速路由、移动深色与知识中心联动） | PASS | 96/96 PASS, 0 FAIL | 29.6s |

## Top 10 最慢套件

| # | 用例 | 类型 | 耗时 |
| --- | --- | --- | --- |
| 1 | `learning-progress` | browser | 29.6s |
| 2 | `learning-connections` | browser | 27.8s |

