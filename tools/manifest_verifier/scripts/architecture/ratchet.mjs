// ratchet.mjs – generate .arch/baseline.json based on current violations
import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";
import logger from "./logger.mjs";

const ROOT = path.resolve(process.cwd());
const ARCH_DIR = path.join(ROOT, ".arch");
const baselinePath = path.join(ARCH_DIR, "baseline.json");

function runJsonTool(cmd, args) {
  try {
    const out = execFileSync(cmd, args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return out ? JSON.parse(out) : null;
  } catch (e) {
    const stdout = e?.stdout ? String(e.stdout).trim() : "";
    if (stdout) {
      try {
        return JSON.parse(stdout);
      } catch (_) {
        return null;
      }
    }
    return null;
  }
}

// Run dependency-cruiser against the repository root or src if present
const cruiseTarget = fs.existsSync(path.join(ROOT, "src")) ? "src" : "r2-worker/src";
const cruiseData = fs.existsSync(path.join(ROOT, cruiseTarget))
  ? runJsonTool("npx", ["--no-install", "depcruise", "--output-type", "json", cruiseTarget])
  : null;
const circularCount = cruiseData?.summary?.circular?.length || 0;

// Run semgrep for env access violations (if config exists)
const semgrepCfg = path.join(ROOT, ".semgrep", "config.yml");
const semgrepData = fs.existsSync(semgrepCfg)
  ? runJsonTool("semgrep", ["--config", semgrepCfg, "--json"])
  : null;
const envViolations = semgrepData?.results?.length || 0;

const baseline = {
  circular: circularCount,
  env_access: envViolations,
};

fs.mkdirSync(ARCH_DIR, { recursive: true });
fs.writeFileSync(baselinePath, JSON.stringify(baseline, null, 2) + "\n", "utf8");
logger.info(`Wrote baseline to ${baselinePath}`);
