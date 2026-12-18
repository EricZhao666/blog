# 测试报告

- 时间：2026-12-18 15:52:34
- 仓库：D:\workfunny\blog
- 结论：**PASS**
- 汇总：PASS 29 / FAIL 0 / SKIP 0 / BLOCKED 0
- 分组：full（开发辅助分组不代表发布验收）
- 总耗时：560.4 s（单调时钟）
- 环境准备：0.2 s；语法检查：7.3 s
- 分类耗时：browser 487.6 s / jsdom 50.5 s / python 14.7 s

## 并行调度

- workers：请求 1 / 实际峰值 1
- 并行配对：无
- 串行套件：29 套
- 串行原因：workers=1 29
- 实测 wall：552.9s；套件累计：552.8s；重叠：0.0s
- 实际开始顺序：test11 → test13 → test14 → test15 → test29 → test38 → test42 → test44 → build-lock → knowledge-store → content-check → static-posts-check → course-seo → papers-deeplink → search-interaction → search-best-match → learning-connections → related-content → related-reading → home-experience → robot-kinematics → pid-math → spc-analysis → kalman-math → path-planning → robot-software-simulation-content → tech-navigation → static-posts-seo → ci-shard-gate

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
| `test11` | Batch 2：草稿自动保存竞态 | PASS | — | 9.4s |
| `test13` | Batch 3：RSS 结构化解析与产物安全 | PASS | 40/40 PASS, 0 FAIL | 1.5s |
| `test14` | Batch 3：排序一致性 + 日期时区 | PASS | — | 7.4s |
| `test15` | Batch 3.5：生成器合成 Fixture 可复现性 | PASS | 32/32 PASS, 0 FAIL | 5.6s |
| `test29` | B7C4A：发布工作流启用契约（默认只读/最小权限/不合并/队列缺失降级） | PASS | 18/18 PASS, 0 FAIL | 0.5s |
| `test38` | B8B3：草稿历史（快照/去重/节流/隔离/配额/损坏/安全恢复） | PASS | 59/59 PASS, 0 FAIL | 10.5s |
| `test42` | B8C2：最近搜索历史 / localStorage 降级 / 竞态 / 部分失败 | PASS | 29/29 PASS, 0 FAIL | 13.6s |
| `test44` | B8D2A：图片放大 / 说明 / 焦点恢复 / 安全协议 / 路由清理 | PASS | 29/29 PASS, 0 FAIL | 7.1s |
| `build-lock` | B8E3BR：构建锁覆盖完整 sync 临界区 / replace 失败临时文件清理 / 只读契约 / 锁超时 | PASS | 25/25 PASS, 0 FAIL | 3.1s |
| `knowledge-store` | B9A1：知识库数据层（稳定键/字段级并发/历史裁剪/降级/导出） | PASS | — | 2.2s |
| `content-check` | B7C2：发布前内容一致性门禁（元数据/正文/搜索语料/清单/RSS） | PASS | — | 0.7s |
| `static-posts-check` | M2B：静态文章页一致性（正文/元数据/HTML 三重哈希 + 过期入口 + SPA 映射 + sitemap） | PASS | — | 0.2s |
| `course-seo` | B7A：课程 canonical / og:url / 异步竞态 / 静态 HTML SEO | PASS | 45/45 PASS, 0 FAIL | 18.3s |
| `papers-deeplink` | B7B2：论文/学习资料深链（身份稳定/焦点/滚动/历史/降级/视口/慢网 SW） | PASS | 63/63 PASS, 0 FAIL | 47.8s |
| `search-interaction` | B8C2：真实 Chromium 下筛选/排序/折叠/键盘/历史/多视口/SW 升级 | PASS | 56/56 PASS, 0 FAIL | 19.4s |
| `search-best-match` | M3C-1：真实 Chromium 下最佳匹配（七类候选/置信度/去重/数量守恒/展开折叠/筛选排序/键盘竞态/移动深色XSS/降级/离线SW） | PASS | 47/47 PASS, 0 FAIL | 55.4s |
| `learning-connections` | M3C-2：文章/论文/实验室/路线双向学习导航（显式引用/去重数量/按需展开/深链键盘/动态删除/搜索切换/索引故障/移动深色XSS/SW） | PASS | — | 29.2s |
| `related-content` | B9B1：相关推荐算法（标签区分度/显式关联/系列/分类/技术栈/标题/稳定排序/去重/无效链接） | PASS | — | 0.1s |
| `related-reading` | B9B1：相关阅读（文章与课程页渲染/理由/跳转/知识管理按钮/快速切换/降级/移动端/深色/离线） | PASS | — | 7.7s |
| `home-experience` | B9F：首页验收（模块顺序/继续阅读恢复/搜索交替/键盘焦点/多标签/快速路由/视口主题/降级/离线/三引擎） | PASS | — | 25.9s |
| `robot-kinematics` | B9C1A：机器人演示验收（数值一致/拖动/分支/边界奇异/390px 触摸/深色/键盘无障碍/离线/三引擎） | PASS | — | 16.3s |
| `pid-math` | B9C1B：PID 离散仿真数学（对象解析对照/零输入/P/PI/PID/饱和与抗饱和/dt 收敛/指标定义/非法输入/确定性） | PASS | — | 0.2s |
| `spc-analysis` | B9C2A：SPC 实验室验收（数值一致/粘贴与校验/示例切换/理论模式/基线冻结/异常定位/390-768-1440/深色/键盘无障碍/离线/降级/快速路由/三引擎） | PASS | — | 25.9s |
| `kalman-math` | B9C2B：卡尔曼数学（标量首步手算/多步/Q=0/R 有效性/无测量传播/矩阵预测/Joseph/PSD/联合与顺序一致/噪声与失配/初始协方差/缺失/确定性/非法输入/RMSE 口径） | PASS | — | 0.1s |
| `path-planning` | B9C2C：路径规划实验室验收（路由互链/地图编辑/起终点/权重/算法切换/结果更新/单步与播放/失效/不可达/非法参数/快速路由/脚本降级/390-768-1440/深色/键盘/离线/三引擎） | PASS | — | 25.8s |
| `robot-software-simulation-content` | Content-R5：系列正文、30 篇新增论文深链、六场景案例实际运行与复现、桌面/移动渲染、推荐和搜索 | PASS | 64/64 PASS, 0 FAIL | 7.5s |
| `tech-navigation` | M3A：技术导航（R1–R6 六系列 / 三条学习路线 / 动态增删文章 / 排序与论文案例入口 / 进度只读 / 旧 hash 与静态页兼容 / 桌面移动无溢出 / SW 降级） | PASS | 90/90 PASS, 0 FAIL | 12.9s |
| `static-posts-seo` | M2B：全站静态文章 SEO（54 页 HTTP/正文/canonical/JSON-LD/资源/双视口布局/hash 深链/维护反例/幂等/SW 离线） | PASS | 60/60 PASS, 0 FAIL | 195.4s |
| `ci-shard-gate` | M4A-2：CI 四分片计划/LPT 均衡/封签身份契约/统一汇总门禁与负向回归 | PASS | 77/77 PASS, 0 FAIL | 3.1s |

## Top 10 最慢套件

| # | 用例 | 类型 | 耗时 |
| --- | --- | --- | --- |
| 1 | `static-posts-seo` | browser | 195.4s |
| 2 | `search-best-match` | browser | 55.4s |
| 3 | `papers-deeplink` | browser | 47.8s |
| 4 | `learning-connections` | browser | 29.2s |
| 5 | `spc-analysis` | browser | 25.9s |
| 6 | `home-experience` | browser | 25.9s |
| 7 | `path-planning` | browser | 25.8s |
| 8 | `search-interaction` | browser | 19.4s |
| 9 | `course-seo` | browser | 18.3s |
| 10 | `robot-kinematics` | browser | 16.3s |

