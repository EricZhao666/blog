# 测试报告

- 时间：2026-12-17 13:42:49
- 仓库：D:\workfunny\blog
- 结论：**PASS**
- 汇总：PASS 27 / FAIL 0 / SKIP 0 / BLOCKED 0
- 分组：full（开发辅助分组不代表发布验收）
- 总耗时：440.8 s（单调时钟）
- 环境准备：0.2 s；语法检查：6.5 s
- 分类耗时：browser 340.4 s / jsdom 52.3 s / python 41.4 s

## 并行调度

- workers：请求 1 / 实际峰值 1
- 并行配对：无
- 串行套件：27 套
- 串行原因：workers=1 27
- 实测 wall：434.1s；套件累计：434.1s；重叠：0.0s
- 实际开始顺序：test9 → split-check → test19 → test23 → test24 → test30 → test31 → test35 → test41 → test44 → test45 → parallel-scheduler → image-check → sw-consistency → mobile-notes → course-seo → editor-history → learning-connections → reading-experience → ui-refresh → related-reading → home-experience → robot-kinematics → oee-math → content-links → knowledge-graph → wikilink-version-consistency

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
| `test9` | Batch 1：路由/搜索/懒加载 | PASS | — | 10.5s |
| `split-check` | B6B2：文章数据产物校验（--check） | PASS | — | 0.2s |
| `test19` | B6C：文章数据生命周期（改/增/删/改 id/损坏） | PASS | 36/36 PASS, 0 FAIL | 5.7s |
| `test23` | B7C2：统一内容构建生命周期（增删改/重复 ID/并发/原子性/兼容） | PASS | 48/48 PASS, 0 FAIL | 7.6s |
| `test24` | B8A：发布队列入口下线（编辑器零网络/零队列/零 Token） | PASS | 22/22 PASS, 0 FAIL | 2.2s |
| `test30` | B7C4A.1：写入门控组合（dry_run×allow_write×仓库变量）+ 候选目录回归 | PASS | 16/16 PASS, 0 FAIL | 0.1s |
| `test31` | B7C4B：门禁触发契约（无 paths 过滤/内部判定/候选 commit status/最小权限） | PASS | 56/56 PASS, 0 FAIL | 5.0s |
| `test35` | B8B1：编辑器编辑模式（回填/固定 id/更新稿/草稿隔离/前进后退） | PASS | 78/78 PASS, 0 FAIL | 10.7s |
| `test41` | B8C2：分类筛选 / 排序 / 折叠 / 键盘导航 / 安全与稳定深链 | PASS | 44/44 PASS, 0 FAIL | 7.3s |
| `test44` | B8D2A：图片放大 / 说明 / 焦点恢复 / 安全协议 / 路由清理 | PASS | 29/29 PASS, 0 FAIL | 6.4s |
| `test45` | B8D2B：图片资源存在性 / 路径安全 / 大小写 / Pages 子路径 | PASS | 73/73 PASS, 0 FAIL | 2.3s |
| `parallel-scheduler` | B8E3B2：可选 2-worker 安全调度 / 配对许可 / 中断与进程树清理 | PASS | 27/27 PASS, 0 FAIL | 20.4s |
| `image-check` | B8D2B：发布前图片资源门禁（缺失图片必须失败，不允许降级为 SKIP/WARNING） | PASS | — | 0.1s |
| `sw-consistency` | B6B1.1：版本一致性 / 慢网 / 离线 / HTTP 错误 / SW 重启 | PASS | 37/37 PASS, 0 FAIL | 93.9s |
| `mobile-notes` | B7A：静态笔记移动端菜单 / 键盘 / 断点 / 深色 / 无溢出 | PASS | 224/224 PASS, 0 FAIL | 18.0s |
| `course-seo` | B7A：课程 canonical / og:url / 异步竞态 / 静态 HTML SEO | PASS | 45/45 PASS, 0 FAIL | 15.5s |
| `editor-history` | B8B3：真实 IndexedDB 历史/恢复备份/刷新持久/多标签页/移动端/SW 升级 | PASS | 39/39 PASS, 0 FAIL | 13.9s |
| `learning-connections` | M3C-2：文章/论文/实验室/路线双向学习导航（显式引用/去重数量/按需展开/深链键盘/动态删除/搜索切换/索引故障/移动深色XSS/SW） | PASS | — | 28.4s |
| `reading-experience` | B8D1：真实 Chromium 下目录/进度/复制/移动端/动态高度/深链与 SW | PASS | 47/47 PASS, 0 FAIL | 20.6s |
| `ui-refresh` | B8D3：全站 UI 2.0（页面渲染/导航/双主题/五档视口/长文本/键盘/目录与灯箱/编辑器/静态笔记） | PASS | 59/59 PASS, 0 FAIL | 32.8s |
| `related-reading` | B9B1：相关阅读（文章与课程页渲染/理由/跳转/知识管理按钮/快速切换/降级/移动端/深色/离线） | PASS | — | 6.8s |
| `home-experience` | B9F：首页验收（模块顺序/继续阅读恢复/搜索交替/键盘焦点/多标签/快速路由/视口主题/降级/离线/三引擎） | PASS | — | 23.7s |
| `robot-kinematics` | B9C1A：机器人演示验收（数值一致/拖动/分支/边界奇异/390px 触摸/深色/键盘无障碍/离线/三引擎） | PASS | — | 14.6s |
| `oee-math` | B9C1C：OEE 数学与数据口径（统一口径/多穴/单位换算/损失守恒/边界与异常/Performance>100%/A-B 对比与假设投影/确定性） | PASS | — | 0.1s |
| `content-links` | B9B2：引用契约与构建索引（JS/Python 共享 fixture/marked 扩展安全/确定性两次构建/--check/--dry-run/--sync/诊断/自环循环去重） | PASS | — | 14.5s |
| `knowledge-graph` | B9B2：图谱纯计算（节点去重/有向显式边/三类关系区分/孤立/筛选搜索/一跳/示例标记/确定性/合成500与1000节点扩展） | PASS | — | 0.4s |
| `wikilink-version-consistency` | M2C-R：WikiLink 解析优先级、D1 旧 POSTS+旧图谱+新正文、D2 离线转在线、D3 刷新守卫、索引失败、全站 90 篇实际渲染与静态页链接审计 | PASS | 17/17 PASS, 0 FAIL | 72.3s |

## Top 10 最慢套件

| # | 用例 | 类型 | 耗时 |
| --- | --- | --- | --- |
| 1 | `sw-consistency` | browser | 93.9s |
| 2 | `wikilink-version-consistency` | browser | 72.3s |
| 3 | `ui-refresh` | browser | 32.8s |
| 4 | `learning-connections` | browser | 28.4s |
| 5 | `home-experience` | browser | 23.7s |
| 6 | `reading-experience` | browser | 20.6s |
| 7 | `parallel-scheduler` | python | 20.4s |
| 8 | `mobile-notes` | browser | 18.0s |
| 9 | `course-seo` | browser | 15.5s |
| 10 | `robot-kinematics` | browser | 14.6s |

