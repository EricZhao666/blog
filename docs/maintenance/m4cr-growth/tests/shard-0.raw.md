# 测试报告

- 时间：2026-12-17 13:42:49
- 仓库：D:\workfunny\blog
- 结论：**PASS**
- 汇总：PASS 29 / FAIL 0 / SKIP 0 / BLOCKED 0
- 分组：full（开发辅助分组不代表发布验收）
- 总耗时：431.5 s（单调时钟）
- 环境准备：0.2 s；语法检查：6.5 s
- 分类耗时：browser 334.7 s / jsdom 66.9 s / python 23.1 s

## 并行调度

- workers：请求 1 / 实际峰值 1
- 并行配对：无
- 串行套件：29 套
- 串行原因：workers=1 29
- 实测 wall：424.8s；套件累计：424.7s；重叠：0.0s
- 实际开始顺序：audit → test7 → test10 → test17 → test18 → test20 → test22 → test25 → test29 → test36 → test39 → inline-handlers → port-isolation → content-check → papers-deeplink → search-interaction → search-discovery → learning-progress → related-content → knowledge-management → pid-math → pid-control → spc-analysis → kalman-math → agv-scheduling → robot-motion-control-content → robot-software-simulation-content → industrial-robotics-manufacturing-content → static-posts-seo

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
| `audit` | 全站巡检：路由渲染、死链、静态页一致性、404 资源 | PASS | — | 22.3s |
| `test7` | 搜索/主题/静态页/SW/RSS | PASS | — | 7.0s |
| `test10` | B8A：导出不联网/不写历史，失败保留草稿 | PASS | — | 5.6s |
| `test17` | B5：静态笔记页 JSON-LD 与正文安全 | PASS | 11/11 PASS, 0 FAIL | 2.4s |
| `test18` | B6B2：文章数据拆分完整性（元数据/正文/搜索语料/哈希） | PASS | 18/18 PASS, 0 FAIL | 0.1s |
| `test20` | B6C：发布与搜索一致性（含按需加载与快速切换） | PASS | 24/24 PASS, 0 FAIL | 11.0s |
| `test22` | B7B2.1：真实 Registry 与 js/papers.js 一致性（74 条 / 无私人路径） | PASS | 22/22 PASS, 0 FAIL | 2.0s |
| `test25` | B7C3A：发布候选闸门（隔离重建 / 过期产物 / 失败即无标记） | PASS | 17/17 PASS, 0 FAIL | 17.3s |
| `test29` | B7C4A：发布工作流启用契约（默认只读/最小权限/不合并/队列缺失降级） | PASS | 18/18 PASS, 0 FAIL | 0.3s |
| `test36` | B8B2：Markdown 工具栏 / 快捷键 / 原生撤销 / 状态栏 | PASS | 87/87 PASS, 0 FAIL | 8.3s |
| `test39` | B8C1：统一结果模型 / 相关性评分 / 中文混合 / XSS / 稳定深链 | PASS | 37/37 PASS, 0 FAIL | 2.8s |
| `inline-handlers` | B8E2：inline 事件编码（单引号/双引号/百分号/空格标签 chip 导航与还原、卡片导航不变、handler 可编译） | PASS | 17/17 PASS, 0 FAIL | 9.4s |
| `port-isolation` | B8E3B1：动态端口分配 / TEST_PORT 覆盖 / 端口释放与启动失败 | PASS | 12/12 PASS, 0 FAIL | 0.7s |
| `content-check` | B7C2：发布前内容一致性门禁（元数据/正文/搜索语料/清单/RSS） | PASS | — | 0.4s |
| `papers-deeplink` | B7B2：论文/学习资料深链（身份稳定/焦点/滚动/历史/降级/视口/慢网 SW） | PASS | 63/63 PASS, 0 FAIL | 44.5s |
| `search-interaction` | B8C2：真实 Chromium 下筛选/排序/折叠/键盘/历史/多视口/SW 升级 | PASS | 56/56 PASS, 0 FAIL | 17.0s |
| `search-discovery` | M3B：真实 Chromium 下术语别名召回/精确标题不退化/系列路线实验室入口真实跳转/索引失败降级/XSS/键盘/移动端/耗时 | PASS | 73/73 PASS, 0 FAIL | 20.2s |
| `learning-progress` | M3C-3：个人学习进度与继续学习闭环（路线/阶段进度计算去重、确定性续学与有效续读、只读快照与完整性降级、跨标签/导入同步、异步乱序/快速路由、移动深色与知识中心联动） | PASS | 96/96 PASS, 0 FAIL | 29.1s |
| `related-content` | B9B1：相关推荐算法（标签区分度/显式关联/系列/分类/技术栈/标题/稳定排序/去重/无效链接） | PASS | — | 0.1s |
| `knowledge-management` | B9A2：分类筛选与迁移/批量范围/导入预览与校验/真实 IDB v1→v2 迁移/双标签同步/移动端深色/离线 | PASS | — | 19.9s |
| `pid-math` | B9C1B：PID 离散仿真数学（对象解析对照/零输入/P/PI/PID/饱和与抗饱和/dt 收敛/指标定义/非法输入/确定性） | PASS | — | 0.1s |
| `pid-control` | B9C1B：PID 实验室验收（数值一致/参数与模式/饱和可视化/抗饱和对比/390px/深色/键盘无障碍/离线/三引擎） | PASS | — | 16.9s |
| `spc-analysis` | B9C2A：SPC 实验室验收（数值一致/粘贴与校验/示例切换/理论模式/基线冻结/异常定位/390-768-1440/深色/键盘无障碍/离线/降级/快速路由/三引擎） | PASS | — | 21.2s |
| `kalman-math` | B9C2B：卡尔曼数学（标量首步手算/多步/Q=0/R 有效性/无测量传播/矩阵预测/Joseph/PSD/联合与顺序一致/噪声与失配/初始协方差/缺失/确定性/非法输入/RMSE 口径） | PASS | — | 0.1s |
| `agv-scheduling` | B9C2E：AGV/RGV 调度实验室验收（路由互链/5场景/3策略/参数重算/非法失效/故障与站台等待/回放控制/390-768-1440/深色/键盘/离线/双脚本降级/三引擎） | PASS | — | 7.3s |
| `robot-motion-control-content` | Content-R4：系列正文、30 篇新增论文深链、案例实际运行与复现、桌面/移动渲染、推荐和搜索 | PASS | 61/61 PASS, 0 FAIL | 7.4s |
| `robot-software-simulation-content` | Content-R5：系列正文、30 篇新增论文深链、六场景案例实际运行与复现、桌面/移动渲染、推荐和搜索 | PASS | 64/64 PASS, 0 FAIL | 5.1s |
| `industrial-robotics-manufacturing-content` | Content-R6：系列正文与顺序、30 篇新增论文深链、六工况联合仿真实际运行与复现、可靠性断言、桌面/移动渲染、推荐和搜索 | PASS | 71/71 PASS, 0 FAIL | 34.7s |
| `static-posts-seo` | M2B：全站静态文章 SEO（54 页 HTTP/正文/canonical/JSON-LD/资源/双视口布局/hash 深链/维护反例/幂等/SW 离线） | PASS | 60/60 PASS, 0 FAIL | 111.3s |

## Top 10 最慢套件

| # | 用例 | 类型 | 耗时 |
| --- | --- | --- | --- |
| 1 | `static-posts-seo` | browser | 111.3s |
| 2 | `papers-deeplink` | browser | 44.5s |
| 3 | `industrial-robotics-manufacturing-content` | browser | 34.7s |
| 4 | `learning-progress` | browser | 29.1s |
| 5 | `audit` | jsdom | 22.3s |
| 6 | `spc-analysis` | browser | 21.2s |
| 7 | `search-discovery` | browser | 20.2s |
| 8 | `knowledge-management` | browser | 19.9s |
| 9 | `test25` | python | 17.3s |
| 10 | `search-interaction` | browser | 17.0s |

