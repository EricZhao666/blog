# 测试报告

- 时间：2026-12-17 13:42:49
- 仓库：D:\workfunny\blog
- 结论：**PASS**
- 汇总：PASS 28 / FAIL 0 / SKIP 0 / BLOCKED 0
- 分组：full（开发辅助分组不代表发布验收）
- 总耗时：370.6 s（单调时钟）
- 环境准备：0.2 s；语法检查：6.6 s
- 分类耗时：browser 229.6 s / jsdom 32.6 s / python 101.6 s

## 并行调度

- workers：请求 1 / 实际峰值 1
- 并行配对：无
- 串行套件：28 套
- 串行原因：workers=1 28
- 实测 wall：363.9s；套件累计：363.8s；重叠：0.0s
- 实际开始顺序：test6 → test11 → test12 → test15 → test21 → test26 → test27 → test32 → test34 → test37 → build-lock → feed-check → static-posts-check → browser → editor-ux → search-ux → search-best-match → image-lightbox → learning-analytics → personalized-home → robot-math → oee-analysis → spc-math → motion-profile → hand-eye-calibration-math → graph-experience → runtime-scalability → maintenance-governance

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
| `test6` | 课程区：笔记视图、分类切换、搜索 | PASS | — | 6.5s |
| `test11` | Batch 2：草稿自动保存竞态 | PASS | — | 9.0s |
| `test12` | Batch 2：代码库描述保护 | PASS | 25/25 PASS, 0 FAIL | 0.8s |
| `test15` | Batch 3.5：生成器合成 Fixture 可复现性 | PASS | 32/32 PASS, 0 FAIL | 4.4s |
| `test21` | B7B2：学习资料持久 ID Registry 生命周期（重排/删除/改名/迁移/损坏/冲突） | PASS | 42/42 PASS, 0 FAIL | 2.9s |
| `test26` | B7C3B：内容队列消费（schema/幂等/增删改/陈旧/失败恢复） | PASS | 32/32 PASS, 0 FAIL | 25.9s |
| `test27` | B7C3B：候选 PR 与工作流契约（权限/复用/过期/完整性） | PASS | 23/23 PASS, 0 FAIL | 5.1s |
| `test32` | B8A：编辑器导出契约（UTF-8/代码块/特殊字符/空正文/重复 ID） | PASS | 42/42 PASS, 0 FAIL | 4.5s |
| `test34` | B8B1：已有文章更新（版本校验/锁定/回滚/id 不变/其他文章不变） | PASS | 82/82 PASS, 0 FAIL | 37.0s |
| `test37` | B8B2：图片插入与预览（协议白名单/本地文件/仅预览提示/净化） | PASS | 66/66 PASS, 0 FAIL | 5.7s |
| `build-lock` | B8E3BR：构建锁覆盖完整 sync 临界区 / replace 失败临时文件清理 / 只读契约 / 锁超时 | PASS | 25/25 PASS, 0 FAIL | 2.4s |
| `feed-check` | B6C：RSS 产物与数据一致（--check） | PASS | — | 0.1s |
| `static-posts-check` | M2B：静态文章页一致性（正文/元数据/HTML 三重哈希 + 过期入口 + SPA 映射 + sitemap） | PASS | — | 0.1s |
| `browser` | B4：真实 Chromium 下的 SW 安装 / 离线 / 更新 / 容量 | PASS | 37/37 PASS, 0 FAIL | 37.5s |
| `editor-ux` | B8B2：真实 Chromium 下的工具栏/快捷键/原生撤销/移动端切换/无溢出/SW 升级 | PASS | 66/66 PASS, 0 FAIL | 12.2s |
| `search-ux` | B8C1：真实 Chromium 下四类命中 / XSS / 稳定深链 / 竞态 / 移动端 / 性能 | PASS | 30/30 PASS, 0 FAIL | 16.4s |
| `search-best-match` | M3C-1：真实 Chromium 下最佳匹配（七类候选/置信度/去重/数量守恒/展开折叠/筛选排序/键盘竞态/移动深色XSS/降级/离线SW） | PASS | 47/47 PASS, 0 FAIL | 52.3s |
| `image-lightbox` | B8D2A：真实 Chromium 下图片放大 / 焦点 / 滚动锁定 / 移动端 / SW | PASS | 34/34 PASS, 0 FAIL | 14.5s |
| `learning-analytics` | B9E：统计页（空库/指标一致/分布与方向/指标跳转/自动刷新/多标签/导入/三档视口/降级/未来版本/离线） | PASS | — | 21.4s |
| `personalized-home` | B9F：首页个人模块（无数据/组合顺序/偏好读写与损坏/隐藏恢复/失效内容/失败降级/搜索交替） | PASS | — | 6.4s |
| `robot-math` | B9C1A：2R 运动学数学（FK/IK 回代/双分支/内外边界/奇异/非法输入/精度/连续性） | PASS | 50/50 PASS, 0 FAIL | 0.1s |
| `oee-analysis` | B9C1C：OEE 实验室验收（数值一致/示例切换/多穴/A-B 对比/异常提示/390px/深色/键盘无障碍/离线/三引擎） | PASS | — | 16.3s |
| `spc-math` | B9C2A：SPC 数学与统计口径（解析定位/描述统计/移动极差/I-MR 界限/四条规则边界/冻结基线/能力指数/负 Cpk/零波动/顺序影响/抽样分离/数值稳定/5000 样本） | PASS | — | 0.2s |
| `motion-profile` | B9C2D：运动轨迹规划实验室验收（路由互链/五类工况/参数计算/显示切换/播放单步归零与时间游标/非法输入/390-768-1440/深色/键盘/离线/降级/快速路由/三引擎） | PASS | — | 9.7s |
| `hand-eye-calibration-math` | B9C2F：手眼标定数学（独立手算刚体变换/Eye-in-Hand/Eye-to-Hand 输出方向/退化与病态/数值边界/噪声性质/独立验证/200次随机） | PASS | 64/64 PASS, 0 FAIL | 0.3s |
| `graph-experience` | B9B2：图谱与反向链接浏览器验收（WikiLink 渲染/未解析/反向链接/筛选搜索/缩放平移/键盘列表/390px/深色/离线/降级/快速路由/三引擎） | PASS | — | 19.7s |
| `runtime-scalability` | M4B-2：运行时性能与大规模内容扩展（A/B/C 合成规模、搜索守恒、图谱交互、长文章、缓存失效、50 轮路由稳定性、SW 离线） | PASS | — | 29.8s |
| `maintenance-governance` | M4C：统一内容审计/资源预算与 SW 版本基线/治理文档交付/隔离故障注入/测试四分片覆盖契约 | PASS | 78/78 PASS, 0 FAIL | 22.9s |

## Top 10 最慢套件

| # | 用例 | 类型 | 耗时 |
| --- | --- | --- | --- |
| 1 | `search-best-match` | browser | 52.3s |
| 2 | `browser` | browser | 37.5s |
| 3 | `test34` | python | 37.0s |
| 4 | `runtime-scalability` | browser | 29.8s |
| 5 | `test26` | python | 25.9s |
| 6 | `maintenance-governance` | python | 22.9s |
| 7 | `learning-analytics` | browser | 21.4s |
| 8 | `graph-experience` | browser | 19.7s |
| 9 | `search-ux` | browser | 16.4s |
| 10 | `oee-analysis` | browser | 16.3s |

