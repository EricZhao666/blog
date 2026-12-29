#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Governance-Q1: Four-layer governance contracts separating immutable historical evidence
from evolving repository contracts.

Layers:
  L1 - Immutable historical evidence (strict SHA-256 forever):
       R11 historical CSV/JSON/archives/reports, M5C historical artifact-manifest & receipts,
       M4C/M4CR/R7-R10 historical baseline snapshots.
  L2 - Frozen scientific experiments (untouched algorithms, seeds, thresholds, legacy tests):
       R11 simulation, state machine, watchdog engine, independent metrics audit,
       test_case_r11.py (10 cases), test_alarm_persistence_r11_r1.py (35 cases).
  L3 - Evolving governance contracts (semantic invariants enforced across PRs):
       scripts/run_tests.py, tests/test68_maintenance_governance.py,
       scripts/pages_publish_policy.json, scripts/ci_shard_plan.py,
       docs/maintenance/M4C_TEST_MATRIX.csv, scripts/governance_contracts.py.
  L4 - Evolving feature modules (governed by formal engineering gates):
       js/*.js, css/*.css, sw.js, index.html, posts/*.html, vendor/* under 640 KB JS budget,
       strict CSP, runtime closure, and regression suites.
"""

from __future__ import annotations

import ast
import hashlib
import importlib.util
import json
import os
import posixpath
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_ROOT = SCRIPT_DIR.parent

GOVERNANCE_LAYERS = {
    "L1": {
        "name": "immutable_historical_evidence",
        "enforcement": "strict_sha256",
        "description": "Historical CSV/JSON, recompute receipts, archived snapshots, M5C publish receipt",
    },
    "L2": {
        "name": "frozen_scientific_experiments",
        "enforcement": "strict_sha256_and_zero_diff",
        "description": "R11 simulation, state machine, watchdog engine, audit, seeds, thresholds, frozen tests",
    },
    "L3": {
        "name": "evolving_governance_contracts",
        "enforcement": "semantic_invariants_and_ci_gates",
        "description": "Shared test runner, governance test suite, live publish policy, shard planner, test matrix",
    },
    "L4": {
        "name": "evolving_feature_modules",
        "enforcement": "engineering_gates_budget_csp_closure",
        "description": "Frontend renderers, styles, service worker, vendor assets, static pages",
    },
}

# Historical acceptance SHA-256 records (kept as immutable audit provenance, NOT live shared-file locks)
HISTORICAL_R11_RUN_TESTS_SHA256 = "f9126c14e404b8d2b1b6fc66738afff8cb7b060f6cdd3883689d4f5ffbf2cd42"
HISTORICAL_R11_TEST68_SHA256 = "369c797973ccbae80f9d492b14c9c5abf55202fb52ea1b2a2c764c93f257f458"

# L1 frozen legacy 117 suites manifest
LEGACY_117_MANIFEST_REL = "docs/maintenance/governance-q1/legacy-117-suites-manifest.json"
LEGACY_117_SUITES_DIGEST = "0e2b3ec025e9b6065e7b5358324a03913eaea896fbfbdd3de113b23796fb2b75"

# L1 historical M5C publish evidence anchors
M5C_HISTORICAL_COMMIT = "3dee18d"
M5C_HISTORICAL_POLICY_SHA256 = "93ade4859b4e49f9f674c1a5f32206e39f6ac721f4671afdf85c64b3f341d276"
M5C_HISTORICAL_TREE_DIGEST = "516d009ce6bc90310e60c92947e79c134e4c61d5e73e74d8500b383c3c66e3e2"
M5C_HISTORICAL_FILE_COUNT = 331
M5C_HISTORICAL_TOTAL_BYTES = 8394309
M5C_HISTORICAL_POLICY_SNAPSHOT_REL = "docs/maintenance/m5c-publishing/policy-snapshot-m5c.json"
M5C_HISTORICAL_MANIFEST_REL = "docs/maintenance/m5c-publishing/artifact-manifest.json"
M5C_HISTORICAL_DETERMINISM_REL = "docs/maintenance/m5c-publishing/artifact-determinism.json"

# L1/L2 frozen R11 scientific files & evidence (strict SHA-256 forever)
FROZEN_R11_L1_L2_SHA256 = {
    # L2 frozen scientific algorithms, simulation, watchdog, audit, and frozen test suites
    "docs/content/robotics-r11/case/simulate_lubrication_diagnosis.py": "c16d5a26049418d337ed260ca7f62dff2d24b952e674d6ae0185202ac2d3d315",
    "docs/content/robotics-r11/case/alarm_state_machine.py": "6446639f8d68e212170873cc6bbba5c6823f4c428d8ca557be550a081594c5c4",
    "docs/content/robotics-r11/case/alarm_watchdog_engine.py": "bacc0c23ce6509028712f076feb8eaaea46a6cd21726822349ada485daf0f850",
    "docs/content/robotics-r11/case/independent_metrics_audit.py": "e3e3ba67c24c17b58b87a9ffdad4f8b54112348d6a82378b4003c0150f235a3b",
    "docs/content/robotics-r11/case/test_case_r11.py": "37ddd7ea92090b72dfa4e48eddeee96f6a47a0d19d015eb15a3226238d657149",
    "docs/content/robotics-r11/case/test_alarm_persistence_r11_r1.py": "27e8cb3c6562668cbe05a6f3cc5ad00b9cc23898104a622855f1f2e447d562f5",
    # L1 frozen experimental datasets and summaries
    "docs/content/robotics-r11/case/pointwise_alarms_1hz.csv.gz": "c562d0594de3700f9d137ae2a3cc6ae256ad95106a2cbaabd7872a9847a7e2ea",
    "docs/content/robotics-r11/case/alarm_events_1hz.csv": "7d03b3bfeabe0cb6c3ff35f62df2287022fb5a5c76f4142c17abd490532a0063",
    "docs/content/robotics-r11/case/results_summary.json": "1ebb4b62485e7629f685185e88590c59a3147e4846093f263519791f7ecc4530",
    "docs/content/robotics-r11/case/results_summary.csv": "76ea131ffa16bff95034b0f3909ce35cd0a91c63cdaecca2ab6829f45e9c3f7c",
    "docs/content/robotics-r11/search-eval-r11.json": "51c69835d60af6fd2cb81246d81ce894becb460c7be6e42a689b2e1937cbfa5b",
    # L1 frozen R11-R1 evidence & reports
    "docs/content/robotics-r11/r11-r1/evidence/case-recompute.json": "a8d6ebe35fa2be60285fe5d9de74543625f65f36170ce19bb7f92b1b6a580e2e",
    "docs/content/robotics-r11/r11-r1/evidence/independent-metrics-audit.json": "ded2d41756bc142d6b995f9a62a16eb64664ffccbc479df287a3b80b30c2c1e7",
    "docs/content/robotics-r11/r11-r1/ALARM_STATE_MACHINE_DESIGN.md": "cef60bbc8204f1e29c49473e43659852ca584ed031b846490449877b90bca1e1",
    "docs/content/robotics-r11/r11-r1/BEFORE_AFTER_DIFF_REPORT.md": "1f2d125ac01e6a46c15a3095d734a72849ec3868da0b624c0414533bc07b572d",
    "docs/content/robotics-r11/r11-r1/FIVE_SEED_EXPERIMENT_REPORT.md": "e3eede5b8edc45987c826cff8a5381230e6d97b5c715a26b1f4301f0dabcb16c",
    "docs/content/robotics-r11/r11-r1/INDEPENDENT_RECOMPUTE_REPORT.md": "531b0e3c046d5f4859a71c60b06279adbb248a5eefc060d7ce83a7e66bd6ec12",
    "docs/content/robotics-r11/r11-r1/R11_R1_SUMMARY.md": "5ec0f9b621c854e00b5079af67207b70d4a1b3d7e9fa98123c8ae5e5b8d40175",
    "docs/content/robotics-r11/r11-r1/SPECIALIZED_TEST_REPORT.md": "fe8d4ea502ed6ae304e900d5246580f9c324e05a8f8fc379296b7c8ea9fa675f",
    "docs/content/robotics-r11/r11-r1/STAGE_A_AUDIT_REPORT.md": "0bec1cd564ae8fa539c16610e97412da21d9ab8c026e141b9e6e20bc7df0d599",
    "docs/content/robotics-r11/r11-r1/REDTEAM_ROUND2_DESIGN_REVIEW.md": "bbddde199db0283011372f33d22025461f47d85558e8650b8b687d2b48ee0212",
    "docs/content/robotics-r11/r11-r1/REDTEAM_ROUND2_FIX_REPORT.md": "e3501328bab10eb68c84d8ea5f128683dfc9b4896e28b1da722dee7dd98bd3bf",
    # L1 frozen R11-R2 reports & evidence
    "docs/content/robotics-r11/r11-r2/R11_R2_IMPLEMENTATION_REPORT.md": "626b29a632132122a6724a1faf9561bf1c46f9920b8e2d9befbe6f6783c752be",
    "docs/content/robotics-r11/r11-r2/FAULT_INJECTION_REPORT.md": "e3f944e45b1477fc5db05522ed72963f1201ae3d05f644a628bf49c212fa4f9f",
    "docs/content/robotics-r11/r11-r2/evidence/watchdog-fault-injection-r11r2.json": "a22526797375275b8a820f8a9a745465e35cb36c87baa93e15fd8f9456fd0274",
    "docs/content/robotics-r11/r11-r2/evidence/verify-recompute-r11r2.json": "83108845cd5a6304d41b2abeda464da950ba23b54a23906aa0c81829558294df",
}

# Wildcard/glob characters forbidden in explicit publish policy paths
WILDCARD_CHARS = ("*", "?", "[", "]", "{", "}")

# Allowed explicit publish policy categories and their strictly authorized public directory prefixes
ALLOWED_EXPLICIT_CATEGORIES = {
    "stylesheet": ("css/", "vendor/"),
    "icon": ("icons/",),
    "runtime-js": ("js/",),
    "vendor": ("vendor/",),
    "vendor-font": ("vendor/",),
    "runtime-data": ("data/",),
}

REQUIRED_ROOT_FILES = (
    ".nojekyll",
    "404.html",
    "feed.xml",
    "index.html",
    "manifest.json",
    "robots.txt",
    "sitemap.xml",
    "sw.js",
)

REQUIRED_DENY_PREFIXES = (
    ".git/",
    ".github/",
    "tests/",
    "scripts/",
    "docs/",
    "node_modules/",
    "__pycache__/",
)

REQUIRED_DENY_EXACT = (
    ".gitattributes",
    ".gitignore",
    "README.md",
    "package.json",
    "package-lock.json",
    "gen_feed.py",
    "gen_notes_pages.js",
    "gen_post_pages.js",
    "scan_codefiles.py",
    "knowledge-import-sample.json",
    "data/course_descriptions.json",
    "data/static-post-pages.json",
    "data/static-posts.json",
    "data/posts/manifest.json",
)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _canonical_json(obj: Any) -> str:
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _load_module_from_path(mod_name: str, file_path: Path):
    spec = importlib.util.spec_from_file_location(mod_name, str(file_path))
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Unable to load Python module: {file_path}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _norm_rel_strict(rel: Any) -> Tuple[bool, str, str]:
    """Validate a strict normalized repository-relative file path with zero wildcards."""
    if not isinstance(rel, str):
        return False, "", f"non-string path: {rel!r}"
    s = rel.strip()
    if not s or "\\" in s:
        return False, "", f"empty or backslash path: {rel!r}"
    if s.startswith("/") or s.startswith("./") or s.endswith("/"):
        return False, "", f"non-normalized leading/trailing slash: {rel!r}"
    if any(ch in s for ch in WILDCARD_CHARS):
        return False, "", f"wildcard character forbidden in publish policy path: {rel!r}"
    norm = posixpath.normpath(s)
    if norm != s or norm in (".", "..") or norm.startswith("../") or "/../" in "/" + norm + "/":
        return False, "", f"path traversal or non-canonical segments: {rel!r}"
    return True, s, ""


def _strip_js_comments(src: str) -> str:
    no_block = re.sub(r"/\*.*?\*/", "", src, flags=re.S)
    no_line = re.sub(r"//[^\n]*", "", no_block)
    return no_line


def _check_suite_file_substance(root: Path, entry: Dict[str, Any]) -> Tuple[bool, str]:
    """Verify a registered test entry points to a real, parseable, non-stub verification script."""
    name = entry.get("name", "<unknown>")
    rel = entry.get("file", "")
    kind = entry.get("kind", "")
    ok_rel, norm_rel, rel_err = _norm_rel_strict(rel)
    if not ok_rel:
        return False, f"suite {name}: invalid file path ({rel_err})"
    fp = root / norm_rel
    if fp.is_symlink() or not fp.is_file():
        return False, f"suite {name}: missing or non-regular file {norm_rel}"
    raw = fp.read_bytes()
    if len(raw) < 120:
        return False, f"suite {name}: file too small to be a real suite ({len(raw)} bytes)"
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError as exc:
        return False, f"suite {name}: non-UTF-8 source ({exc})"

    if kind == "python":
        if not norm_rel.endswith(".py"):
            return False, f"suite {name}: python suite must reference .py file ({norm_rel})"
        try:
            tree = ast.parse(text, filename=norm_rel)
        except SyntaxError as exc:
            return False, f"suite {name}: Python SyntaxError in {norm_rel}: {exc}"
        # Reject trivial no-op stubs (e.g. only print('OK') / sys.exit(0) / pass)
        has_def_or_cls = any(
            isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))
            for n in ast.walk(tree)
        )
        has_branch_or_assert = any(
            isinstance(n, (ast.Assert, ast.If, ast.Raise, ast.For, ast.While, ast.Try))
            for n in ast.walk(tree)
        )
        non_doc_stmts = [
            stmt
            for stmt in tree.body
            if not (
                isinstance(stmt, ast.Expr)
                and isinstance(stmt.value, ast.Constant)
                and isinstance(stmt.value.value, str)
            )
            and not isinstance(stmt, ast.Pass)
        ]
        if len(non_doc_stmts) < 3 or not (has_def_or_cls and has_branch_or_assert):
            return False, f"suite {name}: {norm_rel} looks like an empty/no-op stub"
        # Reject explicit pass-only main/test functions with zero verification logic
        verification_tokens = (
            "assert", "check(", "unittest", "FAIL", "sys.exit", "returncode",
            "raise ", "errors", "BLOCKER", "OK:",
        )
        if not any(tok in text for tok in verification_tokens):
            return False, f"suite {name}: {norm_rel} lacks verification/assertion logic"
        return True, ""

    if kind in ("jsdom", "browser"):
        if not norm_rel.endswith(".js"):
            return False, f"suite {name}: {kind} suite must reference .js file ({norm_rel})"
        code = _strip_js_comments(text)
        compact = re.sub(r"\s+", " ", code).strip()
        if len(compact) < 120:
            return False, f"suite {name}: {norm_rel} has too little executable JS ({len(compact)} chars)"
        has_control = bool(re.search(r"\b(if|for|while|function|async|try|throw)\b|=>", code))
        has_verify = bool(
            re.search(
                r"\b(assert|check|expect|fail|FAIL|throw\s+new|process\.exitCode|process\.exit)\b",
                code,
            )
        )
        if not (has_control and has_verify):
            return False, f"suite {name}: {norm_rel} lacks real JS test control/assertion logic"
        return True, ""

    return False, f"suite {name}: unsupported kind {kind!r}"


def verify_run_tests_contract(root: Path = DEFAULT_ROOT) -> Dict[str, Any]:
    """L3 semantic contract for scripts/run_tests.py.

    Verifies:
      1. Frozen L1 legacy-117-suites-manifest.json integrity (tamper-evident digest).
      2. All 117 historical suites remain registered with exact (name, file, kind, args, pass_marker).
      3. Zero duplicate names; all registered suites (legacy + newly added) reference real,
         parseable, non-stub test files.
      4. GROUPS and EXPLICIT_SERIAL reference valid registered suites (maintenance-governance serial).
      5. 4-shard deterministic CI plan covers 100% of registered suites with zero omissions/duplicates.
    """
    root = Path(root).resolve()
    checks: Dict[str, bool] = {}
    errors: List[str] = []

    def rec(key: str, cond: bool, detail: str = ""):
        checks[key] = bool(cond)
        if not cond:
            errors.append(f"{key}: {detail}" if detail else key)

    manifest_path = root / LEGACY_117_MANIFEST_REL
    manifest_ok = manifest_path.is_file()
    legacy_suites: List[Dict[str, Any]] = []
    if manifest_ok:
        try:
            mf = json.loads(manifest_path.read_text(encoding="utf-8"))
            legacy_suites = mf.get("suites") or []
            digest = hashlib.sha256(_canonical_json(legacy_suites).encode("utf-8")).hexdigest()
            manifest_ok = (
                mf.get("legacySuiteCount") == 117
                and len(legacy_suites) == 117
                and mf.get("suitesDigest") == LEGACY_117_SUITES_DIGEST
                and digest == LEGACY_117_SUITES_DIGEST
            )
        except Exception as exc:
            manifest_ok = False
            errors.append(f"legacy_manifest_parse_error: {exc}")
    rec("legacy_117_manifest_intact", manifest_ok, str(manifest_path))

    rt_path = root / "scripts" / "run_tests.py"
    if not rt_path.is_file():
        rec("run_tests_file_exists", False, str(rt_path))
        return {"ok": False, "checks": checks, "errors": errors}
    rec("run_tests_file_exists", True)

    try:
        rt_mod = _load_module_from_path("_gov_run_tests_check", rt_path)
    except Exception as exc:
        rec("run_tests_module_loads", False, str(exc))
        return {"ok": False, "checks": checks, "errors": errors}
    rec("run_tests_module_loads", True)

    tests = list(getattr(rt_mod, "TESTS", []) or [])
    groups = dict(getattr(rt_mod, "GROUPS", {}) or {})
    explicit_serial = set(getattr(rt_mod, "EXPLICIT_SERIAL", set()) or set())

    names = [t.get("name") for t in tests if isinstance(t, dict)]
    no_dups = len(names) == len(tests) and len(set(names)) == len(names) and all(isinstance(n, str) and n for n in names)
    rec("no_duplicate_or_empty_suite_names", no_dups, f"count={len(tests)} unique={len(set(names))}")
    rec("suite_count_at_least_117", len(tests) >= 117, f"count={len(tests)}")

    by_name = {t["name"]: t for t in tests if isinstance(t, dict) and t.get("name")}
    missing_legacy = []
    mutated_legacy = []
    for leg in legacy_suites:
        lname = leg["name"]
        cur = by_name.get(lname)
        if cur is None:
            missing_legacy.append(lname)
            continue
        cur_sig = {
            "name": cur.get("name"),
            "file": cur.get("file"),
            "kind": cur.get("kind"),
            "args": list(cur.get("args") or []),
            "pass_marker": cur.get("pass_marker"),
        }
        if cur_sig != leg:
            mutated_legacy.append(f"{lname}({cur_sig}!={leg})")
    rec(
        "all_117_legacy_suite_identities_preserved",
        manifest_ok and not missing_legacy and not mutated_legacy,
        f"missing={missing_legacy[:5]} mutated={mutated_legacy[:3]}",
    )

    bad_files = []
    for t in tests:
        if not isinstance(t, dict):
            bad_files.append("non-dict entry")
            continue
        ok_sub, sub_err = _check_suite_file_substance(root, t)
        if not ok_sub:
            bad_files.append(sub_err)
    rec("all_registered_suite_files_valid_and_non_stub", not bad_files, "; ".join(bad_files[:5]))

    bad_group_refs = []
    for gname, members in groups.items():
        if gname == "full":
            continue
        for m in members:
            if m not in by_name:
                bad_group_refs.append(f"{gname}:{m}")
    rec("groups_reference_registered_suites", not bad_group_refs, ", ".join(bad_group_refs[:5]))
    rec(
        "maintenance_governance_serial_and_grouped",
        "maintenance-governance" in explicit_serial
        and "maintenance-governance" in (groups.get("content") or []),
    )

    # 4-shard deterministic coverage check using scripts/ci_shard_plan.py from root
    shard_ok = False
    shard_counts: List[int] = []
    shard_detail = ""
    plan_script = root / "scripts" / "ci_shard_plan.py"
    if plan_script.is_file():
        try:
            plan_mod = _load_module_from_path("_gov_ci_shard_plan_check", plan_script)
            timings_path = root / "docs" / "maintenance" / "m4a1-test-parallel" / "performance" / "full-serial.json"
            timings = plan_mod.load_timings(str(timings_path))[0] if timings_path.is_file() else {}
            p1 = plan_mod.generate_plan(tests, timings, mode="parallel", shards=4)
            p2 = plan_mod.generate_plan(tests, timings, mode="parallel", shards=4)
            errs1 = plan_mod.validate_plan(p1, tests, expected_mode="parallel")
            covered = [n for s in p1["shards"] for n in s["suites"]]
            shard_counts = [s["suite_count"] for s in p1["shards"]]
            shard_ok = (
                not errs1
                and p1["shard_count"] == 4
                and p1["registry_count"] == len(tests)
                and len(covered) == len(tests)
                and len(set(covered)) == len(tests)
                and sorted(covered) == sorted(names)
                and p1["plan_digest"] == p2["plan_digest"]
            )
            if not shard_ok:
                shard_detail = f"errs={errs1[:2]} covered={len(covered)}/{len(tests)}"
        except Exception as exc:
            shard_detail = str(exc)
    else:
        shard_detail = "missing scripts/ci_shard_plan.py"
    rec("four_shard_plan_covers_all_suites_deterministically", shard_ok, shard_detail)

    legacy_names = {s["name"] for s in legacy_suites}
    new_suites = [n for n in names if n not in legacy_names]
    return {
        "ok": all(checks.values()),
        "checks": checks,
        "errors": errors,
        "suiteCount": len(tests),
        "legacyCount": len(legacy_suites),
        "newSuites": new_suites,
        "shardCounts": shard_counts,
        "historicalRunTestsSha256": HISTORICAL_R11_RUN_TESTS_SHA256,
        "currentRunTestsSha256": sha256_file(rt_path),
    }


def _ast_const_strings(node: ast.AST) -> List[str]:
    out = []
    for n in ast.walk(node):
        if isinstance(n, ast.Constant) and isinstance(n.value, str):
            out.append(n.value)
    return out


def verify_test68_r11_contract(root: Path = DEFAULT_ROOT) -> Dict[str, Any]:
    """L3 semantic contract for tests/test68_maintenance_governance.py R11 & exit-code paths.

    Verifies via AST inspection (never mere string substring matching) that:
      1. test68 parses cleanly and defines check(), main(), and __main__ sys.exit(main()).
      2. check() increments FAIL on failure and main() returns non-zero when FAIL != 0.
      3. P1..P7 R11 governance check() calls are all active inside main().
      4. _run_case_subproc executes subprocess.run, enforces pr.returncode == 0 (never swallows
         failing exit codes), and checks all expect_fragments.
      5. main() invokes _run_case_subproc for test_case_r11.py (Ran 10 tests, OK),
         test_alarm_persistence_r11_r1.py (Ran 35 tests, OK), and verify_recompute.py
         (CASE_R11_R1_VERIFY: PASS, exact_json_recompute_match).
      6. P2 enforces R11-R 16-file archive_manifest.json + test_case_r11.py strict SHA-256,
         and P4 enforces mismatchCount == 0, 33000 pointwise rows, and 152 events CSV rows.
    """
    root = Path(root).resolve()
    checks: Dict[str, bool] = {}
    errors: List[str] = []

    def rec(key: str, cond: bool, detail: str = ""):
        checks[key] = bool(cond)
        if not cond:
            errors.append(f"{key}: {detail}" if detail else key)

    t68_path = root / "tests" / "test68_maintenance_governance.py"
    if not t68_path.is_file():
        rec("test68_file_exists", False, str(t68_path))
        return {"ok": False, "checks": checks, "errors": errors}
    rec("test68_file_exists", True)

    src = t68_path.read_text(encoding="utf-8")
    try:
        tree = ast.parse(src, filename="tests/test68_maintenance_governance.py")
    except SyntaxError as exc:
        rec("test68_ast_parses", False, str(exc))
        return {"ok": False, "checks": checks, "errors": errors}
    rec("test68_ast_parses", True)

    top_funcs = {
        n.name: n
        for n in tree.body
        if isinstance(n, ast.FunctionDef)
    }
    check_fn = top_funcs.get("check")
    main_fn = top_funcs.get("main")

    # 1) check() increments FAIL when cond is False
    check_fail_inc = False
    if check_fn is not None:
        for n in ast.walk(check_fn):
            if (
                isinstance(n, ast.AugAssign)
                and isinstance(n.target, ast.Name)
                and n.target.id == "FAIL"
                and isinstance(n.op, ast.Add)
            ):
                check_fail_inc = True
                break
    rec("check_helper_increments_FAIL", check_fail_inc)

    # 2) main() returns 0 only if FAIL == 0 else non-zero, and __main__ calls sys.exit(main())
    main_propagates = False
    if main_fn is not None:
        for n in ast.walk(main_fn):
            if isinstance(n, ast.Return) and isinstance(n.value, ast.IfExp):
                test_src = ast.unparse(n.value.test) if hasattr(ast, "unparse") else ""
                body_val = n.value.body
                orelse_val = n.value.orelse
                if (
                    "FAIL" in test_src
                    and isinstance(body_val, ast.Constant)
                    and body_val.value == 0
                    and isinstance(orelse_val, ast.Constant)
                    and isinstance(orelse_val.value, int)
                    and orelse_val.value != 0
                ):
                    main_propagates = True
                    break
    rec("main_propagates_FAIL_to_nonzero_exit", main_propagates)

    entry_exits = False
    for stmt in tree.body:
        if isinstance(stmt, ast.If):
            t_str = ast.unparse(stmt.test) if hasattr(ast, "unparse") else ""
            if "__name__" in t_str and "__main__" in t_str:
                for call in ast.walk(stmt):
                    if isinstance(call, ast.Call):
                        c_str = ast.unparse(call) if hasattr(ast, "unparse") else ""
                        if "sys.exit" in c_str and "main()" in c_str:
                            entry_exits = True
    rec("entrypoint_calls_sys_exit_main", entry_exits)

    # 3) P1..P7 check() calls in main()
    p_prefixes_found = set()
    run_case_subproc_fn = None
    subproc_invocations: Dict[str, List[str]] = {}
    if main_fn is not None:
        for n in ast.walk(main_fn):
            if isinstance(n, ast.FunctionDef) and n.name == "_run_case_subproc":
                run_case_subproc_fn = n
            if isinstance(n, ast.Call):
                if isinstance(n.func, ast.Name) and n.func.id == "check" and n.args:
                    first = n.args[0]
                    if isinstance(first, ast.Constant) and isinstance(first.value, str):
                        m = re.match(r"^(P[1-7])\b", first.value)
                        if m:
                            p_prefixes_found.add(m.group(1))
                elif isinstance(n.func, ast.Name) and n.func.id == "_run_case_subproc" and len(n.args) >= 2:
                    if isinstance(n.args[0], ast.Constant) and isinstance(n.args[0].value, str):
                        script_name = n.args[0].value
                        frags = _ast_const_strings(n.args[1])
                        subproc_invocations[script_name] = frags

    required_p = {f"P{i}" for i in range(1, 8)}
    missing_p = sorted(required_p - p_prefixes_found)
    rec("p1_to_p7_checks_present_in_main", not missing_p, f"missing={missing_p}")

    # 4) _run_case_subproc must call subprocess.run and enforce returncode == 0 and expect_fragments
    subproc_strict = False
    if run_case_subproc_fn is not None:
        fn_src = ast.unparse(run_case_subproc_fn) if hasattr(ast, "unparse") else ""
        calls_subproc = "subprocess.run" in fn_src
        checks_rc_zero = False
        for n in ast.walk(run_case_subproc_fn):
            if isinstance(n, ast.Compare):
                c_src = ast.unparse(n) if hasattr(ast, "unparse") else ""
                if ".returncode == 0" in c_src or "0 == " in c_src and ".returncode" in c_src:
                    checks_rc_zero = True
        checks_frags = "expect_fragments" in fn_src and "all(" in fn_src
        subproc_strict = calls_subproc and checks_rc_zero and checks_frags
    rec("run_case_subproc_enforces_returncode_zero_and_markers", subproc_strict)

    # 5) All 3 R11 case subprocess invocations must be present with exact expected markers
    expected_invocations = {
        "test_case_r11.py": ["Ran 10 tests", "OK"],
        "test_alarm_persistence_r11_r1.py": ["Ran 35 tests", "OK"],
        "verify_recompute.py": ["CASE_R11_R1_VERIFY: PASS", "exact_json_recompute_match"],
    }
    inv_missing = []
    for script_name, req_frags in expected_invocations.items():
        got = subproc_invocations.get(script_name)
        if got is None or not all(f in got for f in req_frags):
            inv_missing.append(f"{script_name}(got={got})")
    rec("r11_subprocesses_and_pass_markers_enforced", not inv_missing, ", ".join(inv_missing))

    # 6) P2 archive/test_case_r11 pin & P4 independent audit counts present in main AST
    main_consts = set(_ast_const_strings(main_fn)) if main_fn is not None else set()
    main_ints = set()
    if main_fn is not None:
        for n in ast.walk(main_fn):
            if isinstance(n, ast.Constant) and isinstance(n.value, int):
                main_ints.add(n.value)
    rec(
        "p2_archive_and_legacy_test_case_r11_pin_enforced",
        "archive_manifest.json" in main_consts
        and FROZEN_R11_L1_L2_SHA256["docs/content/robotics-r11/case/test_case_r11.py"] in main_consts
        and 16 in main_ints,
    )
    rec(
        "p4_independent_audit_counts_enforced",
        "mismatchCount" in main_consts
        and "pointwiseRowsAudited" in main_consts
        and "eventsCsvRowsAudited" in main_consts
        and 33000 in main_ints
        and 152 in main_ints,
    )

    return {
        "ok": all(checks.values()),
        "checks": checks,
        "errors": errors,
        "historicalTest68Sha256": HISTORICAL_R11_TEST68_SHA256,
        "currentTest68Sha256": sha256_file(t68_path),
    }


def verify_r11_l1_l2_freeze(root: Path = DEFAULT_ROOT) -> Dict[str, Any]:
    """Verify strict SHA-256 zero-diff across all L1/L2 frozen R11 scientific files and evidence."""
    root = Path(root).resolve()
    checks: Dict[str, bool] = {}
    errors: List[str] = []
    for rel, expected_sha in FROZEN_R11_L1_L2_SHA256.items():
        fp = root / rel
        if not fp.is_file():
            checks[rel] = False
            errors.append(f"missing frozen R11 L1/L2 file: {rel}")
            continue
        actual = sha256_file(fp)
        ok = actual == expected_sha
        checks[rel] = ok
        if not ok:
            errors.append(f"frozen R11 L1/L2 file mutated: {rel} ({actual[:12]} != {expected_sha[:12]})")
    return {
        "ok": all(checks.values()),
        "fileCount": len(FROZEN_R11_L1_L2_SHA256),
        "checks": checks,
        "errors": errors,
    }


def verify_historical_m5c_evidence(root: Path = DEFAULT_ROOT) -> Dict[str, Any]:
    """L1 verification for immutable historical M5C publish evidence.

    NEVER compares historical artifact-manifest.json against live evolving
    scripts/pages_publish_policy.json. Instead binds it to the historical M5C policy
    snapshot (verified against trusted git commit 3dee18d whenever git history is present).
    """
    root = Path(root).resolve()
    checks: Dict[str, bool] = {}
    errors: List[str] = []

    def rec(key: str, cond: bool, detail: str = ""):
        checks[key] = bool(cond)
        if not cond:
            errors.append(f"{key}: {detail}" if detail else key)

    mf_path = root / M5C_HISTORICAL_MANIFEST_REL
    det_path = root / M5C_HISTORICAL_DETERMINISM_REL
    snap_path = root / M5C_HISTORICAL_POLICY_SNAPSHOT_REL

    rec("historical_manifest_exists", mf_path.is_file(), str(mf_path))
    rec("historical_determinism_exists", det_path.is_file(), str(det_path))
    rec("historical_policy_snapshot_exists", snap_path.is_file(), str(snap_path))
    if not (mf_path.is_file() and det_path.is_file() and snap_path.is_file()):
        return {"ok": False, "checks": checks, "errors": errors}

    snap_sha = sha256_file(snap_path)
    rec(
        "historical_policy_snapshot_sha256_pinned",
        snap_sha == M5C_HISTORICAL_POLICY_SHA256,
        f"got={snap_sha}",
    )

    # When trusted commit 3dee18d is available in git object store, cross-check exact bytes!
    git_checked = False
    try:
        proc = subprocess.run(
            ["git", "-C", str(root), "show", f"{M5C_HISTORICAL_COMMIT}:scripts/pages_publish_policy.json"],
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            check=False,
            timeout=15,
        )
        if proc.returncode == 0 and proc.stdout:
            git_checked = True
            git_sha = hashlib.sha256(proc.stdout).hexdigest()
            rec(
                "historical_policy_matches_git_3dee18d",
                git_sha == M5C_HISTORICAL_POLICY_SHA256 and git_sha == snap_sha,
                f"git={git_sha} snap={snap_sha}",
            )
    except Exception:
        pass

    mf = json.loads(mf_path.read_text(encoding="utf-8"))
    det = json.loads(det_path.read_text(encoding="utf-8"))
    rec_sum = mf.get("summary", {})
    rec_files = mf.get("files", [])
    rec_paths = {f.get("path") for f in rec_files}
    closure = mf.get("closure", {})

    rec(
        "historical_manifest_policy_sha256_matches_historical_policy",
        mf.get("policySha256") == snap_sha and mf.get("policySha256") == M5C_HISTORICAL_POLICY_SHA256,
        f"manifest={mf.get('policySha256')} expected={M5C_HISTORICAL_POLICY_SHA256}",
    )
    rec(
        "historical_manifest_totals_and_tree_digest_intact",
        rec_sum.get("fileCount") == M5C_HISTORICAL_FILE_COUNT
        and rec_sum.get("totalBytes") == M5C_HISTORICAL_TOTAL_BYTES
        and rec_sum.get("treeDigest") == M5C_HISTORICAL_TREE_DIGEST
        and len(rec_files) == M5C_HISTORICAL_FILE_COUNT,
        f"count={rec_sum.get('fileCount')} bytes={rec_sum.get('totalBytes')}",
    )
    rec(
        "historical_determinism_receipt_matches_manifest",
        det.get("ok") is True
        and det.get("fileCount") == rec_sum.get("fileCount")
        and det.get("totalBytes") == rec_sum.get("totalBytes")
        and det.get("treeDigest") == rec_sum.get("treeDigest"),
    )
    rec(
        "historical_manifest_zero_denied_paths",
        not any(
            p.startswith((".git/", ".github/", "tests/", "scripts/", "docs/", "node_modules/"))
            for p in rec_paths
        )
        and not (
            rec_paths
            & {
                "README.md",
                "package.json",
                "package-lock.json",
                "gen_notes_pages.js",
                "gen_post_pages.js",
                "data/static-post-pages.json",
                "data/posts/manifest.json",
            }
        ),
    )
    rec(
        "historical_manifest_closure_snapshot_intact",
        closure.get("missingReferences") == 0
        and closure.get("htmlPages") == 143
        and closure.get("sitemapUrls") == 143
        and closure.get("feedInternalLinks") == 127
        and closure.get("versionContract")
        == {"appVersion": "2026-12-22-1", "cacheVersion": "2026-12-22-1", "consistent": True}
        and closure.get("firstScreenJs", {}).get("bytes") == 591232
        and closure.get("firstScreenJs", {}).get("budgetBytes") == 640000
        and closure.get("firstScreenJs", {}).get("headroomBytes") == 48768
        and mf.get("categories", {}).get("static-post-page", {}).get("count") == 126
        and mf.get("categories", {}).get("post-body", {}).get("count") == 126
        and mf.get("categories", {}).get("static-note-page", {}).get("count") == 14,
    )

    return {
        "ok": all(checks.values()),
        "checks": checks,
        "errors": errors,
        "gitCommitVerified": git_checked,
        "historicalPolicySha256": snap_sha,
    }


def _is_denied_rel(rel: str, deny_prefixes: List[str], deny_exact: List[str]) -> str:
    for pref in deny_prefixes:
        if rel == pref.rstrip("/") or rel.startswith(pref):
            return f"denyPrefix:{pref}"
    for exact in deny_exact:
        if rel == exact:
            return f"denyExact:{exact}"
    return ""


def verify_artifact_dir_against_policy(
    root: Path,
    artifact_dir: Path,
    manifest: Dict[str, Any],
    policy_path: Optional[Path] = None,
) -> Dict[str, Any]:
    """Verify an actual built artifact directory against live policy and manifest.

    Rejects:
      - Manifest policySha256 mismatch against live policy (G10).
      - Any unauthorized/extra file in artifact_dir not authorized by live policy (G8).
      - Any missing file, symlink, or SHA-256/size drift between artifact_dir and manifest.
    """
    root = Path(root).resolve()
    artifact_dir = Path(artifact_dir).resolve()
    policy_file = Path(policy_path).resolve() if policy_path else (root / "scripts" / "pages_publish_policy.json")
    errors: List[str] = []

    live_policy_sha = sha256_file(policy_file)
    mf_policy_sha = manifest.get("policySha256")
    if mf_policy_sha != live_policy_sha:
        errors.append(
            f"manifest policySha256 ({mf_policy_sha}) does not match live policy ({live_policy_sha})"
        )

    ppa = _load_module_from_path("_gov_ppa_verify_dir", root / "scripts" / "pages_publish_artifact.py")
    try:
        policy, allowed, _warnings, _excl, _gen = ppa.resolve_allowlist(str(root), str(policy_file))
    except Exception as exc:
        errors.append(f"resolve_allowlist failed: {exc}")
        return {"ok": False, "errors": errors}

    actual_files: Dict[str, Path] = {}
    for dirpath, _dirnames, filenames in os.walk(artifact_dir):
        for fn in filenames:
            full = Path(dirpath) / fn
            rel = full.relative_to(artifact_dir).as_posix()
            if full.is_symlink():
                errors.append(f"symlink forbidden in artifact: {rel}")
                continue
            actual_files[rel] = full

    mf_by_path = {f.get("path"): f for f in (manifest.get("files") or []) if isinstance(f, dict)}
    extra_in_dir = sorted(set(actual_files) - set(allowed))
    if extra_in_dir:
        errors.append(f"unauthorized files in artifact: {extra_in_dir[:8]}")
    missing_in_dir = sorted(set(allowed) - set(actual_files))
    if missing_in_dir:
        errors.append(f"missing authorized files in artifact: {missing_in_dir[:8]}")

    extra_in_mf = sorted(set(mf_by_path) - set(allowed))
    missing_in_mf = sorted(set(allowed) - set(mf_by_path))
    if extra_in_mf or missing_in_mf:
        errors.append(f"manifest file set diverges from live allowlist (extra={extra_in_mf[:5]}, missing={missing_in_mf[:5]})")

    tree = hashlib.sha256()
    for rel in sorted(actual_files):
        fp = actual_files[rel]
        sha = sha256_file(fp)
        sz = fp.stat().st_size
        tree.update(rel.encode("utf-8"))
        tree.update(b"\0")
        tree.update(sha.encode("ascii"))
        tree.update(b"\n")
        ent = mf_by_path.get(rel)
        if ent is not None and (ent.get("sha256") != sha or ent.get("size") != sz):
            errors.append(f"artifact file hash/size mismatch: {rel}")

    actual_digest = tree.hexdigest()
    if manifest.get("summary", {}).get("treeDigest") != actual_digest:
        errors.append(
            f"manifest treeDigest mismatch (manifest={manifest.get('summary', {}).get('treeDigest')}, actual={actual_digest})"
        )

    return {
        "ok": not errors,
        "errors": errors,
        "actualFileCount": len(actual_files),
        "actualTreeDigest": actual_digest,
        "livePolicySha256": live_policy_sha,
    }


def verify_live_publish_policy(
    root: Path = DEFAULT_ROOT,
    policy_path: Optional[Path] = None,
    verify_manifest_path: Optional[Path] = None,
    build_artifact_check: bool = True,
) -> Dict[str, Any]:
    """L3 verification for live evolving scripts/pages_publish_policy.json & current build.

    Enforces:
      - Schema, sitePath, required rootFiles, intact denyPrefixes & denyExact.
      - Explicit categorized entries with normalized paths, ZERO duplicates, ZERO wildcards,
        strict category-to-directory prefix authorization, zero deny overlap, and real files.
      - Anchored generatedContent regex patterns (no wildcard broadening).
      - Live artifact build reproducibility, runtime closure, fresh manifest policySha256 match,
        and actual artifact file set + SHA-256 verification.
      - Optional candidate manifest check (blocks publishing with stale manifest after policy change).
    """
    root = Path(root).resolve()
    policy_file = Path(policy_path).resolve() if policy_path else (root / "scripts" / "pages_publish_policy.json")
    checks: Dict[str, bool] = {}
    errors: List[str] = []

    def rec(key: str, cond: bool, detail: str = ""):
        checks[key] = bool(cond)
        if not cond:
            errors.append(f"{key}: {detail}" if detail else key)

    if not policy_file.is_file():
        rec("policy_file_exists", False, str(policy_file))
        return {"ok": False, "checks": checks, "errors": errors}
    rec("policy_file_exists", True)

    try:
        policy = json.loads(policy_file.read_text(encoding="utf-8"))
    except Exception as exc:
        rec("policy_json_valid", False, str(exc))
        return {"ok": False, "checks": checks, "errors": errors}
    rec("policy_json_valid", isinstance(policy, dict))

    rec(
        "policy_schema_and_site_path",
        policy.get("schemaVersion") == 1
        and policy.get("id") == "m5c-github-pages-public-artifact-whitelist"
        and policy.get("sitePath") == "/blog/",
    )

    deny_prefixes = list(policy.get("denyPrefixes") or [])
    deny_exact = list(policy.get("denyExact") or [])
    rec(
        "deny_boundaries_intact",
        set(REQUIRED_DENY_PREFIXES).issubset(set(deny_prefixes))
        and set(REQUIRED_DENY_EXACT).issubset(set(deny_exact)),
        f"missing_prefixes={sorted(set(REQUIRED_DENY_PREFIXES) - set(deny_prefixes))}",
    )

    # Validate rootFiles
    root_files = policy.get("rootFiles")
    root_errors: List[str] = []
    seen_paths = set()
    if not isinstance(root_files, list) or not root_files:
        root_errors.append("rootFiles missing or empty")
    else:
        for rf in root_files:
            ok_rel, norm, err = _norm_rel_strict(rf)
            if not ok_rel:
                root_errors.append(err)
                continue
            if "/" in norm:
                root_errors.append(f"rootFile must reside at repo root: {norm}")
            if norm in seen_paths:
                root_errors.append(f"duplicate rootFile: {norm}")
            seen_paths.add(norm)
            denied = _is_denied_rel(norm, deny_prefixes, deny_exact)
            if denied:
                root_errors.append(f"rootFile denied: {norm} ({denied})")
            fp = root / norm
            if fp.is_symlink() or not fp.is_file():
                root_errors.append(f"rootFile missing or non-regular: {norm}")
        missing_req_root = sorted(set(REQUIRED_ROOT_FILES) - seen_paths)
        if missing_req_root:
            root_errors.append(f"missing required rootFiles: {missing_req_root}")
    rec("root_files_valid_no_wildcards_no_dups", not root_errors, "; ".join(root_errors[:5]))

    # Validate explicitFiles
    explicit_raw = policy.get("explicitFiles")
    explicit_errors: List[str] = []
    explicit_paths: List[str] = []
    if not isinstance(explicit_raw, list) or not explicit_raw:
        explicit_errors.append("explicitFiles missing or empty")
    else:
        for idx, item in enumerate(explicit_raw):
            if not isinstance(item, dict):
                explicit_errors.append(f"explicitFiles[{idx}] must be categorized object, got {type(item).__name__}")
                continue
            cat = item.get("category")
            if cat not in ALLOWED_EXPLICIT_CATEGORIES:
                explicit_errors.append(f"explicitFiles[{idx}] unsupported category {cat!r}")
                continue
            ok_rel, norm, err = _norm_rel_strict(item.get("path"))
            if not ok_rel:
                explicit_errors.append(f"explicitFiles[{idx}] {err}")
                continue
            if norm in seen_paths:
                explicit_errors.append(f"duplicate allowlist path: {norm}")
                continue
            seen_paths.add(norm)
            explicit_paths.append(norm)
            denied = _is_denied_rel(norm, deny_prefixes, deny_exact)
            if denied:
                explicit_errors.append(f"explicitFile denied: {norm} ({denied})")
            allowed_prefixes = ALLOWED_EXPLICIT_CATEGORIES[cat]
            if not norm.startswith(allowed_prefixes):
                explicit_errors.append(
                    f"explicitFile {norm} outside authorized prefixes {allowed_prefixes} for category {cat}"
                )
            fp = root / norm
            if fp.is_symlink() or not fp.is_file():
                explicit_errors.append(f"explicitFile missing or non-regular: {norm}")
    rec(
        "explicit_files_categorized_normalized_no_wildcards_no_dups",
        not explicit_errors,
        "; ".join(explicit_errors[:6]),
    )

    # Validate generatedContent rules (no wildcard broadening)
    gen = policy.get("generatedContent") or {}
    gen_errors: List[str] = []
    expected_gen_anchors = {
        "posts": ("data/static-post-pages.json", "^posts/"),
        "bodies": ("data/posts/manifest.json", "^data/posts/"),
        "notes": ("js/note-slugs.js", "^notes/"),
    }
    for key, (src_expected, pat_prefix) in expected_gen_anchors.items():
        cfg = gen.get(key)
        if not isinstance(cfg, dict):
            gen_errors.append(f"missing generatedContent.{key}")
            continue
        pat = str(cfg.get("pattern") or "")
        if not (pat.startswith(pat_prefix) and pat.endswith("$")):
            gen_errors.append(f"generatedContent.{key}.pattern not strictly anchored: {pat!r}")
        if ".*" in pat or ".+" in pat:
            gen_errors.append(f"generatedContent.{key}.pattern overly broad wildcard: {pat!r}")
        src_field = "module" if key == "notes" else "manifest"
        if cfg.get(src_field) != src_expected:
            gen_errors.append(f"generatedContent.{key}.{src_field} unexpected: {cfg.get(src_field)!r}")
    rec("generated_content_rules_strictly_anchored", not gen_errors, "; ".join(gen_errors[:5]))

    live_policy_sha = sha256_file(policy_file)
    fresh_summary: Dict[str, Any] = {}

    if build_artifact_check:
        ppa_path = root / "scripts" / "pages_publish_artifact.py"
        if not ppa_path.is_file():
            rec("live_artifact_build_and_closure", False, "missing scripts/pages_publish_artifact.py")
        else:
            ppa = _load_module_from_path("_gov_ppa_live", ppa_path)
            tmp_dir = Path(tempfile.mkdtemp(prefix="gov-q1-live-artifact-"))
            try:
                site_dir = tmp_dir / "site"
                fresh_mf = ppa.build_artifact(str(root), str(site_dir), policy_path=str(policy_file))
                fresh_summary = fresh_mf.get("summary") or {}
                dir_check = verify_artifact_dir_against_policy(root, site_dir, fresh_mf, policy_file)
                rec(
                    "live_artifact_manifest_policy_sha256_and_files_match",
                    fresh_mf.get("policySha256") == live_policy_sha and dir_check["ok"],
                    "; ".join(dir_check.get("errors", [])[:4]),
                )
                fc = fresh_mf.get("closure") or {}
                vc = fc.get("versionContract") or {}
                fs_js = fc.get("firstScreenJs") or {}
                rec(
                    "live_artifact_closure_and_budget_valid",
                    fc.get("missingReferences") == 0
                    and vc.get("consistent") is True
                    and fs_js.get("budgetBytes") == 640000
                    and 0 < int(fs_js.get("bytes") or 0) <= 640000,
                    f"missingRefs={fc.get('missingReferences')} js={fs_js.get('bytes')}/{fs_js.get('budgetBytes')}",
                )
                if verify_manifest_path is not None:
                    cand_mf = json.loads(Path(verify_manifest_path).read_text(encoding="utf-8"))
                    cand_check = verify_artifact_dir_against_policy(root, site_dir, cand_mf, policy_file)
                    rec(
                        "candidate_manifest_matches_live_policy_and_artifact",
                        cand_check["ok"],
                        "; ".join(cand_check.get("errors", [])[:4]),
                    )
            except Exception as exc:
                rec("live_artifact_build_and_closure", False, str(exc))
            finally:
                shutil.rmtree(tmp_dir, ignore_errors=True)

    return {
        "ok": all(checks.values()),
        "checks": checks,
        "errors": errors,
        "livePolicySha256": live_policy_sha,
        "explicitCount": len(explicit_paths),
        "rootCount": len(root_files) if isinstance(root_files, list) else 0,
        "artifactSummary": fresh_summary,
    }


def main(argv: Optional[List[str]] = None) -> int:
    root = DEFAULT_ROOT
    r_rt = verify_run_tests_contract(root)
    r_t68 = verify_test68_r11_contract(root)
    r_r11 = verify_r11_l1_l2_freeze(root)
    r_m5c_hist = verify_historical_m5c_evidence(root)
    r_m5c_live = verify_live_publish_policy(root)
    all_ok = all(r["ok"] for r in (r_rt, r_t68, r_r11, r_m5c_hist, r_m5c_live))
    summary = {
        "ok": all_ok,
        "runTestsContract": r_rt,
        "test68R11Contract": r_t68,
        "r11L1L2Freeze": r_r11,
        "m5cHistoricalEvidence": r_m5c_hist,
        "m5cLivePolicy": r_m5c_live,
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
