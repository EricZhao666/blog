# 测试报告

- 时间：2026-12-14 14:04:58
- 仓库：D:\workfunny\blog
- 结论：**FAIL**
- 汇总：PASS 10 / FAIL 1 / SKIP 0 / BLOCKED 0
- 分组：full（开发辅助分组不代表发布验收）
- 总耗时：344.3 s（单调时钟）
- 环境准备：0.2 s；语法检查：5.4 s
- 分类耗时：browser 330.0 s / jsdom 8.8 s

## 并行调度

- workers：请求 2 / 实际峰值 1
- 并行配对：无
- 串行套件：11 套
- 串行原因：browser_exclusive 10 / no_verified_adjacent_pair 1
- 实测 wall：338.7s；套件累计：338.7s；重叠：0.0s
- 实际开始顺序：sw-consistency → sw-upgrade → papers-deeplink → search-interaction → search-discovery → search-best-match → learning-connections → performance-accessibility → related-reading → content-links → tech-navigation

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
| `sw-consistency` | B6B1.1：版本一致性 / 慢网 / 离线 / HTTP 错误 / SW 重启 | PASS | 37/37 PASS, 0 FAIL | 85.0s |
| `sw-upgrade` | B6C：旧版安装 → 新版部署 / 安装失败回退 / 多标签页 / 混部 | PASS | 25/25 PASS, 0 FAIL | 24.8s |
| `papers-deeplink` | B7B2：论文/学习资料深链（身份稳定/焦点/滚动/历史/降级/视口/慢网 SW） | PASS | 63/63 PASS, 0 FAIL | 45.4s |
| `search-interaction` | B8C2：真实 Chromium 下筛选/排序/折叠/键盘/历史/多视口/SW 升级 | PASS | 56/56 PASS, 0 FAIL | 17.9s |
| `search-discovery` | M3B：真实 Chromium 下术语别名召回/精确标题不退化/系列路线实验室入口真实跳转/索引失败降级/XSS/键盘/移动端/耗时 | FAIL | 72/73 PASS, 1 FAIL | 22.7s |
| `search-best-match` | M3C-1：真实 Chromium 下最佳匹配（七类候选/置信度/去重/数量守恒/展开折叠/筛选排序/键盘竞态/移动深色XSS/降级/离线SW） | PASS | 47/47 PASS, 0 FAIL | 54.7s |
| `learning-connections` | M3C-2：文章/论文/实验室/路线双向学习导航（显式引用/去重数量/按需展开/深链键盘/动态删除/搜索切换/索引故障/移动深色XSS/SW） | PASS | — | 12.1s |
| `performance-accessibility` | B8D4：性能与无障碍（chips aria-pressed/编辑器与搜索框可访问名称/浅色高亮对比度/键盘与 skip link/触控目标/六档视口+缩放+横屏/路由循环资源清理/passive 滚动/回归冒烟） | PASS | 59/59 PASS, 0 FAIL | 52.2s |
| `related-reading` | B9B1：相关阅读（文章与课程页渲染/理由/跳转/知识管理按钮/快速切换/降级/移动端/深色/离线） | PASS | — | 6.7s |
| `content-links` | B9B2：引用契约与构建索引（JS/Python 共享 fixture/marked 扩展安全/确定性两次构建/--check/--dry-run/--sync/诊断/自环循环去重） | PASS | — | 8.8s |
| `tech-navigation` | M3A：技术导航（R1–R6 六系列 / 三条学习路线 / 动态增删文章 / 排序与论文案例入口 / 进度只读 / 旧 hash 与静态页兼容 / 桌面移动无溢出 / SW 降级） | PASS | 75/75 PASS, 0 FAIL | 8.4s |

## Top 10 最慢套件

| # | 用例 | 类型 | 耗时 |
| --- | --- | --- | --- |
| 1 | `sw-consistency` | browser | 85.0s |
| 2 | `search-best-match` | browser | 54.7s |
| 3 | `performance-accessibility` | browser | 52.2s |
| 4 | `papers-deeplink` | browser | 45.4s |
| 5 | `sw-upgrade` | browser | 24.8s |
| 6 | `search-discovery` | browser | 22.7s |
| 7 | `search-interaction` | browser | 17.9s |
| 8 | `learning-connections` | browser | 12.1s |
| 9 | `content-links` | jsdom | 8.8s |
| 10 | `tech-navigation` | browser | 8.4s |

## 失败详情

### search-discovery（exit 1）
- B29 SW 版本已随搜索改造递增  (2026-12-14-2)

```
PASS B53 D6 跨字段完整覆盖高于单概念相关召回，且不冒充标题分  (cross=1400 coverage=true)
PASS B54 D6 单概念在两个字段重复出现仍是相关召回（1000），不凑成双概念  (titleAGV+tagAGV=1000 tagRGV=1000)
PASS B55 D6 真正同时含两概念的标题仍走标题等级（高于跨字段覆盖）  (4500 / coverage=false)
PASS B56 等价写法可参与跨字段覆盖（ROS 2 + DDS），字段顺序不影响结果  (ros2dds=1400 reversed=1400)
PASS B57 同一个字段已覆盖两概念时不冒充跨字段（含字段顺序反转）  (single-field-both=1211/band2 | single-field-both-reversed=1211/band2)
PASS B58 纯 BODY 跨字段覆盖顺序无关且高于单字段  (body-cross=1400 | body-cross-reversed=1400)
PASS B59 评分反例路径无页面脚本错误  ()
PASS B60 字面命中仍需收集等价别名字段：MPC DDS 的单字段别名覆盖不算跨字段  (mpc-dds-alias-cover=1100/band1/covfalse | mpc-dds-alias-cover-reversed=1100/band1/covfalse | mpc-dds-literal-cover=1211/band2/covfalse)
FAIL B29 SW 版本已随搜索改造递增  (2026-12-14-2)
PASS B30 新脚本进入首屏与预缓存清单

共 73 项，PASS 72，FAIL 1（B29 SW 版本已随搜索改造递增）
```
