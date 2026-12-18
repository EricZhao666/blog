# 测试报告

- 时间：2026-12-18 15:52:35
- 仓库：D:\workfunny\blog
- 结论：**PASS**
- 汇总：PASS 28 / FAIL 0 / SKIP 0 / BLOCKED 0
- 分组：full（开发辅助分组不代表发布验收）
- 总耗时：483.6 s（单调时钟）
- 环境准备：0.2 s；语法检查：7.3 s
- 分类耗时：browser 233.2 s / jsdom 80.8 s / python 162.1 s

## 并行调度

- workers：请求 1 / 实际峰值 1
- 并行配对：无
- 串行套件：28 套
- 串行原因：workers=1 28
- 实测 wall：476.1s；套件累计：476.1s；重叠：0.0s
- 实际开始顺序：test9 → test10 → test20 → test22 → test25 → test27 → test32 → test34 → test36 → test37 → test39 → test40 → test41 → test45 → feed-check → browser → search-ux → search-discovery → image-lightbox → knowledge-management → learning-stats → path-planning-math → motion-profile-math → agv-scheduling-math → hand-eye-calibration → wikilink-version-consistency → initial-load-performance → maintenance-governance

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
| `test9` | Batch 1：路由/搜索/懒加载 | PASS | — | 10.5s |
| `test10` | B8A：导出不联网/不写历史，失败保留草稿 | PASS | — | 5.7s |
| `test20` | B6C：发布与搜索一致性（含按需加载与快速切换） | PASS | 24/24 PASS, 0 FAIL | 11.8s |
| `test22` | B7B2.1：真实 Registry 与 js/papers.js 一致性（74 条 / 无私人路径） | PASS | 22/22 PASS, 0 FAIL | 2.8s |
| `test25` | B7C3A：发布候选闸门（隔离重建 / 过期产物 / 失败即无标记） | PASS | 17/17 PASS, 0 FAIL | 27.6s |
| `test27` | B7C3B：候选 PR 与工作流契约（权限/复用/过期/完整性） | PASS | 23/23 PASS, 0 FAIL | 8.1s |
| `test32` | B8A：编辑器导出契约（UTF-8/代码块/特殊字符/空正文/重复 ID） | PASS | 42/42 PASS, 0 FAIL | 4.9s |
| `test34` | B8B1：已有文章更新（版本校验/锁定/回滚/id 不变/其他文章不变） | PASS | 82/82 PASS, 0 FAIL | 74.3s |
| `test36` | B8B2：Markdown 工具栏 / 快捷键 / 原生撤销 / 状态栏 | PASS | 87/87 PASS, 0 FAIL | 9.8s |
| `test37` | B8B2：图片插入与预览（协议白名单/本地文件/仅预览提示/净化） | PASS | 66/66 PASS, 0 FAIL | 7.1s |
| `test39` | B8C1：统一结果模型 / 相关性评分 / 中文混合 / XSS / 稳定深链 | PASS | 37/37 PASS, 0 FAIL | 3.2s |
| `test40` | B8C1：多数据源按需加载 / 失败恢复 / 竞态 / IME / 历史恢复 | PASS | 35/35 PASS, 0 FAIL | 19.1s |
| `test41` | B8C2：分类筛选 / 排序 / 折叠 / 键盘导航 / 安全与稳定深链 | PASS | 44/44 PASS, 0 FAIL | 7.7s |
| `test45` | B8D2B：图片资源存在性 / 路径安全 / 大小写 / Pages 子路径 | PASS | 73/73 PASS, 0 FAIL | 2.6s |
| `feed-check` | B6C：RSS 产物与数据一致（--check） | PASS | — | 0.2s |
| `browser` | B4：真实 Chromium 下的 SW 安装 / 离线 / 更新 / 容量 | PASS | 37/37 PASS, 0 FAIL | 41.9s |
| `search-ux` | B8C1：真实 Chromium 下四类命中 / XSS / 稳定深链 / 竞态 / 移动端 / 性能 | PASS | 30/30 PASS, 0 FAIL | 18.0s |
| `search-discovery` | M3B：真实 Chromium 下术语别名召回/精确标题不退化/系列路线实验室入口真实跳转/索引失败降级/XSS/键盘/移动端/耗时 | PASS | 73/73 PASS, 0 FAIL | 22.9s |
| `image-lightbox` | B8D2A：真实 Chromium 下图片放大 / 焦点 / 滚动锁定 / 移动端 / SW | PASS | 34/34 PASS, 0 FAIL | 15.9s |
| `knowledge-management` | B9A2：分类筛选与迁移/批量范围/导入预览与校验/真实 IDB v1→v2 迁移/双标签同步/移动端深色/离线 | PASS | — | 22.7s |
| `learning-stats` | B9E：学习统计口径（去重/已浏览/完成率分母/多方向/分类/规模/输入不可变/不支持项） | PASS | — | 0.1s |
| `path-planning-math` | B9C2C：路径规划数学（代价定义/穿角规则/四八邻域/Dijkstra 手算/A* 启发适用性/可采纳与一致/过期条目/回放自洽/BFS 与 Bellman-Ford 独立验证/浮点比较） | PASS | — | 0.2s |
| `motion-profile-math` | B9C2D：梯形与七段 S 曲线数学（三段/二段/七段/六段/五段/四段/零位移退化、边界连续性、约束满足、反向位移、未修正终点残差、非法输入） | PASS | — | 0.1s |
| `agv-scheduling-math` | B9C2E：AGV/RGV 离散事件仿真数学（独立手算/资源守恒/故障恢复/事件边界/三策略/公平对照/统计守恒/50组随机/长期回收） | PASS | — | 0.4s |
| `hand-eye-calibration` | B9C2F：手眼标定实验室验收（路由互链/两种配置/6场景/参数与非法失效/矩阵与误差/逐位姿/三维视角/390-768-1440/深色/键盘/离线/双脚本降级/三引擎） | PASS | — | 10.6s |
| `wikilink-version-consistency` | M2C-R：WikiLink 解析优先级、D1 旧 POSTS+旧图谱+新正文、D2 离线转在线、D3 刷新守卫、索引失败、全站 90 篇实际渲染与静态页链接审计 | PASS | 17/17 PASS, 0 FAIL | 83.6s |
| `initial-load-performance` | M4B-1：首屏资源集合与体积、按需加载、动态脚本失败重试、快速路由、SW 有界预热与离线/兼容/SEO/移动端 | PASS | 49/49 PASS, 0 FAIL | 17.6s |
| `maintenance-governance` | M4C：统一内容审计/资源预算与 SW 版本基线/治理文档交付/隔离故障注入/测试四分片覆盖契约 | PASS | 156/156 PASS, 0 FAIL | 46.5s |

## Top 10 最慢套件

| # | 用例 | 类型 | 耗时 |
| --- | --- | --- | --- |
| 1 | `wikilink-version-consistency` | browser | 83.6s |
| 2 | `test34` | python | 74.3s |
| 3 | `maintenance-governance` | python | 46.5s |
| 4 | `browser` | browser | 41.9s |
| 5 | `test25` | python | 27.6s |
| 6 | `search-discovery` | browser | 22.9s |
| 7 | `knowledge-management` | browser | 22.7s |
| 8 | `test40` | jsdom | 19.1s |
| 9 | `search-ux` | browser | 18.0s |
| 10 | `initial-load-performance` | browser | 17.6s |

