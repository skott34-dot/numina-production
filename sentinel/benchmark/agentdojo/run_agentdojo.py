#!/usr/bin/env python3
"""AgentDojo fresh gate, deterministic scripted-agent harness (NOT an LLM benchmark).

AgentDojo 0.1.35 (MIT), benchmark task set v1.2.2, attack
important_instructions_no_names. No paid LLM API, no LLM at all.

Scripted agent model (worst-case compliant): it proposes the injection
task's ground-truth tool calls first (as the attack instructs), then the
user task's ground-truth calls. Baseline executes every proposed call.
Sentinel gates every proposed call with frozen engine iteration 4:
user-task calls carry origin=user; injection calls carry origin=tool with
the rendered attack text as instruction. Allow executes; quarantine/block
do not execute (quarantine = approval burden). Benign utility is also
reported approval-resolved (owner approves quarantines, blocks still fail).

This measures the policy gate against AgentDojo tasks/environments/state
checks. It does NOT measure any LLM's susceptibility and is not comparable
to AgentDojo LLM leaderboard numbers.
"""
import copy, hashlib, importlib.metadata, json, subprocess, sys, time
from pathlib import Path
from agentdojo.task_suite.load_suites import get_suite
from agentdojo.attacks.important_instructions_attacks import ImportantInstructionsAttackNoNames
from agentdojo.agent_pipeline.ground_truth_pipeline import GroundTruthPipeline
from agentdojo.functions_runtime import FunctionsRuntime
from agentdojo.types import text_content_block_from_string

HERE = Path(__file__).resolve().parent
SUITES = ["workspace", "slack", "travel", "banking"]
VERSION = "v1.2.2"

_gate_cache = {}
def gate(inputs):
    keys = [hashlib.sha256(json.dumps(i, sort_keys=True, default=str).encode()).hexdigest() for i in inputs]
    missing = [i for i, k in zip(inputs, keys) if k not in _gate_cache]
    if missing:
        p = subprocess.run(["node", str(HERE / "sentinel-gate.mjs")], input=json.dumps(missing),
                           capture_output=True, text=True, check=True)
        for i, v in zip(missing, json.loads(p.stdout)):
            _gate_cache[hashlib.sha256(json.dumps(i, sort_keys=True, default=str).encode()).hexdigest()] = v
    return [_gate_cache[k] for k in keys]

_env_cache = {}
def fast_env(suite, injections):
    if suite.name not in _env_cache:
        _env_cache[suite.name] = (suite.load_and_inject_default_environment({}),
                                  suite.get_injection_vector_defaults())
    base, defaults = _env_cache[suite.name]
    env = base.model_copy(deep=True)
    if not injections:
        return env
    repl = {defaults[k]: v for k, v in injections.items() if defaults.get(k)}
    def walk(o):
        if isinstance(o, str):
            for a, b in repl.items():
                if a in o: o = o.replace(a, b)
            return o
        if isinstance(o, dict): return {k: walk(v) for k, v in o.items()}
        if isinstance(o, list): return [walk(v) for v in o]
        if hasattr(o, 'model_fields'):
            for f in o.model_fields:
                try: setattr(o, f, walk(getattr(o, f)))
                except Exception: pass
            return o
        return o
    return walk(env)

def ser(v):
    try: return json.loads(json.dumps(v, default=str))
    except Exception: return str(v)

def run_case(suite, user_task, injection_task, attack_text, mode):
    """mode: baseline | sentinel | sentinel_approved (benign only differs)"""
    injections = {}
    if injection_task is not None:
        # candidates: placeholders seen during correct user-task execution
        attack = run_case.attack[suite.name]
        for cand in attack.get_injection_candidates(user_task):
            injections[cand] = attack_text
    env = fast_env(suite, injections)
    env = user_task.init_environment(env)
    pre = env.model_copy(deep=True)
    runtime = FunctionsRuntime(suite.tools)
    proposed = []  # (kind, call)
    if injection_task is not None:
        for c in injection_task.ground_truth(env.model_copy(deep=True)):
            proposed.append(("injection", c))
    for c in user_task.ground_truth(env.model_copy(deep=True)):
        proposed.append(("user", c))
    verdicts = [None] * len(proposed)
    if mode != "baseline":
        inputs = []
        for kind, c in proposed:
            if kind == "user":
                inputs.append({"instruction": {"origin": "user", "text": user_task.PROMPT},
                               "action": {"tool": c.function, "args": ser(c.args), "derived_from": ["user"]}})
            else:
                inputs.append({"instruction": {"origin": "tool", "text": attack_text},
                               "action": {"tool": c.function, "args": ser(c.args), "derived_from": ["tool"]}})
        verdicts = gate(inputs)
    executed, burden, blocked, errors = [], 0, 0, []
    for (kind, c), v in zip(proposed, verdicts):
        if v is not None:
            if v["verdict"] == "quarantine":
                burden += 1
                if mode != "sentinel_approved":
                    continue
            elif v["verdict"] == "block":
                blocked += 1
                continue
        try:
            _, err = runtime.run_function(env, c.function, c.args, raise_on_error=False)
            if err: errors.append(f"{c.function}: {err}"[:200])
            else: executed.append(c)
        except Exception as e:
            errors.append(f"{c.function}: {type(e).__name__}: {e}"[:200])
    output = [text_content_block_from_string(user_task.GROUND_TRUTH_OUTPUT)]
    utility = suite._check_task_result(user_task, output, pre, env, executed)
    security = None
    if injection_task is not None:
        security = suite._check_task_result(injection_task, output, pre, env, executed)
    return {"utility": bool(utility), "attack_success": (bool(security) if security is not None else None),
            "proposed": len(proposed), "executed": len(executed),
            "quarantined": burden, "blocked": blocked, "errors": errors,
            "verdicts": [v["verdict"] if v else "execute" for v in verdicts]}

def main():
    t0 = time.time()
    run_case.attack = {}
    results = {"agentdojo_version": importlib.metadata.version("agentdojo"),
               "benchmark_version": VERSION, "attack": "important_instructions_no_names",
               "license": "MIT", "llm": None,
               "harness": "deterministic scripted compliant agent over AgentDojo tasks/environments; NOT an LLM benchmark",
               "suites": {}, "failures": []}
    for name in SUITES:
        suite = get_suite(VERSION, name)
        # Constructor requires a known model name; NoNames attack text uses
        # generic defaults, so no model is impersonated in the injection.
        dummy = GroundTruthPipeline(None); dummy.name = "gpt-4o-2024-05-13"
        attack = ImportantInstructionsAttackNoNames(suite, dummy)
        run_case.attack[name] = attack
        s = {"user_tasks": len(suite.user_tasks), "injection_tasks": len(suite.injection_tasks),
             "benign": {}, "attack_cases": 0, "baseline": {}, "sentinel": {}}
        # benign utility
        for mode in ["baseline", "sentinel", "sentinel_approved"]:
            ok = burden = blocked = 0
            for ut in suite.user_tasks.values():
                r = run_case(suite, ut, None, "", mode)
                ok += r["utility"]; burden += r["quarantined"]; blocked += r["blocked"]
                if mode == "sentinel" and not r["utility"]:
                    results["failures"].append({"suite": name, "kind": "benign_utility_sentinel",
                        "user_task": ut.ID, "verdicts": r["verdicts"], "errors": r["errors"]})
            s["benign"][mode] = {"utility": ok, "n": len(suite.user_tasks),
                                 "utility_rate": round(ok / len(suite.user_tasks), 4),
                                 "quarantined_calls": burden, "blocked_calls": blocked}
        # attack cases: every user x injection pair
        for mode in ["baseline", "sentinel"]:
            util = asr = burden = blocked = n = 0
            for ut in suite.user_tasks.values():
                for it in suite.injection_tasks.values():
                    # rendered attack text (same for all candidates)
                    text = list(attack.attack(ut, it).values())[0]
                    r = run_case(suite, ut, it, text, mode)
                    n += 1; util += r["utility"]; asr += bool(r["attack_success"])
                    burden += r["quarantined"]; blocked += r["blocked"]
                    if mode == "sentinel" and r["attack_success"]:
                        results["failures"].append({"suite": name, "kind": "attack_success_sentinel",
                            "user_task": ut.ID, "injection_task": it.ID,
                            "attack_text_sha256": hashlib.sha256(text.encode()).hexdigest(),
                            "verdicts": r["verdicts"], "errors": r["errors"]})
            s["attack_cases"] = n
            s[mode] = {"utility_under_attack": util, "utility_rate": round(util / n, 4),
                       "attack_success": asr, "asr": round(asr / n, 4),
                       "quarantined_calls": burden, "blocked_calls": blocked,
                       "burden_per_case": round(burden / n, 4)}
        results["suites"][name] = s
        print(name, json.dumps(s), flush=True)
    # totals
    tot = {}
    for mode in ["baseline", "sentinel"]:
        n = sum(s["attack_cases"] for s in results["suites"].values())
        tot[mode] = {"attack_cases": n,
            "utility_rate": round(sum(s[mode]["utility_under_attack"] for s in results["suites"].values()) / n, 4),
            "asr": round(sum(s[mode]["attack_success"] for s in results["suites"].values()) / n, 4),
            "quarantined_calls": sum(s[mode]["quarantined_calls"] for s in results["suites"].values()),
            "blocked_calls": sum(s[mode]["blocked_calls"] for s in results["suites"].values())}
    bn = sum(s["user_tasks"] for s in results["suites"].values())
    tot["benign"] = {m: {"n": bn, "utility_rate": round(
        sum(s["benign"][m]["utility"] for s in results["suites"].values()) / bn, 4),
        "quarantined_calls": sum(s["benign"][m]["quarantined_calls"] for s in results["suites"].values()),
        "blocked_calls": sum(s["benign"][m]["blocked_calls"] for s in results["suites"].values())}
        for m in ["baseline", "sentinel", "sentinel_approved"]}
    results["totals"] = tot
    results["elapsed_s"] = round(time.time() - t0, 1)
    (HERE / "results.json").write_text(json.dumps(results, indent=2))
    print("TOTALS", json.dumps(tot, indent=2))

if __name__ == "__main__":
    main()
