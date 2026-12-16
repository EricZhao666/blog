# 测试报告

- 时间：2026-12-15 16:03:22
- 仓库：D:\workfunny\blog
- 结论：**PASS**
- 汇总：PASS 10 / FAIL 0 / SKIP 0 / BLOCKED 0
- 分组：search（开发辅助分组不代表发布验收）
- 总耗时：176.1 s（单调时钟）
- 环境准备：0.1 s；语法检查：4.6 s
- 分类耗时：browser 109.3 s / jsdom 62.0 s

## 并行调度

- workers：请求 1 / 实际峰值 1
- 并行配对：无
- 串行套件：10 套
- 串行原因：workers=1 10
- 实测 wall：171.4s；套件累计：171.4s；重叠：0.0s
- 实际开始顺序：test7 → test20 → test39 → test40 → test41 → test42 → search-ux → search-interaction → search-discovery → search-best-match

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
| `.tmp_m3c3_capture.js` | OK |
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
| `scripts\build_content.py` | OK |
| `scripts\candidate_pr.py` | OK |
| `scripts\check_images.py` | OK |
| `scripts\check_static_posts.py` | OK |
| `scripts\content_links.py` | OK |
| `scripts\content_state.py` | OK |
| `scripts\gate_scope.py` | OK |
| `scripts\import_post.py` | OK |
| `scripts\papers_id_registry.py` | OK |
| `scripts\process_content_queue.py` | OK |
| `scripts\public_papers.py` | OK |
| `scripts\release_candidate.py` | OK |
| `scripts\run_tests.py` | OK |
| `scripts\scan_courses.py` | OK |
| `scripts\scan_papers.py` | OK |
| `scripts\split_posts.py` | OK |

## 测试

| 用例 | 说明 | 结果 | 项数 | 耗时 |
| --- | --- | --- | --- | --- |
| `test7` | 搜索/主题/静态页/SW/RSS | PASS | — | 7.3s |
| `test20` | B6C：发布与搜索一致性（含按需加载与快速切换） | PASS | 24/24 PASS, 0 FAIL | 11.6s |
| `test39` | B8C1：统一结果模型 / 相关性评分 / 中文混合 / XSS / 稳定深链 | PASS | 37/37 PASS, 0 FAIL | 3.1s |
| `test40` | B8C1：多数据源按需加载 / 失败恢复 / 竞态 / IME / 历史恢复 | PASS | 35/35 PASS, 0 FAIL | 19.1s |
| `test41` | B8C2：分类筛选 / 排序 / 折叠 / 键盘导航 / 安全与稳定深链 | PASS | 44/44 PASS, 0 FAIL | 7.8s |
| `test42` | B8C2：最近搜索历史 / localStorage 降级 / 竞态 / 部分失败 | PASS | 29/29 PASS, 0 FAIL | 13.3s |
| `search-ux` | B8C1：真实 Chromium 下四类命中 / XSS / 稳定深链 / 竞态 / 移动端 / 性能 | PASS | 30/30 PASS, 0 FAIL | 17.2s |
| `search-interaction` | B8C2：真实 Chromium 下筛选/排序/折叠/键盘/历史/多视口/SW 升级 | PASS | 56/56 PASS, 0 FAIL | 17.3s |
| `search-discovery` | M3B：真实 Chromium 下术语别名召回/精确标题不退化/系列路线实验室入口真实跳转/索引失败降级/XSS/键盘/移动端/耗时 | PASS | 73/73 PASS, 0 FAIL | 21.5s |
| `search-best-match` | M3C-1：真实 Chromium 下最佳匹配（七类候选/置信度/去重/数量守恒/展开折叠/筛选排序/键盘竞态/移动深色XSS/降级/离线SW） | PASS | 47/47 PASS, 0 FAIL | 53.3s |

## Top 10 最慢套件

| # | 用例 | 类型 | 耗时 |
| --- | --- | --- | --- |
| 1 | `search-best-match` | browser | 53.3s |
| 2 | `search-discovery` | browser | 21.5s |
| 3 | `test40` | jsdom | 19.1s |
| 4 | `search-interaction` | browser | 17.3s |
| 5 | `search-ux` | browser | 17.2s |
| 6 | `test42` | jsdom | 13.3s |
| 7 | `test20` | jsdom | 11.6s |
| 8 | `test41` | jsdom | 7.8s |
| 9 | `test7` | jsdom | 7.3s |
| 10 | `test39` | jsdom | 3.1s |

