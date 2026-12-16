# 测试报告

- 时间：2026-12-16 12:30:24
- 仓库：D:\workfunny\blog
- 结论：**PASS**
- 汇总：PASS 108 / FAIL 0 / SKIP 0 / BLOCKED 0
- 分组：full（开发辅助分组不代表发布验收）
- 总耗时：1203.6 s（单调时钟）
- 环境准备：0.1 s；语法检查：3.8 s
- 分类耗时：browser 1006.9 s / jsdom 211.7 s / python 172.8 s

## 并行调度

- workers：请求 2 / 实际峰值 2
- 并行配对：audit+test6, test8+test9, test10+test11, test14+test15, test16+test17, test25+test26, test32+test33, test34+test35, test37+test38, test40+test41, test42+test43, editor-ux+editor-history, search-discovery+search-best-match, learning-connections+learning-progress, reading-experience+image-lightbox, ui-refresh+performance-accessibility, tech-navigation+static-posts-seo
- 串行套件：74 套
- 串行原因：browser_exclusive 29 / explicit_serial 8 / no_verified_adjacent_pair 37
- 实测 wall：1199.7s；套件累计：1391.5s；重叠：191.7s
- 实际开始顺序：audit → test6 → test7 → test8 → test9 → test10 → test11 → test12 → test13 → test14 → test15 → test16 → test17 → test18 → split-check → test19 → test20 → test21 → test22 → test23 → test24 → test25 → test26 → test27 → test28 → test29 → test30 → test31 → test32 → test33 → test34 → test35 → test36 → test37 → test38 → test39 → test40 → test41 → test42 → test43 → test44 → test45 → inline-handlers → runner-infrastructure → port-isolation → build-lock → parallel-scheduler → knowledge-store → image-check → content-check → feed-check → static-posts-check → browser → sw-consistency → sw-upgrade → mobile-notes → course-seo → papers-deeplink → editor-ux → editor-history → search-ux → search-interaction → search-discovery → search-best-match → learning-connections → learning-progress → reading-experience → image-lightbox → ui-refresh → performance-accessibility → knowledge-center → related-content → related-reading → project-detail → knowledge-import → knowledge-management → learning-stats → learning-analytics → personalized-home → home-experience → robot-math → robot-kinematics → pid-math → pid-control → oee-math → oee-analysis → spc-math → spc-analysis → kalman-math → kalman-filter → path-planning-math → path-planning → motion-profile-math → motion-profile → agv-scheduling-math → agv-scheduling → hand-eye-calibration-math → hand-eye-calibration → content-links → knowledge-graph → graph-experience → robot-learning-content → robot-motion-control-content → robot-software-simulation-content → industrial-robotics-manufacturing-content → wikilink-version-consistency → tech-navigation → static-posts-seo

| 配对套件 | 开始(相对) | 结束(相对) | 结果 |
| --- | --- | --- | --- |
| `audit` | 0.00s | 22.72s | PASS |
| `test6` | 0.00s | 6.14s | PASS |
| `test8` | 29.50s | 32.73s | PASS |
| `test9` | 29.50s | 39.95s | PASS |
| `test10` | 39.95s | 45.25s | PASS |
| `test11` | 39.95s | 49.19s | PASS |
| `test14` | 50.42s | 55.47s | PASS |
| `test15` | 50.42s | 54.62s | PASS |
| `test16` | 55.47s | 56.86s | PASS |
| `test17` | 55.47s | 58.25s | PASS |
| `test25` | 83.80s | 97.84s | PASS |
| `test26` | 83.80s | 104.92s | PASS |
| `test32` | 119.88s | 124.14s | PASS |
| `test33` | 119.88s | 153.06s | PASS |
| `test34` | 153.06s | 192.42s | PASS |
| `test35` | 153.06s | 163.76s | PASS |
| `test37` | 201.44s | 207.36s | PASS |
| `test38` | 201.44s | 211.66s | PASS |
| `test40` | 214.23s | 233.03s | PASS |
| `test41` | 214.25s | 221.55s | PASS |
| `test42` | 233.03s | 246.17s | PASS |
| `test43` | 233.03s | 244.19s | PASS |
| `editor-ux` | 504.62s | 516.88s | PASS |
| `editor-history` | 504.64s | 518.41s | PASS |
| `search-discovery` | 552.89s | 574.34s | PASS |
| `search-best-match` | 552.89s | 605.91s | PASS |
| `learning-connections` | 605.91s | 635.59s | PASS |
| `learning-progress` | 605.91s | 636.39s | PASS |
| `reading-experience` | 636.39s | 657.14s | PASS |
| `image-lightbox` | 636.39s | 650.92s | PASS |
| `ui-refresh` | 657.14s | 689.62s | PASS |
| `performance-accessibility` | 657.14s | 710.36s | PASS |
| `tech-navigation` | 1105.91s | 1113.64s | PASS |
| `static-posts-seo` | 1105.91s | 1199.72s | PASS |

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
| `audit` | 全站巡检：路由渲染、死链、静态页一致性、404 资源 | PASS | — | 22.7s |
| `test6` | 课程区：笔记视图、分类切换、搜索 | PASS | — | 6.1s |
| `test7` | 搜索/主题/静态页/SW/RSS | PASS | — | 6.8s |
| `test8` | B8A：编辑器不再收藏 Token（旧 Token 可一键清除） | PASS | — | 3.2s |
| `test9` | Batch 1：路由/搜索/懒加载 | PASS | — | 10.5s |
| `test10` | B8A：导出不联网/不写历史，失败保留草稿 | PASS | — | 5.3s |
| `test11` | Batch 2：草稿自动保存竞态 | PASS | — | 9.2s |
| `test12` | Batch 2：代码库描述保护 | PASS | 25/25 PASS, 0 FAIL | 0.5s |
| `test13` | Batch 3：RSS 结构化解析与产物安全 | PASS | 40/40 PASS, 0 FAIL | 0.8s |
| `test14` | Batch 3：排序一致性 + 日期时区 | PASS | — | 5.0s |
| `test15` | Batch 3.5：生成器合成 Fixture 可复现性 | PASS | 32/32 PASS, 0 FAIL | 4.2s |
| `test16` | B5：Markdown 净化与动态事件编码 | PASS | 20/20 PASS, 0 FAIL | 1.4s |
| `test17` | B5：静态笔记页 JSON-LD 与正文安全 | PASS | 11/11 PASS, 0 FAIL | 2.8s |
| `test18` | B6B2：文章数据拆分完整性（元数据/正文/搜索语料/哈希） | PASS | 18/18 PASS, 0 FAIL | 0.1s |
| `split-check` | B6B2：文章数据产物校验（--check） | PASS | — | 0.1s |
| `test19` | B6C：文章数据生命周期（改/增/删/改 id/损坏） | PASS | 36/36 PASS, 0 FAIL | 4.3s |
| `test20` | B6C：发布与搜索一致性（含按需加载与快速切换） | PASS | 24/24 PASS, 0 FAIL | 11.1s |
| `test21` | B7B2：学习资料持久 ID Registry 生命周期（重排/删除/改名/迁移/损坏/冲突） | PASS | 42/42 PASS, 0 FAIL | 1.9s |
| `test22` | B7B2.1：真实 Registry 与 js/papers.js 一致性（74 条 / 无私人路径） | PASS | 22/22 PASS, 0 FAIL | 1.3s |
| `test23` | B7C2：统一内容构建生命周期（增删改/重复 ID/并发/原子性/兼容） | PASS | 48/48 PASS, 0 FAIL | 4.7s |
| `test24` | B8A：发布队列入口下线（编辑器零网络/零队列/零 Token） | PASS | 22/22 PASS, 0 FAIL | 2.0s |
| `test25` | B7C3A：发布候选闸门（隔离重建 / 过期产物 / 失败即无标记） | PASS | 17/17 PASS, 0 FAIL | 14.0s |
| `test26` | B7C3B：内容队列消费（schema/幂等/增删改/陈旧/失败恢复） | PASS | 32/32 PASS, 0 FAIL | 21.1s |
| `test27` | B7C3B：候选 PR 与工作流契约（权限/复用/过期/完整性） | PASS | 23/23 PASS, 0 FAIL | 3.6s |
| `test28` | B7C3B.1：候选状态机（candidate/merge/deploy 分离、幂等、过期、失败恢复） | PASS | 19/19 PASS, 0 FAIL | 7.7s |
| `test29` | B7C4A：发布工作流启用契约（默认只读/最小权限/不合并/队列缺失降级） | PASS | 18/18 PASS, 0 FAIL | 0.2s |
| `test30` | B7C4A.1：写入门控组合（dry_run×allow_write×仓库变量）+ 候选目录回归 | PASS | 16/16 PASS, 0 FAIL | 0.0s |
| `test31` | B7C4B：门禁触发契约（无 paths 过滤/内部判定/候选 commit status/最小权限） | PASS | 56/56 PASS, 0 FAIL | 3.4s |
| `test32` | B8A：编辑器导出契约（UTF-8/代码块/特殊字符/空正文/重复 ID） | PASS | 42/42 PASS, 0 FAIL | 4.3s |
| `test33` | B8A：本地导入器（冲突/恶意路径/中断回滚/一致性/RSS/搜索索引） | PASS | 95/95 PASS, 0 FAIL | 33.2s |
| `test34` | B8B1：已有文章更新（版本校验/锁定/回滚/id 不变/其他文章不变） | PASS | 82/82 PASS, 0 FAIL | 39.4s |
| `test35` | B8B1：编辑器编辑模式（回填/固定 id/更新稿/草稿隔离/前进后退） | PASS | 78/78 PASS, 0 FAIL | 10.7s |
| `test36` | B8B2：Markdown 工具栏 / 快捷键 / 原生撤销 / 状态栏 | PASS | 87/87 PASS, 0 FAIL | 9.0s |
| `test37` | B8B2：图片插入与预览（协议白名单/本地文件/仅预览提示/净化） | PASS | 66/66 PASS, 0 FAIL | 5.9s |
| `test38` | B8B3：草稿历史（快照/去重/节流/隔离/配额/损坏/安全恢复） | PASS | 59/59 PASS, 0 FAIL | 10.2s |
| `test39` | B8C1：统一结果模型 / 相关性评分 / 中文混合 / XSS / 稳定深链 | PASS | 37/37 PASS, 0 FAIL | 2.6s |
| `test40` | B8C1：多数据源按需加载 / 失败恢复 / 竞态 / IME / 历史恢复 | PASS | 35/35 PASS, 0 FAIL | 18.8s |
| `test41` | B8C2：分类筛选 / 排序 / 折叠 / 键盘导航 / 安全与稳定深链 | PASS | 44/44 PASS, 0 FAIL | 7.3s |
| `test42` | B8C2：最近搜索历史 / localStorage 降级 / 竞态 / 部分失败 | PASS | 29/29 PASS, 0 FAIL | 13.1s |
| `test43` | B8D1：目录 / 正文阅读进度 / 代码复制降级 / 表格局部滚动 | PASS | 40/40 PASS, 0 FAIL | 11.2s |
| `test44` | B8D2A：图片放大 / 说明 / 焦点恢复 / 安全协议 / 路由清理 | PASS | 29/29 PASS, 0 FAIL | 6.2s |
| `test45` | B8D2B：图片资源存在性 / 路径安全 / 大小写 / Pages 子路径 | PASS | 73/73 PASS, 0 FAIL | 1.4s |
| `inline-handlers` | B8E2：inline 事件编码（单引号/双引号/百分号/空格标签 chip 导航与还原、卡片导航不变、handler 可编译） | PASS | 17/17 PASS, 0 FAIL | 9.7s |
| `runner-infrastructure` | B8E3A：测试运行器（选择/BLOCKED 汇总/超时进程树/中断清理/耗时报告） | PASS | 18/18 PASS, 0 FAIL | 5.7s |
| `port-isolation` | B8E3B1：动态端口分配 / TEST_PORT 覆盖 / 端口释放与启动失败 | PASS | 12/12 PASS, 0 FAIL | 0.5s |
| `build-lock` | B8E3BR：构建锁覆盖完整 sync 临界区 / replace 失败临时文件清理 / 只读契约 / 锁超时 | PASS | 25/25 PASS, 0 FAIL | 2.0s |
| `parallel-scheduler` | B8E3B2：可选 2-worker 安全调度 / 配对许可 / 中断与进程树清理 | PASS | 27/27 PASS, 0 FAIL | 19.4s |
| `knowledge-store` | B9A1：知识库数据层（稳定键/字段级并发/历史裁剪/降级/导出） | PASS | — | 2.1s |
| `image-check` | B8D2B：发布前图片资源门禁（缺失图片必须失败，不允许降级为 SKIP/WARNING） | PASS | — | 0.1s |
| `content-check` | B7C2：发布前内容一致性门禁（元数据/正文/搜索语料/清单/RSS） | PASS | — | 0.4s |
| `feed-check` | B6C：RSS 产物与数据一致（--check） | PASS | — | 0.1s |
| `static-posts-check` | M2B：静态文章页一致性（正文/元数据/HTML 三重哈希 + 过期入口 + SPA 映射 + sitemap） | PASS | — | 0.1s |
| `browser` | B4：真实 Chromium 下的 SW 安装 / 离线 / 更新 / 容量 | PASS | 37/37 PASS, 0 FAIL | 26.7s |
| `sw-consistency` | B6B1.1：版本一致性 / 慢网 / 离线 / HTTP 错误 / SW 重启 | PASS | 37/37 PASS, 0 FAIL | 84.8s |
| `sw-upgrade` | B6C：旧版安装 → 新版部署 / 安装失败回退 / 多标签页 / 混部 | PASS | 25/25 PASS, 0 FAIL | 21.5s |
| `mobile-notes` | B7A：静态笔记移动端菜单 / 键盘 / 断点 / 深色 / 无溢出 | PASS | 224/224 PASS, 0 FAIL | 18.6s |
| `course-seo` | B7A：课程 canonical / og:url / 异步竞态 / 静态 HTML SEO | PASS | 45/45 PASS, 0 FAIL | 15.3s |
| `papers-deeplink` | B7B2：论文/学习资料深链（身份稳定/焦点/滚动/历史/降级/视口/慢网 SW） | PASS | 63/63 PASS, 0 FAIL | 43.9s |
| `editor-ux` | B8B2：真实 Chromium 下的工具栏/快捷键/原生撤销/移动端切换/无溢出/SW 升级 | PASS | 66/66 PASS, 0 FAIL | 12.2s |
| `editor-history` | B8B3：真实 IndexedDB 历史/恢复备份/刷新持久/多标签页/移动端/SW 升级 | PASS | 39/39 PASS, 0 FAIL | 13.8s |
| `search-ux` | B8C1：真实 Chromium 下四类命中 / XSS / 稳定深链 / 竞态 / 移动端 / 性能 | PASS | 30/30 PASS, 0 FAIL | 17.1s |
| `search-interaction` | B8C2：真实 Chromium 下筛选/排序/折叠/键盘/历史/多视口/SW 升级 | PASS | 56/56 PASS, 0 FAIL | 17.3s |
| `search-discovery` | M3B：真实 Chromium 下术语别名召回/精确标题不退化/系列路线实验室入口真实跳转/索引失败降级/XSS/键盘/移动端/耗时 | PASS | 73/73 PASS, 0 FAIL | 21.4s |
| `search-best-match` | M3C-1：真实 Chromium 下最佳匹配（七类候选/置信度/去重/数量守恒/展开折叠/筛选排序/键盘竞态/移动深色XSS/降级/离线SW） | PASS | 47/47 PASS, 0 FAIL | 53.0s |
| `learning-connections` | M3C-2：文章/论文/实验室/路线双向学习导航（显式引用/去重数量/按需展开/深链键盘/动态删除/搜索切换/索引故障/移动深色XSS/SW） | PASS | — | 29.7s |
| `learning-progress` | M3C-3：个人学习进度与继续学习闭环（路线/阶段进度计算去重、确定性续学与有效续读、只读快照与完整性降级、跨标签/导入同步、异步乱序/快速路由、移动深色与知识中心联动） | PASS | 96/96 PASS, 0 FAIL | 30.5s |
| `reading-experience` | B8D1：真实 Chromium 下目录/进度/复制/移动端/动态高度/深链与 SW | PASS | 47/47 PASS, 0 FAIL | 20.8s |
| `image-lightbox` | B8D2A：真实 Chromium 下图片放大 / 焦点 / 滚动锁定 / 移动端 / SW | PASS | 34/34 PASS, 0 FAIL | 14.5s |
| `ui-refresh` | B8D3：全站 UI 2.0（页面渲染/导航/双主题/五档视口/长文本/键盘/目录与灯箱/编辑器/静态笔记） | PASS | 59/59 PASS, 0 FAIL | 32.5s |
| `performance-accessibility` | B8D4：性能与无障碍（chips aria-pressed/编辑器与搜索框可访问名称/浅色高亮对比度/键盘与 skip link/触控目标/六档视口+缩放+横屏/路由循环资源清理/passive 滚动/回归冒烟） | PASS | 59/59 PASS, 0 FAIL | 53.2s |
| `knowledge-center` | B9A1：知识中心（收藏/待读/历史/继续阅读/导出/降级/移动端/键盘） | PASS | — | 29.5s |
| `related-content` | B9B1：相关推荐算法（标签区分度/显式关联/系列/分类/技术栈/标题/稳定排序/去重/无效链接） | PASS | — | 0.1s |
| `related-reading` | B9B1：相关阅读（文章与课程页渲染/理由/跳转/知识管理按钮/快速切换/降级/移动端/深色/离线） | PASS | — | 5.8s |
| `project-detail` | B9D：项目作品集（6 个详情/列表跳转/刷新前进后退/无效 ID/可选字段/示例标记/外链过滤/转义/视口/知识库联动/推荐联动/离线） | PASS | — | 14.8s |
| `knowledge-import` | B9A2：分类/批量事务/显式已读未读/导出完整性/安全导入与替换（55 项，无浏览器） | PASS | — | 0.1s |
| `knowledge-management` | B9A2：分类筛选与迁移/批量范围/导入预览与校验/真实 IDB v1→v2 迁移/双标签同步/移动端深色/离线 | PASS | — | 20.3s |
| `learning-stats` | B9E：学习统计口径（去重/已浏览/完成率分母/多方向/分类/规模/输入不可变/不支持项） | PASS | — | 0.1s |
| `learning-analytics` | B9E：统计页（空库/指标一致/分布与方向/指标跳转/自动刷新/多标签/导入/三档视口/降级/未来版本/离线） | PASS | — | 20.0s |
| `personalized-home` | B9F：首页个人模块（无数据/组合顺序/偏好读写与损坏/隐藏恢复/失效内容/失败降级/搜索交替） | PASS | — | 7.1s |
| `home-experience` | B9F：首页验收（模块顺序/继续阅读恢复/搜索交替/键盘焦点/多标签/快速路由/视口主题/降级/离线/三引擎） | PASS | — | 22.7s |
| `robot-math` | B9C1A：2R 运动学数学（FK/IK 回代/双分支/内外边界/奇异/非法输入/精度/连续性） | PASS | 50/50 PASS, 0 FAIL | 0.0s |
| `robot-kinematics` | B9C1A：机器人演示验收（数值一致/拖动/分支/边界奇异/390px 触摸/深色/键盘无障碍/离线/三引擎） | PASS | — | 12.4s |
| `pid-math` | B9C1B：PID 离散仿真数学（对象解析对照/零输入/P/PI/PID/饱和与抗饱和/dt 收敛/指标定义/非法输入/确定性） | PASS | — | 0.1s |
| `pid-control` | B9C1B：PID 实验室验收（数值一致/参数与模式/饱和可视化/抗饱和对比/390px/深色/键盘无障碍/离线/三引擎） | PASS | — | 14.0s |
| `oee-math` | B9C1C：OEE 数学与数据口径（统一口径/多穴/单位换算/损失守恒/边界与异常/Performance>100%/A-B 对比与假设投影/确定性） | PASS | — | 0.0s |
| `oee-analysis` | B9C1C：OEE 实验室验收（数值一致/示例切换/多穴/A-B 对比/异常提示/390px/深色/键盘无障碍/离线/三引擎） | PASS | — | 12.7s |
| `spc-math` | B9C2A：SPC 数学与统计口径（解析定位/描述统计/移动极差/I-MR 界限/四条规则边界/冻结基线/能力指数/负 Cpk/零波动/顺序影响/抽样分离/数值稳定/5000 样本） | PASS | — | 0.1s |
| `spc-analysis` | B9C2A：SPC 实验室验收（数值一致/粘贴与校验/示例切换/理论模式/基线冻结/异常定位/390-768-1440/深色/键盘无障碍/离线/降级/快速路由/三引擎） | PASS | — | 19.0s |
| `kalman-math` | B9C2B：卡尔曼数学（标量首步手算/多步/Q=0/R 有效性/无测量传播/矩阵预测/Joseph/PSD/联合与顺序一致/噪声与失配/初始协方差/缺失/确定性/非法输入/RMSE 口径） | PASS | — | 0.0s |
| `kalman-filter` | B9C2B：卡尔曼实验室验收（数值一致/预测更新分离/播放暂停重置/参数与场景/传感器开关/390-768-1440/深色/键盘/离线/降级/快速路由/三引擎） | PASS | — | 16.5s |
| `path-planning-math` | B9C2C：路径规划数学（代价定义/穿角规则/四八邻域/Dijkstra 手算/A* 启发适用性/可采纳与一致/过期条目/回放自洽/BFS 与 Bellman-Ford 独立验证/浮点比较） | PASS | — | 0.1s |
| `path-planning` | B9C2C：路径规划实验室验收（路由互链/地图编辑/起终点/权重/算法切换/结果更新/单步与播放/失效/不可达/非法参数/快速路由/脚本降级/390-768-1440/深色/键盘/离线/三引擎） | PASS | — | 20.5s |
| `motion-profile-math` | B9C2D：梯形与七段 S 曲线数学（三段/二段/七段/六段/五段/四段/零位移退化、边界连续性、约束满足、反向位移、未修正终点残差、非法输入） | PASS | — | 0.1s |
| `motion-profile` | B9C2D：运动轨迹规划实验室验收（路由互链/五类工况/参数计算/显示切换/播放单步归零与时间游标/非法输入/390-768-1440/深色/键盘/离线/降级/快速路由/三引擎） | PASS | — | 8.2s |
| `agv-scheduling-math` | B9C2E：AGV/RGV 离散事件仿真数学（独立手算/资源守恒/故障恢复/事件边界/三策略/公平对照/统计守恒/50组随机/长期回收） | PASS | — | 0.4s |
| `agv-scheduling` | B9C2E：AGV/RGV 调度实验室验收（路由互链/5场景/3策略/参数重算/非法失效/故障与站台等待/回放控制/390-768-1440/深色/键盘/离线/双脚本降级/三引擎） | PASS | — | 5.4s |
| `hand-eye-calibration-math` | B9C2F：手眼标定数学（独立手算刚体变换/Eye-in-Hand/Eye-to-Hand 输出方向/退化与病态/数值边界/噪声性质/独立验证/200次随机） | PASS | 64/64 PASS, 0 FAIL | 0.2s |
| `hand-eye-calibration` | B9C2F：手眼标定实验室验收（路由互链/两种配置/6场景/参数与非法失效/矩阵与误差/逐位姿/三维视角/390-768-1440/深色/键盘/离线/双脚本降级/三引擎） | PASS | — | 6.4s |
| `content-links` | B9B2：引用契约与构建索引（JS/Python 共享 fixture/marked 扩展安全/确定性两次构建/--check/--dry-run/--sync/诊断/自环循环去重） | PASS | — | 7.4s |
| `knowledge-graph` | B9B2：图谱纯计算（节点去重/有向显式边/三类关系区分/孤立/筛选搜索/一跳/示例标记/确定性/合成500与1000节点扩展） | PASS | — | 1.2s |
| `graph-experience` | B9B2：图谱与反向链接浏览器验收（WikiLink 渲染/未解析/反向链接/筛选搜索/缩放平移/键盘列表/390px/深色/离线/降级/快速路由/三引擎） | PASS | — | 18.5s |
| `robot-learning-content` | Content-R3：系列正文、论文引用与新增论文覆盖、桌面/移动渲染、深链、推荐和搜索 | PASS | 65/65 PASS, 0 FAIL | 3.9s |
| `robot-motion-control-content` | Content-R4：系列正文、30 篇新增论文深链、案例实际运行与复现、桌面/移动渲染、推荐和搜索 | PASS | 61/61 PASS, 0 FAIL | 5.9s |
| `robot-software-simulation-content` | Content-R5：系列正文、30 篇新增论文深链、六场景案例实际运行与复现、桌面/移动渲染、推荐和搜索 | PASS | 64/64 PASS, 0 FAIL | 4.0s |
| `industrial-robotics-manufacturing-content` | Content-R6：系列正文与顺序、30 篇新增论文深链、六工况联合仿真实际运行与复现、可靠性断言、桌面/移动渲染、推荐和搜索 | PASS | 71/71 PASS, 0 FAIL | 46.2s |
| `wikilink-version-consistency` | M2C-R：WikiLink 解析优先级、D1 旧 POSTS+旧图谱+新正文、D2 离线转在线、D3 刷新守卫、索引失败、全站 90 篇实际渲染与静态页链接审计 | PASS | 17/17 PASS, 0 FAIL | 71.9s |
| `tech-navigation` | M3A：技术导航（R1–R6 六系列 / 三条学习路线 / 动态增删文章 / 排序与论文案例入口 / 进度只读 / 旧 hash 与静态页兼容 / 桌面移动无溢出 / SW 降级） | PASS | 75/75 PASS, 0 FAIL | 7.7s |
| `static-posts-seo` | M2B：全站静态文章 SEO（54 页 HTTP/正文/canonical/JSON-LD/资源/双视口布局/hash 深链/维护反例/幂等/SW 离线） | PASS | 60/60 PASS, 0 FAIL | 93.8s |

## Top 10 最慢套件

| # | 用例 | 类型 | 耗时 |
| --- | --- | --- | --- |
| 1 | `static-posts-seo` | browser | 93.8s |
| 2 | `sw-consistency` | browser | 84.8s |
| 3 | `wikilink-version-consistency` | browser | 71.9s |
| 4 | `performance-accessibility` | browser | 53.2s |
| 5 | `search-best-match` | browser | 53.0s |
| 6 | `industrial-robotics-manufacturing-content` | browser | 46.2s |
| 7 | `papers-deeplink` | browser | 43.9s |
| 8 | `test34` | python | 39.4s |
| 9 | `test33` | python | 33.2s |
| 10 | `ui-refresh` | browser | 32.5s |

