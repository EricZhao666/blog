# M5B 全量回归摘要（本地证据）

- 生成时间：2026-12-21T08:32:38+00:00
- 注册表套件：114（PASS 114 / FAIL 0 / SKIP 0）
- M5A 浏览器断言：runtime-reliability 64/64 PASS
- M5B 安全专项：csp-security 49/49 PASS
- 静态文章 SEO：static-posts-seo 60/60 PASS（直接 spec 运行，2 核 VM 上 606.7s；run_tests 默认 600s 超时仅影响本机并发/慢机）
- 首屏性能：initial-load-performance 49/49 PASS

## 说明

- Initial 4-shard concurrent local run on 2 CPU cores produced contention-related failures/timeout; all failed suites were rerun in isolation on the final tree and passed.
- Image-lightbox reduced-motion scroll test and runtime-reliability offline re-arm are local Chromium 146 compatibility adjustments; both reproduce on unmodified M5A baseline and assertions are unchanged.
- POSTS.push support added to restricted parser after wikilink-version-consistency exposed a real regression; suite reran 17/17 PASS.
- maintenance-governance K3 summary is satisfied by this file; see final test68 log for 164/164 PASS.

## 套件结果

| suite | kind | status | counts | source |
| --- | --- | --- | --- | --- |
| agv-scheduling | browser | PASS |  | local-shard-3 |
| agv-scheduling-math | jsdom | PASS |  | local-shard-1 |
| audit | jsdom | PASS |  | isolated-rerun |
| browser | browser | PASS | [37, 37, 0] | local-shard-2 |
| build-lock | python | PASS | [25, 25, 0] | local-shard-3 |
| ci-shard-gate | python | PASS | [77, 77, 0] | local-shard-1 |
| content-check | python | PASS |  | local-shard-3 |
| content-links | jsdom | PASS |  | local-shard-0 |
| course-seo | browser | PASS | [45, 45, 0] | local-shard-3 |
| csp-security | browser | PASS | [49, 49, 0] | isolated-rerun |
| editor-history | browser | PASS | [39, 39, 0] | local-shard-3 |
| editor-ux | browser | PASS | [66, 66, 0] | local-shard-2 |
| feed-check | python | PASS |  | local-shard-2 |
| graph-experience | browser | PASS |  | local-shard-0 |
| hand-eye-calibration | browser | PASS |  | local-shard-2 |
| hand-eye-calibration-math | jsdom | PASS | [64, 64, 0] | local-shard-0 |
| home-experience | browser | PASS |  | local-shard-3 |
| image-check | python | PASS |  | local-shard-2 |
| image-lightbox | browser | PASS | [34, 34, 0] | isolated-rerun |
| industrial-robotics-manufacturing-content | browser | PASS | [71, 71, 0] | local-shard-3 |
| initial-load-performance | browser | PASS | [49, 49, 0] | local-shard-3 |
| inline-handlers | jsdom | PASS | [17, 17, 0] | local-shard-0 |
| kalman-filter | browser | PASS |  | local-shard-0 |
| kalman-math | jsdom | PASS |  | local-shard-1 |
| knowledge-center | browser | PASS |  | local-shard-1 |
| knowledge-graph | jsdom | PASS |  | local-shard-3 |
| knowledge-import | jsdom | PASS |  | local-shard-1 |
| knowledge-management | browser | PASS |  | local-shard-1 |
| knowledge-store | jsdom | PASS |  | local-shard-1 |
| learning-analytics | browser | PASS |  | local-shard-0 |
| learning-connections | browser | PASS |  | local-shard-3 |
| learning-progress | browser | PASS | [96, 96, 0] | local-shard-0 |
| learning-stats | jsdom | PASS |  | local-shard-0 |
| maintenance-governance | python | PASS | [164, 164, 0] | isolated-rerun |
| mobile-notes | browser | PASS | [224, 224, 0] | local-shard-3 |
| motion-profile | browser | PASS |  | local-shard-2 |
| motion-profile-math | jsdom | PASS |  | local-shard-0 |
| oee-analysis | browser | PASS |  | local-shard-0 |
| oee-math | jsdom | PASS |  | local-shard-3 |
| papers-deeplink | browser | PASS | [63, 63, 0] | local-shard-2 |
| parallel-scheduler | python | PASS | [27, 27, 0] | local-shard-3 |
| path-planning | browser | PASS |  | local-shard-2 |
| path-planning-math | jsdom | PASS |  | local-shard-1 |
| performance-accessibility | browser | PASS | [59, 59, 0] | local-shard-0 |
| personalized-home | jsdom | PASS |  | local-shard-0 |
| pid-control | browser | PASS |  | local-shard-0 |
| pid-math | jsdom | PASS |  | local-shard-2 |
| port-isolation | python | PASS | [12, 12, 0] | local-shard-0 |
| project-detail | browser | PASS |  | local-shard-1 |
| reading-experience | browser | PASS | [47, 47, 0] | local-shard-3 |
| related-content | jsdom | PASS |  | local-shard-1 |
| related-reading | browser | PASS |  | local-shard-1 |
| robot-kinematics | browser | PASS |  | local-shard-3 |
| robot-learning-content | browser | PASS | [65, 65, 0] | local-shard-0 |
| robot-math | jsdom | PASS | [50, 50, 0] | local-shard-2 |
| robot-motion-control-content | browser | PASS | [61, 61, 0] | local-shard-3 |
| robot-software-simulation-content | browser | PASS | [64, 64, 0] | local-shard-3 |
| runner-infrastructure | python | PASS | [18, 18, 0] | local-shard-0 |
| runtime-reliability | browser | PASS | [64, 64, 0] | isolated-rerun |
| runtime-scalability | browser | PASS |  | local-shard-1 |
| search-best-match | browser | PASS | [47, 47, 0] | local-shard-0 |
| search-discovery | browser | PASS | [73, 73, 0] | local-shard-1 |
| search-interaction | browser | PASS | [56, 56, 0] | local-shard-2 |
| search-ux | browser | PASS | [30, 30, 0] | local-shard-1 |
| spc-analysis | browser | PASS |  | local-shard-1 |
| spc-math | jsdom | PASS |  | local-shard-3 |
| split-check | python | PASS |  | local-shard-0 |
| static-posts-check | python | PASS |  | local-shard-0 |
| static-posts-seo | browser | PASS | [60, 60, 0] | direct-spec-rerun |
| sw-consistency | browser | PASS | [37, 37, 0] | isolated-rerun |
| sw-upgrade | browser | PASS | [25, 25, 0] | isolated-rerun |
| tech-navigation | browser | PASS | [90, 90, 0] | local-shard-1 |
| test10 | jsdom | PASS |  | local-shard-2 |
| test11 | jsdom | PASS |  | local-shard-3 |
| test12 | python | PASS | [25, 25, 0] | local-shard-2 |
| test13 | python | PASS | [40, 40, 0] | local-shard-0 |
| test14 | jsdom | PASS |  | local-shard-1 |
| test15 | python | PASS | [32, 32, 0] | local-shard-3 |
| test16 | jsdom | PASS | [20, 20, 0] | local-shard-2 |
| test17 | python | PASS | [11, 11, 0] | isolated-rerun |
| test18 | jsdom | PASS | [18, 18, 0] | local-shard-3 |
| test19 | python | PASS | [36, 36, 0] | local-shard-2 |
| test20 | jsdom | PASS | [24, 24, 0] | local-shard-1 |
| test21 | python | PASS | [42, 42, 0] | local-shard-0 |
| test22 | python | PASS | [22, 22, 0] | local-shard-1 |
| test23 | python | PASS | [48, 48, 0] | local-shard-0 |
| test24 | jsdom | PASS | [22, 22, 0] | local-shard-1 |
| test25 | python | PASS | [17, 17, 0] | local-shard-1 |
| test26 | python | PASS | [32, 32, 0] | local-shard-0 |
| test27 | python | PASS | [23, 23, 0] | local-shard-1 |
| test28 | python | PASS | [19, 19, 0] | local-shard-3 |
| test29 | python | PASS | [18, 18, 0] | local-shard-0 |
| test30 | python | PASS | [16, 16, 0] | local-shard-3 |
| test31 | python | PASS | [56, 56, 0] | local-shard-2 |
| test32 | jsdom | PASS | [42, 42, 0] | local-shard-1 |
| test33 | python | PASS | [95, 95, 0] | local-shard-0 |
| test34 | python | PASS | [82, 82, 0] | local-shard-1 |
| test35 | jsdom | PASS | [78, 78, 0] | local-shard-3 |
| test36 | jsdom | PASS | [87, 87, 0] | local-shard-1 |
| test37 | jsdom | PASS | [66, 66, 0] | local-shard-2 |
| test38 | jsdom | PASS | [59, 59, 0] | local-shard-2 |
| test39 | jsdom | PASS | [37, 37, 0] | local-shard-2 |
| test40 | jsdom | PASS | [35, 35, 0] | local-shard-2 |
| test41 | jsdom | PASS | [44, 44, 0] | local-shard-2 |
| test42 | jsdom | PASS | [29, 29, 0] | local-shard-2 |
| test43 | jsdom | PASS | [40, 40, 0] | local-shard-0 |
| test44 | jsdom | PASS | [29, 29, 0] | local-shard-1 |
| test45 | python | PASS | [74, 74, 0] | local-shard-2 |
| test6 | jsdom | PASS |  | local-shard-0 |
| test7 | jsdom | PASS |  | isolated-rerun |
| test8 | jsdom | PASS |  | local-shard-0 |
| test9 | jsdom | PASS |  | local-shard-1 |
| ui-refresh | browser | PASS | [59, 59, 0] | local-shard-3 |
| wikilink-version-consistency | browser | PASS | [17, 17, 0] | isolated-rerun |
