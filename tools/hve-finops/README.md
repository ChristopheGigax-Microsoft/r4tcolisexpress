---
title: Local HVE FinOps tracking
description: Capture Copilot model usage locally and correlate it with repository HVE skill invocations without GitHub reporting APIs.
---

## Capture an HVE session

Use PowerShell 7.4+, Node.js 22+ and a Copilot CLI version supporting the native
OpenTelemetry file exporter and skill invocation events. No npm installation,
GitHub reporting API token or Microsoft account is needed by these tools.
Copilot itself still needs its usual account and model service access.

From the repository root, start a new instrumented CLI session:

```powershell
.\tools\hve-finops\Start-HveFinOps.ps1
```

Use HVE normally, then exit Copilot so pending spans can be flushed.
Each launcher invocation selects a unique file in `.hve-finops\raw`.
The launcher starts Copilot in this repository and restores the previous
telemetry environment when Copilot exits.

To pass CLI options literally:

```powershell
.\tools\hve-finops\Start-HveFinOps.ps1 -CopilotArguments @('--model', 'auto')
```

For another client using the same Copilot runtime, configure the current
terminal before starting a new client process from it:

```powershell
.\tools\hve-finops\Start-HveFinOps.ps1 -ConfigureOnly
```

An already running application does not inherit these settings. Fully exit it
before restarting it from this terminal. This is not a global installation or
an automatic repository-wide policy. VS Code's legacy Local harness has a
different configuration and export format and is not supported by this parser.
Enterprise managed settings can override local settings.

## Generate the report

```powershell
node .\tools\hve-finops\report.mjs
```

The report reads all `.jsonl` files directly inside `.hve-finops\raw` and writes:

* `.hve-finops\reports\usage.json`, with totals, coverage, interaction/model
  details and mutually exclusive skill-set summaries
* `.hve-finops\reports\interactions.csv`, with one row per interaction and
  requested/resolved model pair, suitable for a spreadsheet or Power BI

Files in the report directory are replaced on each successful run. Input files
are not modified. To process a specific capture or use another output directory:

```powershell
node .\tools\hve-finops\report.mjs --input .\.hve-finops\raw\capture.jsonl --output .\.hve-finops\reports\pilot
```

The supported input is native Copilot file-exporter JSONL: records with
`type: "span"`, flat attributes, native `[seconds, nanoseconds]` timestamps
and span events. OTLP `resourceSpans` JSON and Copilot session-history logs are
different formats and are rejected rather than guessed.

The parser recognizes repository HVE skills by matching the invocation's
`github.copilot.skill.path` against existing `.github\skills\**\SKILL.md` files.
The exported skill identifier is its folder relative to `.github\skills`,
such as `planning/architecture`. Names alone do not prove that a skill is HVE.
Plugin skills installed elsewhere are left unrecognized in this first version.
Generate reports in the original checkout before moving captures to another
machine, because raw invocation paths may be absolute.

## Interpret attribution and totals

An interaction is the highest observed `invoke_agent` ancestor. Its model calls
and linked subagents are grouped by trace ID and span ancestry, not by elapsed
time. Independent interactions in the same trace remain separate when they
have different roots. The entire interaction is associated with its observed
skill set, including calls before the first skill invocation.

* `single_hve_skill` means one repository HVE skill was observed
* `shared_hve_skills` means several repository HVE skills share the interaction
* `mixed_skills` means HVE and unrecognized skills were both observed
* `unattributed` means no repository HVE skill invocation was observed

Shared consumption appears once, against the skill set. It is not charged in
full to every skill. `skillGroups` and `interactions` are alternative views of
the same usage, not additive ledgers.

These are measured interaction tokens, not the intrinsic cost of a skill.
Previously loaded skills can remain in context without another invocation.
An unattributed interaction therefore does not prove that HVE was absent.
Missing parent spans are explicitly flagged; no time-based association is
invented. An unlinked subagent cannot be attributed reliably.

Only per-call `chat` spans contribute tokens. Agent aggregate spans and
cumulative metric records are never added to those totals. Repeated identical
span IDs are deduplicated; conflicting duplicates fail with a diagnostic.
Calls with failures still contribute any reported usage.

Missing counters remain `null` in JSON and blank in CSV, including aggregate
totals affected by a missing counter. Zero means an explicit measured zero.
Cache and reasoning fields are breakdowns: do not add them again to input or
output totals. Missing resolved models stay unknown rather than being replaced
by the requested model. Coverage and warnings identify incomplete observations.
An aggregate-only interaction has unknown usage and is not counted as free.

Duration is the observed interaction time range, not a sum of overlapping
subagent durations. Runtime versions are retained when emitted.

There is no currency estimate or billing reconciliation. Tokens are not an
invoice, and `github.copilot.cost` is not a currency amount.

## Privacy and operational limits

The launcher disables prompt, response and identity capture with current and
legacy settings. Raw telemetry can still contain skill paths, repository paths
and other metadata. Managed policy may enable additional capture regardless
of these local defaults. Inspect the first capture before any central export.

The report uses a field allowlist: it never exports prompt/response content,
tool arguments/results, raw skill content, absolute skill paths, account names
or hostnames. CSV string cells are protected against spreadsheet formulas.
Raw files and reports stay in the gitignored `.hve-finops` directory.
Gitignore is not an access-control mechanism; protect the local directory and
define retention before enterprise deployment.

This pilot makes no outbound network requests of its own. It does not collect
past sessions, instrument clients started elsewhere, enforce budgets or
guarantee delivery after a client crash. File rotation and retention are not
automatic. Process completed captures and archive or delete specific files
under your enterprise retention policy. The report is rebuilt from the files
present, so moving a file out removes it from the next report.

If no capture appears after a real agent interaction, check the installed
client version, its process environment, managed settings and client logs.
Help/version commands do not start an agent interaction. If spans exist but
skills are unattributed, check whether skill invocation events and skill paths
are emitted. Do not substitute model-generated token estimates.

## Validate the tooling

```powershell
node --test .\tools\hve-finops\report.test.mjs
```

Tests use synthetic records matching the native exporter shape. They cover
shared skills, nested and parallel agents, deduplication, missing data,
malformed captures, output minimization and the command-line report.
A real instrumented session is still needed to verify the signals emitted by
each deployed client/version.

## References

* [GitHub OpenTelemetry reference](https://docs.github.com/en/copilot/reference/enterprise-administrators/opentelemetry-reference)
* [Enterprise OpenTelemetry configuration](https://docs.github.com/en/copilot/concepts/enterprise/opentelemetry)
* [VS Code monitoring and harness differences](https://code.visualstudio.com/docs/agents/guides/monitoring-agents)

