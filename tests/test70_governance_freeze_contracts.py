#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Governance-Q1: Adversarial fault-injection & positive evolution verification (G1-G15).

Proves that decoupling immutable historical evidence (L1/L2) from evolving repository
contracts (L3/L4) NEVER lowers protection strength while unblocking legitimate evolution.

Negative scenarios (must be REJECTED):
  G1  Delete an existing legacy formal test from scripts/run_tests.py.
  G2  Delete a legacy test and add an unrelated test keeping total count unchanged.
  G3  Keep test name but replace its file with a no-op stub or invalid entry.
  G4  Make R11 recompute fail while trying to swallow its non-zero exit code.
  G5  Flip 1 byte in a frozen historical CSV (alarm_events_1hz.csv).
  G6  Modify frozen historical threshold or test seed.
  G7  Tamper historical M5C artifact-manifest.json policySha256.
  G8  Inject unauthorized production publish resource (into artifact or policy).
  G9  Broaden publish allowlist with unsafe wildcard (* or .*).
  G10 Modify live publish policy then attempt to verify/publish with old manifest.

Positive scenarios (must PASS):
  G11 Add 2 valid formal tests (117 -> 119 / N -> N+2) with full 4-shard coverage.
  G12 Add authorized, dependency-closed math rendering assets to live policy.
  G13 Modify shared scripts/run_tests.py while preserving all 117 legacy contracts.
  G14 Normally modify frontend rendering modules (js/app.js, css/style.css) within budget.
  G15 Keep historical M5C receipt byte-identical while legitimately upgrading live policy.

All mutations run strictly inside temporary isolated copies; the real repository and all
historical evidence files are never modified.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS_DIR = ROOT / "scripts"
R11_CASE_DIR = ROOT / "docs" / "content" / "robotics-r11" / "case"
for p in (str(SCRIPTS_DIR), str(R11_CASE_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

import governance_contracts as gov  # noqa: E402
import pages_publish_artifact as ppa  # noqa: E402
import resource_budget as rb  # noqa: E402
import verify_recompute as vr  # noqa: E402

PASS = 0
FAIL = 0
FAILURES = []


def check(name: str, cond: bool, extra="") -> None:
    global PASS, FAIL
    if cond:
        PASS += 1
        print(f"PASS {name}")
    else:
        FAIL += 1
        FAILURES.append(name)
        print(f"FAIL {name}" + (f" :: {extra}" if extra else ""))


def _copy_rel(src_root: Path, dst_root: Path, rel: str) -> None:
    src = src_root / rel
    dst = dst_root / rel
    if src.is_dir():
        shutil.copytree(src, dst, dirs_exist_ok=True)
    elif src.is_file():
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)


def _build_light_workspace(base: Path) -> Path:
    """Create a fast isolated workspace containing governance scripts, tests, and R11/M5C metadata."""
    iso = base / "light_iso"
    iso.mkdir(parents=True, exist_ok=True)
    for rel in (
        "scripts",
        "tests",
        "gen_feed.py",
        "docs/maintenance/governance-q1",
        "docs/maintenance/m4a1-test-parallel/performance/full-serial.json",
        "docs/maintenance/m5c-publishing/artifact-manifest.json",
        "docs/maintenance/m5c-publishing/artifact-determinism.json",
        "docs/maintenance/m5c-publishing/policy-snapshot-m5c.json",
        "docs/content/robotics-r11",
    ):
        if (ROOT / rel).exists():
            _copy_rel(ROOT, iso, rel)
    return iso


def _build_publish_workspace(base: Path) -> Path:
    """Create an isolated workspace capable of full live Pages artifact build & resource budget checks."""
    iso = base / "pub_iso"
    iso.mkdir(parents=True, exist_ok=True)
    for rel in (
        ".nojekyll",
        "404.html",
        "feed.xml",
        "index.html",
        "manifest.json",
        "robots.txt",
        "sitemap.xml",
        "sw.js",
        "css",
        "icons",
        "js",
        "vendor",
        "data",
        "posts",
        "notes",
        "scripts",
        "docs/maintenance/m4c-governance/sw-baseline.json",
        "docs/maintenance/m4c-governance/resource-baseline.json",
        "docs/maintenance/m5c-publishing/artifact-manifest.json",
        "docs/maintenance/m5c-publishing/artifact-determinism.json",
        "docs/maintenance/m5c-publishing/policy-snapshot-m5c.json",
        "docs/content/robotics-r11",
    ):
        if (ROOT / rel).exists():
            _copy_rel(ROOT, iso, rel)
    return iso


def _backup(iso: Path, rels):
    return {rel: (iso / rel).read_bytes() for rel in rels}


def _restore(iso: Path, saved, extra_remove=()):
    for rel, raw in saved.items():
        p = iso / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(raw)
    for rel in extra_remove:
        p = iso / rel
        if p.is_dir():
            shutil.rmtree(p, ignore_errors=True)
        elif p.exists():
            p.unlink()


def main() -> int:
    # 0. Sanity: live repository baseline passes all governance contracts before fault injection
    base_rt = gov.verify_run_tests_contract(ROOT)
    base_t68 = gov.verify_test68_r11_contract(ROOT)
    base_r11 = gov.verify_r11_l1_l2_freeze(ROOT)
    base_m5c_h = gov.verify_historical_m5c_evidence(ROOT)
    base_m5c_l = gov.verify_live_publish_policy(ROOT, build_artifact_check=True)
    check(
        "G0 真实仓库基线五项治理契约全部通过",
        all(r["ok"] for r in (base_rt, base_t68, base_r11, base_m5c_h, base_m5c_l)),
        {
            "rt": base_rt.get("errors"),
            "t68": base_t68.get("errors"),
            "r11": base_r11.get("errors"),
            "m5c_hist": base_m5c_h.get("errors"),
            "m5c_live": base_m5c_l.get("errors"),
        },
    )

    tmp_root = Path(tempfile.mkdtemp(prefix="gov-q1-fault-"))
    try:
        light = _build_light_workspace(tmp_root)
        pub = _build_publish_workspace(tmp_root)

        # ------------------------------------------------------------------
        # G1: Delete an existing legacy formal test
        # ------------------------------------------------------------------
        saved = _backup(light, ["scripts/run_tests.py"])
        try:
            rt_txt = saved["scripts/run_tests.py"].decode("utf-8")
            mut_txt = re.sub(
                r"\s*\{'name':\s*'test6'[^\n]*\},\n",
                "\n",
                rt_txt,
                count=1,
            )
            assert mut_txt != rt_txt
            (light / "scripts/run_tests.py").write_text(mut_txt, encoding="utf-8", newline="\n")
            res = gov.verify_run_tests_contract(light)
            check(
                "G1 删除既有正式测试 test6 被治理门禁拒绝",
                (not res["ok"]) and (not res["checks"].get("all_117_legacy_suite_identities_preserved")),
                res.get("errors"),
            )
        finally:
            _restore(light, saved)

        # ------------------------------------------------------------------
        # G2: Delete legacy test AND add unrelated test keeping total unchanged
        # ------------------------------------------------------------------
        saved = _backup(light, ["scripts/run_tests.py"])
        dummy_rel = "tests/test_g2_unrelated_dummy.py"
        try:
            (light / dummy_rel).write_text(
                "#!/usr/bin/env python3\n"
                "import sys\n"
                "def check_dummy(x):\n"
                "    if x != 1:\n"
                "        raise AssertionError('bad')\n"
                "    assert x == 1\n"
                "    return 0\n"
                "if __name__ == '__main__':\n"
                "    sys.exit(check_dummy(1))\n",
                encoding="utf-8",
                newline="\n",
            )
            rt_txt = saved["scripts/run_tests.py"].decode("utf-8")
            mut_txt = re.sub(
                r"\{'name':\s*'test6'[^\n]*\},",
                "{'name': 'g2-unrelated-replacement', 'file': '%s', 'kind': 'python', 'desc': 'fake replacement'}," % dummy_rel,
                rt_txt,
                count=1,
            )
            mut_txt = mut_txt.replace("'test6'", "'g2-unrelated-replacement'")
            (light / "scripts/run_tests.py").write_text(mut_txt, encoding="utf-8", newline="\n")
            res = gov.verify_run_tests_contract(light)
            check(
                "G2 删除旧测试并新增无关测试保持总数不变仍被拒绝",
                (not res["ok"])
                and res.get("suiteCount") == base_rt["suiteCount"]
                and (not res["checks"].get("all_117_legacy_suite_identities_preserved")),
                (res.get("suiteCount"), res.get("errors")),
            )
        finally:
            _restore(light, saved, extra_remove=[dummy_rel])

        # ------------------------------------------------------------------
        # G3: Keep test name but replace with empty/stub file or invalid entry
        # ------------------------------------------------------------------
        saved = _backup(light, ["tests/test12.py", "scripts/run_tests.py"])
        try:
            # 3a: replace real test12.py with trivial no-op stub
            (light / "tests/test12.py").write_text("print('PASS')\n", encoding="utf-8", newline="\n")
            res_stub = gov.verify_run_tests_contract(light)

            # 3b: restore file, mutate registered entry to nonexistent file
            _restore(light, saved)
            rt_txt = saved["scripts/run_tests.py"].decode("utf-8")
            mut_txt = rt_txt.replace("'tests/test12.py'", "'tests/nonexistent_test12.py'", 1)
            (light / "scripts/run_tests.py").write_text(mut_txt, encoding="utf-8", newline="\n")
            res_inv = gov.verify_run_tests_contract(light)

            check(
                "G3 保留测试名称但替换为空测试或无效入口均被拒绝",
                (not res_stub["ok"])
                and (not res_stub["checks"].get("all_registered_suite_files_valid_and_non_stub"))
                and (not res_inv["ok"])
                and (not res_inv["checks"].get("all_117_legacy_suite_identities_preserved")),
                (res_stub.get("errors"), res_inv.get("errors")),
            )
        finally:
            _restore(light, saved)

        # ------------------------------------------------------------------
        # G4: Make R11 independent recompute fail while trying to swallow exit code
        # ------------------------------------------------------------------
        saved = _backup(light, ["tests/test68_maintenance_governance.py"])
        fake_recompute = tmp_root / "fake_fail_verify_recompute.py"
        try:
            # 4a: AST contract detects swallowing returncode == 0 in test68
            t68_txt = saved["tests/test68_maintenance_governance.py"].decode("utf-8")
            mut_t68 = t68_txt.replace(
                "return pr.returncode == 0 and all(f in out for f in expect_fragments)",
                "return True or all(f in out for f in expect_fragments)",
                1,
            )
            assert mut_t68 != t68_txt
            (light / "tests/test68_maintenance_governance.py").write_text(mut_t68, encoding="utf-8", newline="\n")
            res_ast = gov.verify_test68_r11_contract(light)

            # 4b: Behavioral check: failing verify_recompute returning exit 1 (even with spoofed stdout)
            fake_recompute.write_text(
                "import sys\n"
                "print('CASE_R11_R1_VERIFY: PASS')\n"
                "print('exact_json_recompute_match')\n"
                "sys.exit(1)\n",
                encoding="utf-8",
                newline="\n",
            )
            pr = subprocess.run(
                [sys.executable, str(fake_recompute)],
                capture_output=True,
                text=True,
                encoding="utf-8",
            )
            out = (pr.stdout or "") + "\n" + (pr.stderr or "")
            strict_subproc_ok = pr.returncode == 0 and all(
                f in out for f in ["CASE_R11_R1_VERIFY: PASS", "exact_json_recompute_match"]
            )
            check(
                "G4 R11 独立复算失败并企图吞掉退出码被静态契约与退出码校验双重拒绝",
                (not res_ast["ok"])
                and (not res_ast["checks"].get("run_case_subproc_enforces_returncode_zero_and_markers"))
                and (not strict_subproc_ok),
                (res_ast.get("errors"), pr.returncode),
            )
        finally:
            _restore(light, saved)

        # ------------------------------------------------------------------
        # G5: Flip 1 byte in frozen historical CSV
        # ------------------------------------------------------------------
        csv_rel = "docs/content/robotics-r11/case/alarm_events_1hz.csv"
        saved = _backup(light, [csv_rel])
        try:
            raw = bytearray(saved[csv_rel])
            raw[-2] = ord("9") if raw[-2] != ord("9") else ord("8")
            (light / csv_rel).write_bytes(bytes(raw))
            res_freeze = gov.verify_r11_l1_l2_freeze(light)
            check(
                "G5 修改历史冻结 CSV 单个字节被 L1 SHA-256 门禁拒绝",
                (not res_freeze["ok"]) and (res_freeze["checks"].get(csv_rel) is False),
                res_freeze.get("errors"),
            )
        finally:
            _restore(light, saved)

        # ------------------------------------------------------------------
        # G6: Modify historical experimental threshold or seed
        # ------------------------------------------------------------------
        sum_rel = "docs/content/robotics-r11/case/results_summary.json"
        sim_rel = "docs/content/robotics-r11/case/simulate_lubrication_diagnosis.py"
        saved = _backup(light, [sum_rel, sim_rel])
        try:
            # 6a: mutate persist_duration_s in frozen results_summary.json
            d = json.loads(saved[sum_rel].decode("utf-8"))
            d["frozenThresholds1Hz"]["persist_duration_s"] = 2.5
            (light / sum_rel).write_text(json.dumps(d, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            res_th = gov.verify_r11_l1_l2_freeze(light)

            # 6b: restore summary, mutate test seed in frozen simulation script
            _restore(light, saved)
            sim_txt = saved[sim_rel].decode("utf-8")
            assert "30001" in sim_txt
            (light / sim_rel).write_text(sim_txt.replace("30001", "30099", 1), encoding="utf-8", newline="\n")
            res_seed = gov.verify_r11_l1_l2_freeze(light)

            check(
                "G6 修改历史实验阈值或测试种子被 L1/L2 冻结门禁拒绝",
                (not res_th["ok"])
                and (res_th["checks"].get(sum_rel) is False)
                and (not res_seed["ok"])
                and (res_seed["checks"].get(sim_rel) is False),
                (res_th.get("errors"), res_seed.get("errors")),
            )
        finally:
            _restore(light, saved)

        # ------------------------------------------------------------------
        # G7: Tamper historical M5C publish manifest policySha256
        # ------------------------------------------------------------------
        mf_rel = "docs/maintenance/m5c-publishing/artifact-manifest.json"
        saved = _backup(light, [mf_rel])
        try:
            mf = json.loads(saved[mf_rel].decode("utf-8"))
            old_sha = mf["policySha256"]
            mf["policySha256"] = ("0" if old_sha[0] != "0" else "1") + old_sha[1:]
            (light / mf_rel).write_text(json.dumps(mf, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            res_hist = gov.verify_historical_m5c_evidence(light)
            check(
                "G7 篡改历史发布 manifest 的 policySha256 被 L1 历史校验拒绝",
                (not res_hist["ok"])
                and (res_hist["checks"].get("historical_manifest_policy_sha256_matches_historical_policy") is False),
                res_hist.get("errors"),
            )
        finally:
            _restore(light, saved)

        # ------------------------------------------------------------------
        # G8: Add unauthorized production publish resource
        # ------------------------------------------------------------------
        saved = _backup(pub, ["scripts/pages_publish_policy.json"])
        extra_artifact_dir = tmp_root / "g8_site"
        try:
            # 8a: Drop unauthorized file directly into built artifact directory
            fresh_mf = ppa.build_artifact(str(pub), str(extra_artifact_dir))
            (extra_artifact_dir / "unauthorized-leak.txt").write_text("leak\n", encoding="utf-8")
            res_dir = gov.verify_artifact_dir_against_policy(pub, extra_artifact_dir, fresh_mf)

            # 8b: Try to sneak a denied/out-of-prefix file into live policy
            pol = json.loads(saved["scripts/pages_publish_policy.json"].decode("utf-8"))
            pol["explicitFiles"].append({"path": "scripts/run_tests.py", "category": "runtime-js"})
            (pub / "scripts/pages_publish_policy.json").write_text(
                json.dumps(pol, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
            )
            res_pol = gov.verify_live_publish_policy(pub, build_artifact_check=False)
            ppa_rejected = False
            try:
                ppa.resolve_allowlist(str(pub), str(pub / "scripts/pages_publish_policy.json"))
            except ppa.ArtifactError:
                ppa_rejected = True

            check(
                "G8 新增未经授权的生产发布资源被产物校验与策略校验拒绝",
                (not res_dir["ok"]) and (not res_pol["ok"]) and ppa_rejected,
                (res_dir.get("errors"), res_pol.get("errors"), ppa_rejected),
            )
        finally:
            _restore(pub, saved)
            shutil.rmtree(extra_artifact_dir, ignore_errors=True)

        # ------------------------------------------------------------------
        # G9: Broaden publish allowlist to unsafe wildcard
        # ------------------------------------------------------------------
        saved = _backup(pub, ["scripts/pages_publish_policy.json"])
        try:
            # 9a: glob wildcard in explicitFiles
            pol = json.loads(saved["scripts/pages_publish_policy.json"].decode("utf-8"))
            pol["explicitFiles"].append({"path": "vendor/*", "category": "vendor"})
            (pub / "scripts/pages_publish_policy.json").write_text(
                json.dumps(pol, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
            )
            res_glob = gov.verify_live_publish_policy(pub, build_artifact_check=False)
            ppa_glob_rejected = False
            try:
                ppa.resolve_allowlist(str(pub), str(pub / "scripts/pages_publish_policy.json"))
            except ppa.ArtifactError:
                ppa_glob_rejected = True

            # 9b: regex wildcard broadening in generatedContent
            pol2 = json.loads(saved["scripts/pages_publish_policy.json"].decode("utf-8"))
            pol2["generatedContent"]["posts"]["pattern"] = "^posts/.*$"
            (pub / "scripts/pages_publish_policy.json").write_text(
                json.dumps(pol2, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
            )
            res_rx = gov.verify_live_publish_policy(pub, build_artifact_check=False)
            ppa_rx_rejected = False
            try:
                ppa.resolve_allowlist(str(pub), str(pub / "scripts/pages_publish_policy.json"))
            except ppa.ArtifactError:
                ppa_rx_rejected = True

            check(
                "G9 扩大发布白名单为不安全通配符（glob / .*）被治理门禁与构建器双重拒绝",
                (not res_glob["ok"]) and ppa_glob_rejected and (not res_rx["ok"]) and ppa_rx_rejected,
                (res_glob.get("errors"), res_rx.get("errors")),
            )
        finally:
            _restore(pub, saved)

        # ------------------------------------------------------------------
        # G10: Modify current policy then attempt current publish with old manifest
        # ------------------------------------------------------------------
        saved = _backup(pub, ["scripts/pages_publish_policy.json"])
        g10_old_site = tmp_root / "g10_old_site"
        g10_old_mf_path = tmp_root / "g10_old_manifest.json"
        new_asset_rel = "vendor/g10-demo-asset.js"
        try:
            ppa.build_artifact(str(pub), str(g10_old_site), manifest_out=str(g10_old_mf_path))
            (pub / new_asset_rel).write_text("// G10 authorized asset\n", encoding="utf-8", newline="\n")
            pol = json.loads(saved["scripts/pages_publish_policy.json"].decode("utf-8"))
            pol["explicitFiles"].append({"path": new_asset_rel, "category": "vendor"})
            (pub / "scripts/pages_publish_policy.json").write_text(
                json.dumps(pol, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
            )
            res_stale = gov.verify_live_publish_policy(
                pub,
                verify_manifest_path=g10_old_mf_path,
                build_artifact_check=True,
            )
            check(
                "G10 修改当前发布策略后使用旧 manifest 进行当前发布被拒绝",
                (not res_stale["ok"])
                and (res_stale["checks"].get("candidate_manifest_matches_live_policy_and_artifact") is False),
                res_stale.get("errors"),
            )
        finally:
            _restore(pub, saved, extra_remove=[new_asset_rel])
            shutil.rmtree(g10_old_site, ignore_errors=True)

        # ------------------------------------------------------------------
        # G11: Legitimately add 2 valid formal tests (117 -> 119 / N -> N+2)
        # ------------------------------------------------------------------
        saved = _backup(light, ["scripts/run_tests.py"])
        s1_rel = "tests/test_g11_extra_alpha.py"
        s2_rel = "tests/test_g11_extra_beta.js"
        try:
            (light / s1_rel).write_text(
                "#!/usr/bin/env python3\n"
                "import sys\n"
                "def run_checks():\n"
                "    values = [1, 2, 3]\n"
                "    assert sum(values) == 6\n"
                "    if len(values) != 3:\n"
                "        return 1\n"
                "    return 0\n"
                "if __name__ == '__main__':\n"
                "    sys.exit(run_checks())\n",
                encoding="utf-8",
                newline="\n",
            )
            (light / s2_rel).write_text(
                "const assert = require('assert');\n"
                "function verifyMathSample(x) {\n"
                "  if (typeof x !== 'number') throw new Error('expected number');\n"
                "  assert.strictEqual(x * 2, 42);\n"
                "}\n"
                "verifyMathSample(21);\n"
                "console.log('共 1 项，PASS 1，FAIL 0');\n",
                encoding="utf-8",
                newline="\n",
            )
            rt_txt = saved["scripts/run_tests.py"].decode("utf-8")
            marker = "\n]\n\nCOUNT_RE ="
            assert marker in rt_txt
            addition = (
                "\n    {'name': 'g11-extra-alpha', 'file': '%s', 'kind': 'python', 'desc': 'G11 valid alpha'},"
                "\n    {'name': 'g11-extra-beta', 'file': '%s', 'kind': 'jsdom', 'desc': 'G11 valid beta'},"
                % (s1_rel, s2_rel)
            )
            (light / "scripts/run_tests.py").write_text(
                rt_txt.replace(marker, addition + marker, 1), encoding="utf-8", newline="\n"
            )
            res_g11 = gov.verify_run_tests_contract(light)
            check(
                "G11 合法新增 2 套有效正式测试（保留 117 历史契约并自动进入四分片）通过",
                res_g11["ok"]
                and res_g11["suiteCount"] == base_rt["suiteCount"] + 2
                and sum(res_g11["shardCounts"]) == base_rt["suiteCount"] + 2
                and "g11-extra-alpha" in res_g11["newSuites"]
                and "g11-extra-beta" in res_g11["newSuites"],
                (res_g11.get("suiteCount"), res_g11.get("errors")),
            )
        finally:
            _restore(light, saved, extra_remove=[s1_rel, s2_rel])

        # ------------------------------------------------------------------
        # G12: Add authorized, dependency-closed math rendering assets
        # ------------------------------------------------------------------
        saved = _backup(pub, ["scripts/pages_publish_policy.json"])
        math_assets = [
            ("js/math-markdown-sim.js", "runtime-js", "// simulated math markdown tokenizer\n"),
            ("vendor/katex-sim/katex.min.js", "vendor", "// simulated katex runtime\n"),
            (
                "vendor/katex-sim/katex.min.css",
                "stylesheet",
                "@font-face{font-family:KaTeX_Main;src:url(fonts/KaTeX_Main-Regular.woff2) format('woff2')}\n",
            ),
            ("vendor/katex-sim/fonts/KaTeX_Main-Regular.woff2", "vendor-font", "wOF2-mock-font-bytes"),
        ]
        try:
            pol = json.loads(saved["scripts/pages_publish_policy.json"].decode("utf-8"))
            for rel, cat, content in math_assets:
                fp = pub / rel
                fp.parent.mkdir(parents=True, exist_ok=True)
                fp.write_text(content, encoding="utf-8", newline="\n")
                pol["explicitFiles"].append({"path": rel, "category": cat})
            (pub / "scripts/pages_publish_policy.json").write_text(
                json.dumps(pol, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
            )
            res_live_g12 = gov.verify_live_publish_policy(pub, build_artifact_check=True)
            res_hist_g12 = gov.verify_historical_m5c_evidence(pub)
            check(
                "G12 新增经授权且依赖闭合的数学渲染资源（含字体与 CSS url() 闭合）全部通过",
                res_live_g12["ok"]
                and res_hist_g12["ok"]
                and res_live_g12["explicitCount"] == base_m5c_l["explicitCount"] + len(math_assets),
                (res_live_g12.get("errors"), res_hist_g12.get("errors")),
            )
        finally:
            _restore(pub, saved, extra_remove=["js/math-markdown-sim.js", "vendor/katex-sim"])

        # ------------------------------------------------------------------
        # G13: Modify shared test runner while preserving 117 contracts
        # ------------------------------------------------------------------
        saved = _backup(light, ["scripts/run_tests.py"])
        try:
            rt_txt = saved["scripts/run_tests.py"].decode("utf-8")
            (light / "scripts/run_tests.py").write_text(
                rt_txt + "\n# G13 legitimate runner maintenance comment\n",
                encoding="utf-8",
                newline="\n",
            )
            new_sha = gov.sha256_file(light / "scripts/run_tests.py")
            res_rt_g13 = gov.verify_run_tests_contract(light)
            res_vr_g13 = vr.check_frozen_history_integrity(light)
            check(
                "G13 修改共享测试入口但保留 117 历史契约（SHA 已变化）通过",
                new_sha != gov.HISTORICAL_R11_RUN_TESTS_SHA256
                and res_rt_g13["ok"]
                and res_vr_g13["ok"],
                (res_rt_g13.get("errors"), res_vr_g13.get("mismatches")),
            )
        finally:
            _restore(light, saved)

        # ------------------------------------------------------------------
        # G14: Normally modify frontend rendering module within 640 KB budget
        #      (with proper SW version + sw-baseline sync per M5A/M4C contract)
        # ------------------------------------------------------------------
        saved = _backup(pub, ["js/app.js", "css/style.css", "sw.js", "docs/maintenance/m4c-governance/sw-baseline.json"])
        try:
            app_txt = saved["js/app.js"].decode("utf-8")
            css_txt = saved["css/style.css"].decode("utf-8")
            sw_txt = saved["sw.js"].decode("utf-8")
            m_ver = re.search(r"const\s+CACHE_VERSION\s*=\s*'([^']+)'", sw_txt)
            assert m_ver is not None
            old_ver = m_ver.group(1)
            new_ver = "2026-12-29-99"
            (pub / "js/app.js").write_text(
                app_txt.replace(f"const APP_VERSION = '{old_ver}'", f"const APP_VERSION = '{new_ver}'", 1)
                + "\n// G14 benign rendering enhancement helper\nfunction __g14NoopRenderHook(x) { return x; }\n",
                encoding="utf-8",
                newline="\n",
            )
            (pub / "css/style.css").write_text(
                css_txt + "\n/* G14 benign style rule */\n.g14-math-scroll { overflow-x: auto; }\n",
                encoding="utf-8",
                newline="\n",
            )
            (pub / "sw.js").write_text(
                sw_txt.replace(f"const CACHE_VERSION = '{old_ver}'", f"const CACHE_VERSION = '{new_ver}'", 1),
                encoding="utf-8",
                newline="\n",
            )
            # Recompute sw-baseline.json in the isolated copy using official resource_budget helper
            st_pre = rb.compute_status(str(pub))
            sw_base = json.loads(saved["docs/maintenance/m4c-governance/sw-baseline.json"].decode("utf-8"))
            sw_base["cacheVersion"] = new_ver
            sw_base["assetDigest"] = st_pre["sw"]["assetDigest"]["digest"]
            (pub / "docs/maintenance/m4c-governance/sw-baseline.json").write_text(
                json.dumps(sw_base, ensure_ascii=False, indent=2) + "\n",
                encoding="utf-8",
                newline="\n",
            )
            st_g14 = rb.compute_status(str(pub))
            res_live_g14 = gov.verify_live_publish_policy(pub, build_artifact_check=True)
            res_r11_g14 = gov.verify_r11_l1_l2_freeze(pub)
            check(
                "G14 正常修改前端渲染模块（js/app.js + css/style.css + SW 版本同步）在 640KB 预算内且所有治理契约通过",
                st_g14["budget"]["firstScreenJsBudgetBytes"] == 640000
                and 0 < st_g14["budget"]["firstScreenJsBytes"] <= 640000
                and st_g14["status"] == "PASS"
                and res_live_g14["ok"]
                and res_r11_g14["ok"],
                (st_g14["status"], st_g14.get("findings"), res_live_g14.get("errors"), res_r11_g14.get("errors")),
            )
        finally:
            _restore(pub, saved)

        # ------------------------------------------------------------------
        # G15: Historical receipt unchanged while live policy legitimately upgraded
        # ------------------------------------------------------------------
        saved = _backup(pub, ["scripts/pages_publish_policy.json"])
        hist_mf_before = gov.sha256_file(pub / gov.M5C_HISTORICAL_MANIFEST_REL)
        g15_asset = "js/g15-authorized-module.js"
        try:
            (pub / g15_asset).write_text("// G15 authorized module\n", encoding="utf-8", newline="\n")
            pol = json.loads(saved["scripts/pages_publish_policy.json"].decode("utf-8"))
            pol["explicitFiles"].append({"path": g15_asset, "category": "runtime-js"})
            (pub / "scripts/pages_publish_policy.json").write_text(
                json.dumps(pol, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
            )
            res_hist_g15 = gov.verify_historical_m5c_evidence(pub)
            res_live_g15 = gov.verify_live_publish_policy(pub, build_artifact_check=True)
            hist_mf_after = gov.sha256_file(pub / gov.M5C_HISTORICAL_MANIFEST_REL)
            check(
                "G15 历史 M5C 回执零改动且独立校验通过，同时当前发布策略合法升级并生成新 policySha256",
                hist_mf_before == hist_mf_after
                and res_hist_g15["ok"]
                and res_live_g15["ok"]
                and res_live_g15["livePolicySha256"] != res_hist_g15["historicalPolicySha256"],
                (res_hist_g15.get("errors"), res_live_g15.get("errors")),
            )
        finally:
            _restore(pub, saved, extra_remove=[g15_asset])

    finally:
        shutil.rmtree(tmp_root, ignore_errors=True)

    print("")
    print(f"共 {PASS + FAIL} 项，PASS {PASS}，FAIL {FAIL}")
    if FAILURES:
        print("失败项: " + ", ".join(FAILURES))
    return 0 if FAIL == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
