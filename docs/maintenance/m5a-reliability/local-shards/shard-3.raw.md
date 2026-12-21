# 测试报告

- 时间：2026-12-18 15:52:35
- 仓库：D:\workfunny\blog
- 结论：**PASS**
- 汇总：PASS 29 / FAIL 0 / SKIP 0 / BLOCKED 0
- 分组：full（开发辅助分组不代表发布验收）
- 总耗时：464.3 s（单调时钟）
- 环境准备：0.2 s；语法检查：7.3 s
- 分类耗时：browser 372.1 s / jsdom 19.1 s / python 65.6 s

## 并行调度

- workers：请求 1 / 实际峰值 1
- 并行配对：无
- 串行套件：29 套
- 串行原因：workers=1 29
- 实测 wall：456.8s；套件累计：456.8s；重叠：0.0s
- 实际开始顺序：test7 → test12 → test17 → test19 → test21 → test28 → test30 → test31 → test35 → port-isolation → parallel-scheduler → image-check → sw-upgrade → mobile-notes → editor-ux → editor-history → reading-experience → ui-refresh → performance-accessibility → knowledge-center → project-detail → knowledge-import → oee-math → spc-math → motion-profile → agv-scheduling → robot-motion-control-content → industrial-robotics-manufacturing-content → runtime-scalability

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
| `test7` | 搜索/主题/静态页/SW/RSS | PASS | — | 7.1s |
| `test12` | Batch 2：代码库描述保护 | PASS | 25/25 PASS, 0 FAIL | 0.9s |
| `test17` | B5：静态笔记页 JSON-LD 与正文安全 | PASS | 11/11 PASS, 0 FAIL | 2.5s |
| `test19` | B6C：文章数据生命周期（改/增/删/改 id/损坏） | PASS | 36/36 PASS, 0 FAIL | 11.3s |
| `test21` | B7B2：学习资料持久 ID Registry 生命周期（重排/删除/改名/迁移/损坏/冲突） | PASS | 42/42 PASS, 0 FAIL | 4.3s |
| `test28` | B7C3B.1：候选状态机（candidate/merge/deploy 分离、幂等、过期、失败恢复） | PASS | 19/19 PASS, 0 FAIL | 15.3s |
| `test30` | B7C4A.1：写入门控组合（dry_run×allow_write×仓库变量）+ 候选目录回归 | PASS | 16/16 PASS, 0 FAIL | 0.1s |
| `test31` | B7C4B：门禁触发契约（无 paths 过滤/内部判定/候选 commit status/最小权限） | PASS | 56/56 PASS, 0 FAIL | 7.2s |
| `test35` | B8B1：编辑器编辑模式（回填/固定 id/更新稿/草稿隔离/前进后退） | PASS | 78/78 PASS, 0 FAIL | 11.3s |
| `port-isolation` | B8E3B1：动态端口分配 / TEST_PORT 覆盖 / 端口释放与启动失败 | PASS | 12/12 PASS, 0 FAIL | 0.8s |
| `parallel-scheduler` | B8E3B2：可选 2-worker 安全调度 / 配对许可 / 中断与进程树清理 | PASS | 27/27 PASS, 0 FAIL | 22.9s |
| `image-check` | B8D2B：发布前图片资源门禁（缺失图片必须失败，不允许降级为 SKIP/WARNING） | PASS | — | 0.2s |
| `sw-upgrade` | B6C：旧版安装 → 新版部署 / 安装失败回退 / 多标签页 / 混部 | PASS | 25/25 PASS, 0 FAIL | 26.2s |
| `mobile-notes` | B7A：静态笔记移动端菜单 / 键盘 / 断点 / 深色 / 无溢出 | PASS | 224/224 PASS, 0 FAIL | 23.1s |
| `editor-ux` | B8B2：真实 Chromium 下的工具栏/快捷键/原生撤销/移动端切换/无溢出/SW 升级 | PASS | 66/66 PASS, 0 FAIL | 14.8s |
| `editor-history` | B8B3：真实 IndexedDB 历史/恢复备份/刷新持久/多标签页/移动端/SW 升级 | PASS | 39/39 PASS, 0 FAIL | 17.6s |
| `reading-experience` | B8D1：真实 Chromium 下目录/进度/复制/移动端/动态高度/深链与 SW | PASS | 47/47 PASS, 0 FAIL | 21.6s |
| `ui-refresh` | B8D3：全站 UI 2.0（页面渲染/导航/双主题/五档视口/长文本/键盘/目录与灯箱/编辑器/静态笔记） | PASS | 59/59 PASS, 0 FAIL | 34.6s |
| `performance-accessibility` | B8D4：性能与无障碍（chips aria-pressed/编辑器与搜索框可访问名称/浅色高亮对比度/键盘与 skip link/触控目标/六档视口+缩放+横屏/路由循环资源清理/passive 滚动/回归冒烟） | PASS | 59/59 PASS, 0 FAIL | 54.4s |
| `knowledge-center` | B9A1：知识中心（收藏/待读/历史/继续阅读/导出/降级/移动端/键盘） | PASS | — | 35.8s |
| `project-detail` | B9D：项目作品集（6 个详情/列表跳转/刷新前进后退/无效 ID/可选字段/示例标记/外链过滤/转义/视口/知识库联动/推荐联动/离线） | PASS | — | 17.1s |
| `knowledge-import` | B9A2：分类/批量事务/显式已读未读/导出完整性/安全导入与替换（55 项，无浏览器） | PASS | — | 0.3s |
| `oee-math` | B9C1C：OEE 数学与数据口径（统一口径/多穴/单位换算/损失守恒/边界与异常/Performance>100%/A-B 对比与假设投影/确定性） | PASS | — | 0.1s |
| `spc-math` | B9C2A：SPC 数学与统计口径（解析定位/描述统计/移动极差/I-MR 界限/四条规则边界/冻结基线/能力指数/负 Cpk/零波动/顺序影响/抽样分离/数值稳定/5000 样本） | PASS | — | 0.3s |
| `motion-profile` | B9C2D：运动轨迹规划实验室验收（路由互链/五类工况/参数计算/显示切换/播放单步归零与时间游标/非法输入/390-768-1440/深色/键盘/离线/降级/快速路由/三引擎） | PASS | — | 12.5s |
| `agv-scheduling` | B9C2E：AGV/RGV 调度实验室验收（路由互链/5场景/3策略/参数重算/非法失效/故障与站台等待/回放控制/390-768-1440/深色/键盘/离线/双脚本降级/三引擎） | PASS | — | 10.4s |
| `robot-motion-control-content` | Content-R4：系列正文、30 篇新增论文深链、案例实际运行与复现、桌面/移动渲染、推荐和搜索 | PASS | 61/61 PASS, 0 FAIL | 11.4s |
| `industrial-robotics-manufacturing-content` | Content-R6：系列正文与顺序、30 篇新增论文深链、六工况联合仿真实际运行与复现、可靠性断言、桌面/移动渲染、推荐和搜索 | PASS | 71/71 PASS, 0 FAIL | 54.8s |
| `runtime-scalability` | M4B-2：运行时性能与大规模内容扩展（A/B/C 合成规模、搜索守恒、图谱交互、长文章、缓存失效、50 轮路由稳定性、SW 离线） | PASS | — | 37.9s |

## Top 10 最慢套件

| # | 用例 | 类型 | 耗时 |
| --- | --- | --- | --- |
| 1 | `industrial-robotics-manufacturing-content` | browser | 54.8s |
| 2 | `performance-accessibility` | browser | 54.4s |
| 3 | `runtime-scalability` | browser | 37.9s |
| 4 | `knowledge-center` | browser | 35.8s |
| 5 | `ui-refresh` | browser | 34.6s |
| 6 | `sw-upgrade` | browser | 26.2s |
| 7 | `mobile-notes` | browser | 23.1s |
| 8 | `parallel-scheduler` | python | 22.9s |
| 9 | `reading-experience` | browser | 21.6s |
| 10 | `editor-history` | browser | 17.6s |

