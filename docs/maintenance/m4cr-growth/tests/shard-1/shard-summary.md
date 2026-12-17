# 测试报告

- 时间：2026-12-17 13:42:49
- 仓库：D:\workfunny\blog
- 结论：**PASS**
- 汇总：PASS 28 / FAIL 0 / SKIP 0 / BLOCKED 0
- 分组：full（开发辅助分组不代表发布验收）
- 总耗时：313.9 s（单调时钟）
- 环境准备：0.2 s；语法检查：6.5 s
- 分类耗时：browser 192.2 s / jsdom 65.5 s / python 49.5 s

## 并行调度

- workers：请求 1 / 实际峰值 1
- 并行配对：无
- 串行套件：28 套
- 串行原因：workers=1 28
- 实测 wall：307.2s；套件累计：307.2s；重叠：0.0s
- 实际开始顺序：test8 → test13 → test14 → test16 → test28 → test33 → test38 → test40 → test42 → test43 → runner-infrastructure → knowledge-store → sw-upgrade → performance-accessibility → knowledge-center → project-detail → knowledge-import → learning-stats → kalman-filter → path-planning-math → path-planning → motion-profile-math → agv-scheduling-math → hand-eye-calibration → robot-learning-content → tech-navigation → ci-shard-gate → initial-load-performance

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
| `test8` | B8A：编辑器不再收藏 Token（旧 Token 可一键清除） | PASS | — | 3.5s |
| `test13` | Batch 3：RSS 结构化解析与产物安全 | PASS | 40/40 PASS, 0 FAIL | 1.3s |
| `test14` | Batch 3：排序一致性 + 日期时区 | PASS | — | 5.9s |
| `test16` | B5：Markdown 净化与动态事件编码 | PASS | 20/20 PASS, 0 FAIL | 1.6s |
| `test28` | B7C3B.1：候选状态机（candidate/merge/deploy 分离、幂等、过期、失败恢复） | PASS | 19/19 PASS, 0 FAIL | 9.5s |
| `test33` | B8A：本地导入器（冲突/恶意路径/中断回滚/一致性/RSS/搜索索引） | PASS | 95/95 PASS, 0 FAIL | 30.1s |
| `test38` | B8B3：草稿历史（快照/去重/节流/隔离/配额/损坏/安全恢复） | PASS | 59/59 PASS, 0 FAIL | 10.0s |
| `test40` | B8C1：多数据源按需加载 / 失败恢复 / 竞态 / IME / 历史恢复 | PASS | 35/35 PASS, 0 FAIL | 18.2s |
| `test42` | B8C2：最近搜索历史 / localStorage 降级 / 竞态 / 部分失败 | PASS | 29/29 PASS, 0 FAIL | 12.5s |
| `test43` | B8D1：目录 / 正文阅读进度 / 代码复制降级 / 表格局部滚动 | PASS | 40/40 PASS, 0 FAIL | 10.6s |
| `runner-infrastructure` | B8E3A：测试运行器（选择/BLOCKED 汇总/超时进程树/中断清理/耗时报告） | PASS | 18/18 PASS, 0 FAIL | 5.8s |
| `knowledge-store` | B9A1：知识库数据层（稳定键/字段级并发/历史裁剪/降级/导出） | PASS | — | 2.1s |
| `sw-upgrade` | B6C：旧版安装 → 新版部署 / 安装失败回退 / 多标签页 / 混部 | PASS | 25/25 PASS, 0 FAIL | 23.9s |
| `performance-accessibility` | B8D4：性能与无障碍（chips aria-pressed/编辑器与搜索框可访问名称/浅色高亮对比度/键盘与 skip link/触控目标/六档视口+缩放+横屏/路由循环资源清理/passive 滚动/回归冒烟） | PASS | 59/59 PASS, 0 FAIL | 51.3s |
| `knowledge-center` | B9A1：知识中心（收藏/待读/历史/继续阅读/导出/降级/移动端/键盘） | PASS | — | 28.6s |
| `project-detail` | B9D：项目作品集（6 个详情/列表跳转/刷新前进后退/无效 ID/可选字段/示例标记/外链过滤/转义/视口/知识库联动/推荐联动/离线） | PASS | — | 14.8s |
| `knowledge-import` | B9A2：分类/批量事务/显式已读未读/导出完整性/安全导入与替换（55 项，无浏览器） | PASS | — | 0.2s |
| `learning-stats` | B9E：学习统计口径（去重/已浏览/完成率分母/多方向/分类/规模/输入不可变/不支持项） | PASS | — | 0.1s |
| `kalman-filter` | B9C2B：卡尔曼实验室验收（数值一致/预测更新分离/播放暂停重置/参数与场景/传感器开关/390-768-1440/深色/键盘/离线/降级/快速路由/三引擎） | PASS | — | 17.9s |
| `path-planning-math` | B9C2C：路径规划数学（代价定义/穿角规则/四八邻域/Dijkstra 手算/A* 启发适用性/可采纳与一致/过期条目/回放自洽/BFS 与 Bellman-Ford 独立验证/浮点比较） | PASS | — | 0.2s |
| `path-planning` | B9C2C：路径规划实验室验收（路由互链/地图编辑/起终点/权重/算法切换/结果更新/单步与播放/失效/不可达/非法参数/快速路由/脚本降级/390-768-1440/深色/键盘/离线/三引擎） | PASS | — | 22.4s |
| `motion-profile-math` | B9C2D：梯形与七段 S 曲线数学（三段/二段/七段/六段/五段/四段/零位移退化、边界连续性、约束满足、反向位移、未修正终点残差、非法输入） | PASS | — | 0.1s |
| `agv-scheduling-math` | B9C2E：AGV/RGV 离散事件仿真数学（独立手算/资源守恒/故障恢复/事件边界/三策略/公平对照/统计守恒/50组随机/长期回收） | PASS | — | 0.5s |
| `hand-eye-calibration` | B9C2F：手眼标定实验室验收（路由互链/两种配置/6场景/参数与非法失效/矩阵与误差/逐位姿/三维视角/390-768-1440/深色/键盘/离线/双脚本降级/三引擎） | PASS | — | 8.8s |
| `robot-learning-content` | Content-R3：系列正文、论文引用与新增论文覆盖、桌面/移动渲染、深链、推荐和搜索 | PASS | 65/65 PASS, 0 FAIL | 4.7s |
| `tech-navigation` | M3A：技术导航（R1–R6 六系列 / 三条学习路线 / 动态增删文章 / 排序与论文案例入口 / 进度只读 / 旧 hash 与静态页兼容 / 桌面移动无溢出 / SW 降级） | PASS | 75/75 PASS, 0 FAIL | 8.0s |
| `ci-shard-gate` | M4A-2：CI 四分片计划/LPT 均衡/封签身份契约/统一汇总门禁与负向回归 | PASS | 77/77 PASS, 0 FAIL | 2.9s |
| `initial-load-performance` | M4B-1：首屏资源集合与体积、按需加载、动态脚本失败重试、快速路由、SW 有界预热与离线/兼容/SEO/移动端 | PASS | 49/49 PASS, 0 FAIL | 11.9s |

## Top 10 最慢套件

| # | 用例 | 类型 | 耗时 |
| --- | --- | --- | --- |
| 1 | `performance-accessibility` | browser | 51.3s |
| 2 | `test33` | python | 30.1s |
| 3 | `knowledge-center` | browser | 28.6s |
| 4 | `sw-upgrade` | browser | 23.9s |
| 5 | `path-planning` | browser | 22.4s |
| 6 | `test40` | jsdom | 18.2s |
| 7 | `kalman-filter` | browser | 17.9s |
| 8 | `project-detail` | browser | 14.8s |
| 9 | `test42` | jsdom | 12.5s |
| 10 | `initial-load-performance` | browser | 11.9s |

