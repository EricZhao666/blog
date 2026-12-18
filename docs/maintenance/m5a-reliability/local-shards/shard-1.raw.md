# 测试报告

- 时间：2026-12-18 15:52:34
- 仓库：D:\workfunny\blog
- 结论：**PASS**
- 汇总：PASS 27 / FAIL 0 / SKIP 0 / BLOCKED 0
- 分组：full（开发辅助分组不代表发布验收）
- 总耗时：555.9 s（单调时钟）
- 环境准备：0.2 s；语法检查：7.3 s
- 分类耗时：browser 328.2 s / jsdom 100.6 s / python 119.6 s

## 并行调度

- workers：请求 1 / 实际峰值 1
- 并行配对：无
- 串行套件：27 套
- 串行原因：workers=1 27
- 实测 wall：548.4s；套件累计：548.4s；重叠：0.0s
- 实际开始顺序：audit → test6 → test8 → test16 → test18 → split-check → test23 → test24 → test26 → test33 → test43 → inline-handlers → runner-infrastructure → sw-consistency → runtime-reliability → learning-progress → learning-analytics → personalized-home → robot-math → pid-control → oee-analysis → kalman-filter → hand-eye-calibration-math → content-links → knowledge-graph → graph-experience → robot-learning-content

## 语法检查

| 文件 | 结果 |
| --- | --- |
| `js\agv-scheduling-demo.js` | OK |
| `js\agv-scheduling.js` | OK |
| `js\app.js` | OK |
| `js\codefiles.js` | OK |
| `js\content-links.js` | OK |
| `js\course-notes.js` | OK |
| `js\courses.js` | OK |
| `js\data.js` | OK |
| `js\editor.js` | OK |
| `js\graph-demo.js` | OK |
| `js\hand-eye-calibration-demo.js` | OK |
| `js\hand-eye-calibration.js` | OK |
| `js\kalman-calculation.js` | OK |
| `js\kalman-demo.js` | OK |
| `js\knowledge-graph.js` | OK |
| `js\knowledge.js` | OK |
| `js\learning-progress.js` | OK |
| `js\learning-stats.js` | OK |
| `js\motion-profile-demo.js` | OK |
| `js\motion-profile.js` | OK |
| `js\note-slugs.js` | OK |
| `js\oee-calculation.js` | OK |
| `js\oee-demo.js` | OK |
| `js\papers.js` | OK |
| `js\path-planning-demo.js` | OK |
| `js\path-planning.js` | OK |
| `js\pid-demo.js` | OK |
| `js\pid-simulation.js` | OK |
| `js\post-slugs.js` | OK |
| `js\projects.js` | OK |
| `js\related.js` | OK |
| `js\robot-demo.js` | OK |
| `js\robot-kinematics.js` | OK |
| `js\search-discovery.js` | OK |
| `js\spc-calculation.js` | OK |
| `js\spc-demo.js` | OK |
| `js\tech-navigation.js` | OK |
| `js\user-posts.js` | OK |
| `gen_notes_pages.js` | OK |
| `gen_post_pages.js` | OK |
| `sw.js` | OK |
| `tests\audit.js` | OK |
| `tests\test10.js` | OK |
| `tests\test11.js` | OK |
| `tests\test14.js` | OK |
| `tests\test16.js` | OK |
| `tests\test18.js` | OK |
| `tests\test20_publish_search.js` | OK |
| `tests\test24_publish_queue.js` | OK |
| `tests\test32_editor_export.js` | OK |
| `tests\test35_editor_update.js` | OK |
| `tests\test36_editor_toolbar.js` | OK |
| `tests\test37_editor_images.js` | OK |
| `tests\test38_draft_history.js` | OK |
| `tests\test39_search_ranking.js` | OK |
| `tests\test40_search_sources.js` | OK |
| `tests\test41_search_filters.js` | OK |
| `tests\test42_search_history.js` | OK |
| `tests\test43_reading_tools.js` | OK |
| `tests\test44_image_lightbox.js` | OK |
| `tests\test46_inline_handlers.js` | OK |
| `tests\test51_knowledge_store.js` | OK |
| `tests\test52_related_content.js` | OK |
| `tests\test53_knowledge_management.js` | OK |
| `tests\test54_learning_stats.js` | OK |
| `tests\test55_personalized_home.js` | OK |
| `tests\test56_robot_kinematics.js` | OK |
| `tests\test57_pid_control.js` | OK |
| `tests\test58_oee_math.js` | OK |
| `tests\test59_content_links.js` | OK |
| `tests\test6.js` | OK |
| `tests\test60_knowledge_graph.js` | OK |
| `tests\test61_spc_math.js` | OK |
| `tests\test62_kalman_math.js` | OK |
| `tests\test63_path_planning_math.js` | OK |
| `tests\test64_motion_profile_math.js` | OK |
| `tests\test65_agv_scheduling_math.js` | OK |
| `tests\test66_hand_eye_calibration_math.js` | OK |
| `tests\test7.js` | OK |
| `tests\test8.js` | OK |
| `tests\test9.js` | OK |
| `scripts\add_descriptions.js` | OK |
| `scripts\eval_graph.js` | OK |
| `scripts\eval_related.js` | OK |
| `scripts\sitemap.js` | OK |
| `gen_feed.py` | OK |
| `scan_codefiles.py` | OK |
| `tests\test12.py` | OK |
| `tests\test13.py` | OK |
| `tests\test15.py` | OK |
| `tests\test17.py` | OK |
| `tests\test19_data_lifecycle.py` | OK |
| `tests\test21_papers_id_registry.py` | OK |
| `tests\test22_registry_consistency.py` | OK |
| `tests\test23_content_build.py` | OK |
| `tests\test25_release_pipeline.py` | OK |
| `tests\test26_queue_processor.py` | OK |
| `tests\test27_content_workflow.py` | OK |
| `tests\test28_candidate_state.py` | OK |
| `tests\test29_workflow_activation.py` | OK |
| `tests\test30_workflow_gating.py` | OK |
| `tests\test31_gate_contract.py` | OK |
| `tests\test33_import_post.py` | OK |
| `tests\test34_post_update.py` | OK |
| `tests\test45_image_assets.py` | OK |
| `tests\test47_runner_infrastructure.py` | OK |
| `tests\test48_port_isolation.py` | OK |
| `tests\test49_content_build_lock.py` | OK |
| `tests\test50_parallel_scheduler.py` | OK |
| `tests\test67_ci_shard_gate.py` | OK |
| `tests\test68_maintenance_governance.py` | OK |
| `scripts\build_content.py` | OK |
| `scripts\candidate_pr.py` | OK |
| `scripts\check_images.py` | OK |
| `scripts\check_readme_stats.py` | OK |
| `scripts\check_static_posts.py` | OK |
| `scripts\ci_shard_gate.py` | OK |
| `scripts\ci_shard_plan.py` | OK |
| `scripts\content_audit.py` | OK |
| `scripts\content_growth_drill.py` | OK |
| `scripts\content_links.py` | OK |
| `scripts\content_state.py` | OK |
| `scripts\gate_scope.py` | OK |
| `scripts\import_post.py` | OK |
| `scripts\maintenance_drill.py` | OK |
| `scripts\papers_id_registry.py` | OK |
| `scripts\perf_baseline.py` | OK |
| `scripts\process_content_queue.py` | OK |
| `scripts\public_papers.py` | OK |
| `scripts\release_candidate.py` | OK |
| `scripts\resource_budget.py` | OK |
| `scripts\run_tests.py` | OK |
| `scripts\scan_courses.py` | OK |
| `scripts\scan_papers.py` | OK |
| `scripts\split_posts.py` | OK |

## 测试

| 用例 | 说明 | 结果 | 项数 | 耗时 |
| --- | --- | --- | --- | --- |
| `audit` | 全站巡检：路由渲染、死链、静态页一致性、404 资源 | PASS | — | 28.3s |
| `test6` | 课程区：笔记视图、分类切换、搜索 | PASS | — | 6.8s |
| `test8` | B8A：编辑器不再收藏 Token（旧 Token 可一键清除） | PASS | — | 3.9s |
| `test16` | B5：Markdown 净化与动态事件编码 | PASS | 20/20 PASS, 0 FAIL | 2.1s |
| `test18` | B6B2：文章数据拆分完整性（元数据/正文/搜索语料/哈希） | PASS | 18/18 PASS, 0 FAIL | 0.2s |
| `split-check` | B6B2：文章数据产物校验（--check） | PASS | — | 0.3s |
| `test23` | B7C2：统一内容构建生命周期（增删改/重复 ID/并发/原子性/兼容） | PASS | 48/48 PASS, 0 FAIL | 10.8s |
| `test24` | B8A：发布队列入口下线（编辑器零网络/零队列/零 Token） | PASS | 22/22 PASS, 0 FAIL | 2.6s |
| `test26` | B7C3B：内容队列消费（schema/幂等/增删改/陈旧/失败恢复） | PASS | 32/32 PASS, 0 FAIL | 43.5s |
| `test33` | B8A：本地导入器（冲突/恶意路径/中断回滚/一致性/RSS/搜索索引） | PASS | 95/95 PASS, 0 FAIL | 58.5s |
| `test43` | B8D1：目录 / 正文阅读进度 / 代码复制降级 / 表格局部滚动 | PASS | 40/40 PASS, 0 FAIL | 11.9s |
| `inline-handlers` | B8E2：inline 事件编码（单引号/双引号/百分号/空格标签 chip 导航与还原、卡片导航不变、handler 可编译） | PASS | 17/17 PASS, 0 FAIL | 10.1s |
| `runner-infrastructure` | B8E3A：测试运行器（选择/BLOCKED 汇总/超时进程树/中断清理/耗时报告） | PASS | 18/18 PASS, 0 FAIL | 6.5s |
| `sw-consistency` | B6B1.1：版本一致性 / 慢网 / 离线 / HTTP 错误 / SW 重启 | PASS | 37/37 PASS, 0 FAIL | 97.7s |
| `runtime-reliability` | M5A：真实 Chromium 下 SW 双版本/延迟加载隔离、草稿保留、更新失败离线恢复、安全路由解码、外链协议、离线首页路径与回归 | PASS | 64/64 PASS, 0 FAIL | 69.4s |
| `learning-progress` | M3C-3：个人学习进度与继续学习闭环（路线/阶段进度计算去重、确定性续学与有效续读、只读快照与完整性降级、跨标签/导入同步、异步乱序/快速路由、移动深色与知识中心联动） | PASS | 96/96 PASS, 0 FAIL | 38.5s |
| `learning-analytics` | B9E：统计页（空库/指标一致/分布与方向/指标跳转/自动刷新/多标签/导入/三档视口/降级/未来版本/离线） | PASS | — | 28.5s |
| `personalized-home` | B9F：首页个人模块（无数据/组合顺序/偏好读写与损坏/隐藏恢复/失效内容/失败降级/搜索交替） | PASS | — | 18.5s |
| `robot-math` | B9C1A：2R 运动学数学（FK/IK 回代/双分支/内外边界/奇异/非法输入/精度/连续性） | PASS | 50/50 PASS, 0 FAIL | 0.1s |
| `pid-control` | B9C1B：PID 实验室验收（数值一致/参数与模式/饱和可视化/抗饱和对比/390px/深色/键盘无障碍/离线/三引擎） | PASS | — | 23.1s |
| `oee-analysis` | B9C1C：OEE 实验室验收（数值一致/示例切换/多穴/A-B 对比/异常提示/390px/深色/键盘无障碍/离线/三引擎） | PASS | — | 20.2s |
| `kalman-filter` | B9C2B：卡尔曼实验室验收（数值一致/预测更新分离/播放暂停重置/参数与场景/传感器开关/390-768-1440/深色/键盘/离线/降级/快速路由/三引擎） | PASS | — | 22.9s |
| `hand-eye-calibration-math` | B9C2F：手眼标定数学（独立手算刚体变换/Eye-in-Hand/Eye-to-Hand 输出方向/退化与病态/数值边界/噪声性质/独立验证/200次随机） | PASS | 64/64 PASS, 0 FAIL | 0.3s |
| `content-links` | B9B2：引用契约与构建索引（JS/Python 共享 fixture/marked 扩展安全/确定性两次构建/--check/--dry-run/--sync/诊断/自环循环去重） | PASS | — | 15.3s |
| `knowledge-graph` | B9B2：图谱纯计算（节点去重/有向显式边/三类关系区分/孤立/筛选搜索/一跳/示例标记/确定性/合成500与1000节点扩展） | PASS | — | 0.5s |
| `graph-experience` | B9B2：图谱与反向链接浏览器验收（WikiLink 渲染/未解析/反向链接/筛选搜索/缩放平移/键盘列表/390px/深色/离线/降级/快速路由/三引擎） | PASS | — | 21.9s |
| `robot-learning-content` | Content-R3：系列正文、论文引用与新增论文覆盖、桌面/移动渲染、深链、推荐和搜索 | PASS | 65/65 PASS, 0 FAIL | 6.0s |

## Top 10 最慢套件

| # | 用例 | 类型 | 耗时 |
| --- | --- | --- | --- |
| 1 | `sw-consistency` | browser | 97.7s |
| 2 | `runtime-reliability` | browser | 69.4s |
| 3 | `test33` | python | 58.5s |
| 4 | `test26` | python | 43.5s |
| 5 | `learning-progress` | browser | 38.5s |
| 6 | `learning-analytics` | browser | 28.5s |
| 7 | `audit` | jsdom | 28.3s |
| 8 | `pid-control` | browser | 23.1s |
| 9 | `kalman-filter` | browser | 22.9s |
| 10 | `graph-experience` | browser | 21.9s |

