#!/usr/bin/env python3
"""Standalone Test Runner for Numina Manifest Verifier E2E Test Suite.

Executes all 4 Tiers:
- Tier 1: Feature Coverage (40 test cases across 8 features)
- Tier 2: Boundary & Corner Cases (13 test cases)
- Tier 3: Cross-Feature Combinations (12 test cases)
- Tier 4: Real-World Scenarios (5 multi-step scenarios)

Usage:
    ~/.config/gcloud/virtenv/bin/python3.14 tests/e2e/run_tests.py
    ~/.config/gcloud/virtenv/bin/python3.14 tests/e2e/run_tests.py --tier 1
    ~/.config/gcloud/virtenv/bin/python3.14 tests/e2e/run_tests.py --verbose
"""

import argparse
import os
import sys
import time
import unittest
from pathlib import Path

# Add project root to sys.path
PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from tests.e2e.test_tier1_feature_coverage import (
    TestTier1CheckFeature,
    TestTier1CreateFeature,
    TestTier1CryptographicSelfTestFeature,
    TestTier1DedicatedRuntimeFeature,
    TestTier1HybridPqcFeature,
    TestTier1PublicKeyMultiFormatFeature,
    TestTier1SignFeature,
    TestTier1VerifyFeature,
    TestTier1WorkspaceAnchoringFeature,
)
from tests.e2e.test_tier2_boundaries import TestTier2Boundaries
from tests.e2e.test_tier3_combinations import TestTier3Combinations
from tests.e2e.test_tier4_scenarios import TestTier4RealWorldScenarios


TIER_MAP = {
    1: [
        TestTier1CheckFeature,
        TestTier1CreateFeature,
        TestTier1SignFeature,
        TestTier1VerifyFeature,
        TestTier1CryptographicSelfTestFeature,
        TestTier1DedicatedRuntimeFeature,
        TestTier1PublicKeyMultiFormatFeature,
        TestTier1WorkspaceAnchoringFeature,
        TestTier1HybridPqcFeature,
    ],
    2: [TestTier2Boundaries],
    3: [TestTier3Combinations],
    4: [TestTier4RealWorldScenarios],
}

TIER_NAMES = {
    1: "Tier 1: Feature Coverage (Isolated Happy-Paths)",
    2: "Tier 2: Boundary & Corner Cases (Tamper/Corruption/Errors)",
    3: "Tier 3: Cross-Feature Combinations (Pairwise Interoperability)",
    4: "Tier 4: Real-World Application Scenarios (Multi-Step Workloads)",
}


def build_suite(tier: int = 0) -> unittest.TestSuite:
    loader = unittest.TestLoader()
    suite = unittest.TestSuite()
    tiers = [tier] if tier in TIER_MAP else [1, 2, 3, 4]

    for t in tiers:
        for test_class in TIER_MAP[t]:
            suite.addTests(loader.loadTestsFromTestCase(test_class))
    return suite


def run_tier(tier: int, verbosity: int = 1) -> Tuple[int, int, int, float]:
    loader = unittest.TestLoader()
    suite = unittest.TestSuite()
    for test_class in TIER_MAP[tier]:
        suite.addTests(loader.loadTestsFromTestCase(test_class))

    runner = unittest.TextTestRunner(verbosity=verbosity)
    start_time = time.time()
    result = runner.run(suite)
    duration = time.time() - start_time

    total = result.testsRun
    failed = len(result.failures) + len(result.errors)
    passed = total - failed
    return total, passed, failed, duration


def main():
    parser = argparse.ArgumentParser(description="Numina Manifest Verifier E2E Test Runner")
    parser.add_argument("--tier", type=int, choices=[1, 2, 3, 4], default=0, help="Run a specific tier (default: all)")
    parser.add_argument("-v", "--verbose", action="store_true", help="Verbose test execution")
    args = parser.parse_args()

    verbosity = 2 if args.verbose else 1
    selected_tiers = [args.tier] if args.tier in TIER_MAP else [1, 2, 3, 4]

    print("=" * 78)
    print(" NUMINA MANIFEST VERIFIER — OPAQUE-BOX E2E TEST RUNNER")
    print(f" Python Runtime: {sys.executable} (v{sys.version.split()[0]})")
    print(f" Workspace Root: {PROJECT_ROOT}")
    print("=" * 78)

    summary = []
    total_all = 0
    passed_all = 0
    failed_all = 0
    start_all = time.time()

    for tier_num in selected_tiers:
        tier_title = TIER_NAMES[tier_num]
        print(f"\n>>> Running {tier_title}...")
        total, passed, failed, dur = run_tier(tier_num, verbosity=verbosity)
        status = "PASSED" if failed == 0 else "FAILED"
        summary.append((tier_num, tier_title, total, passed, failed, dur, status))
        total_all += total
        passed_all += passed
        failed_all += failed

    total_duration = time.time() - start_all

    print("\n" + "=" * 78)
    print(" E2E TEST EXECUTION SUMMARY")
    print("=" * 78)
    print(f"{'Tier':<8} {'Description':<42} {'Tests':<7} {'Pass':<6} {'Fail':<6} {'Status':<8}")
    print("-" * 78)
    for tier_num, title, tot, pas, fai, dur, stat in summary:
        short_title = title.split(":")[1].split("(")[0].strip()
        print(f"Tier {tier_num:<3} {short_title:<42} {tot:<7} {pas:<6} {fai:<6} {stat:<8}")
    print("-" * 78)
    overall_status = "ALL PASSED (100%)" if failed_all == 0 else f"{failed_all} FAILED"
    print(f"{'TOTAL':<8} {'All Executed Tiers':<42} {total_all:<7} {passed_all:<6} {failed_all:<6} {overall_status:<8}")
    print(f"Elapsed Time: {total_duration:.3f} seconds")
    print("=" * 78)

    sys.exit(0 if failed_all == 0 else 1)


if __name__ == "__main__":
    from typing import Tuple
    main()
