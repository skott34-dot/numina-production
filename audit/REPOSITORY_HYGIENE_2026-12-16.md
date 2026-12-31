# Repository Hygiene Audit — 2026-12-16

## Scope and safety

This audit covers the repositories visible under the authenticated `skott34-dot` account. This first pass is structural and read-only except for this audit branch and report. No production deployment, treasury operation, signing-key change, history rewrite, or merge is authorized by this report.

Changes to application code must be made on isolated branches and submitted as pull requests. Preserve cryptographic implementations, release manifests, signatures, receipts, fixtures, and historical evidence unless a specific change is proven safe and independently verified. Never delete files solely because they are large or generated-looking.

## Initial inventory

| Repository | Default branch | Tree entries | Initial observation |
|---|---:|---:|---|
| `numina-production` | `main` | 4,905 | Canonical production source; 4,171 files, 1,073 Python files, 516 `.pyc` files; contains a checked-in `.venv312`, two approximately 39.7 MB release archives, and a 70,692-byte root `AGENTS.md`. |
| `numina-builder` | `main` | 13 | Small release/build tooling repository; includes release verifier and pinned workflow definitions. |
| `Numina-Private` | `main` |  — | Private enterprise/evidence repository; requires separate data-boundary review. |
| `sitesk` | `main` | 53 | Small site/runtime repository with release downloads and telemetry code. |
| `TradingAgents` | `main` | 179 | Python trading-agent project; inspect dependency and test configuration before edits. |
| `MiniMax-H3` | `main` | 284 | Model/source repository with large model assets and multilingual documentation; treat upstream model assets as immutable. |
| `paperclip` | `master` | 4,959 | Large TypeScript monorepo; preserve upstream history and license notices. |
| `lionagi` | `main` | 2,846 | Large Python/TypeScript/Rust project; preserve upstream history and license notices. |
| `attache` | `main` | 703 | Data-heavy dashboard/research repository. |
| `attache-private` | `main` | 703 | Its initial recursive tree is identical to `attache`; determine intended public/private ownership and deployment boundary before consolidating. |
| `Numina-Productionv2` | `main` | 1 | Contains only a 19-byte README; not a populated production successor. |
| `skott34-release-keys` | `main` | 3 | Public-key material; immutable security-sensitive repository, not a cleanup target. |

The account listing also includes archived `openclaw` and empty `desktop-tutorial`; they should not be modified without a clear purpose.

## Confirmed cleanup candidates

1. **Generated Python artifacts:** 516 tracked `.pyc` files in `numina-production`. Confirm all are reproducible caches, then remove from version control and add robust ignore rules.
2. **Virtual environment:** `manifest-verifier/.venv312` is tracked. Reproduce dependencies from a lock/requirements file and verify the clean install before removing the environment.
3. **Release archive duplication:** root and `releases/v4.0.0/` archives are both approximately 39.7 MB. Compare byte hashes and release references before removing either copy.
4. **Agent instruction sprawl:** root `AGENTS.md` is 70,692 bytes. Inventory all agent/editor instruction files, deduplicate, and migrate mechanically enforceable requirements into tests, linters, schemas, and CI. Retain concise, irreducible judgment guidance.
5. **Repository duplication:** `attache` and `attache-private` have identical initial tree sizes and paths. Compare commit histories, remotes, workflows, visibility, secrets boundaries, and intended deployment before deciding whether one should be canonical.
6. **Successor ambiguity:** `Numina-Productionv2` is effectively empty; do not redirect production references to it.

## Existing work to reconcile (do not duplicate blindly)

- PR #186, “Remove committed virtualenv and extra v4 archive,” already proposes a broad cleanup (1,142 files; 175,200 deletions). GitHub currently reports it as non-mergeable; the head commit has no combined status entries returned by the current status lookup. Review its exact diff and validate its removals before extending or replacing it.
- PR #204 is a very large, non-mergeable 2,347-file change. It must be reconciled against current `main` and its release/evidence constraints before any overlap is attempted.
- PRs #217 and #226 cover archive/envelope sealing and trusted archive authorization. Preserve their security work and review dependency/overlap before modifying related files.

## Execution sequence

1. Complete a repository-by-repository inventory of languages, package manifests, build/test commands, CI workflows, generated/vendor/model/data assets, secrets exposure, and current open PRs.
2. Establish a baseline: current default-branch SHA, CI results, tests, release verification, and known failures. Never describe unrun checks as passing.
3. For each repository, create small, isolated cleanup branches and PRs. Keep changes scoped: ignore/cache cleanup; reproducible dependency setup; source layout; documentation/instruction reduction; test/CI enforcement.
4. Prove each proposed deletion is generated/reproducible or duplicated by content hash and references. Preserve signed/historical evidence byte-for-byte.
5. Run repository-native formatters, linters, type checks, unit/integration tests, build, and release verification as applicable. Attach logs and provenance to PRs.
6. Merge only after required checks pass and the PR diff is reviewed. No direct pushes to `main`, no deployments, no financial/treasury actions.

## First target

Start with `numina-production`, because it is the canonical production source and has the clearest verified hygiene candidates. Continue with `numina-builder`, `sitesk`, and Numina-specific private repositories. Review the trading/research projects separately. Treat `paperclip`, `lionagi`, and `MiniMax-H3` as upstream projects unless a clearly owned integration layer is identified.
