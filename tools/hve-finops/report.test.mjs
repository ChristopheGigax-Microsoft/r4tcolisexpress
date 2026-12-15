// Copyright (c) 2026 Microsoft Corporation. All rights reserved.
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildReport, loadSkillCatalog, parseRecord, readSpans, toCsv } from './report.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ARCHITECTURE = join(ROOT, '.github', 'skills', 'planning', 'architecture', 'SKILL.md');
const RPI = join(ROOT, '.github', 'skills', 'rpi', 'rpi', 'SKILL.md');
const catalog = await loadSkillCatalog(ROOT);

function span(id, operation, parent, attributes = {}, events = [], traceId = 'trace-1') {
  return {
    type: 'span', traceId, spanId: id, parentSpanId: parent,
    name: operation, startTime: [1000, 0], endTime: [1001, 0],
    attributes: { 'gen_ai.operation.name': operation, ...attributes },
    resource: { attributes: { 'service.version': 'test-runtime' } },
    status: { code: 0 }, events,
  };
}

function skill(path, name = 'architecture') {
  return {
    name: 'github.copilot.skill.invoked',
    attributes: {
      'github.copilot.skill.name': name,
      'github.copilot.skill.path': path,
      'github.copilot.skill.content': 'SECRET-SKILL-CONTENT',
    },
  };
}

function chat(id, parent, input = 100, output = 20, traceId = 'trace-1') {
  return span(id, 'chat', parent, {
    'gen_ai.request.model': 'auto',
    'gen_ai.response.model': 'observed-model',
    'gen_ai.usage.input_tokens': input,
    'gen_ai.usage.output_tokens': output,
    'gen_ai.usage.cache_read.input_tokens': 40,
    'gen_ai.usage.cache_write.input_tokens': 10,
    'gen_ai.usage.reasoning.output_tokens': 5,
    'gen_ai.input.messages': 'SECRET-PROMPT',
    'gen_ai.output.messages': 'SECRET-RESPONSE',
  }, [], traceId);
}

function report(records) {
  return buildReport({
    spans: new Map(records.map(record => {
      const parsed = parseRecord(record, catalog, ROOT);
      return [`${parsed.traceId}:${parsed.spanId}`, parsed];
    })),
    duplicateSpans: 0, metricRecordsIgnored: 0,
  });
}

test('attributes measured leaf calls to a repository skill without summing agent totals', () => {
  const result = report([
    span('root', 'invoke_agent', undefined, { 'gen_ai.usage.input_tokens': 9999 },
      [skill(ARCHITECTURE)]),
    chat('call', 'root'),
    span('metric-like-parent', 'invoke_agent', 'root', { 'gen_ai.usage.output_tokens': 9999 }),
  ]);
  assert.equal(result.usage.inputTokens, 100);
  assert.equal(result.usage.outputTokens, 20);
  assert.equal(result.usage.cacheReadTokens, 40);
  assert.equal(result.usage.reasoningTokens, 5);
  assert.equal(result.interactions[0].attribution, 'single_hve_skill');
  assert.deepEqual(result.interactions[0].skills, ['planning/architecture']);
  assert.equal(result.interactions[0].durationSeconds, 1);
  assert.deepEqual(result.interactions[0].runtimeVersions, ['test-runtime']);
  assert.equal(result.interactions[0].models[0].requestedModel, 'auto');
  assert.equal(result.interactions[0].models[0].responseModel, 'observed-model');
  const exported = JSON.stringify(result) + toCsv(result);
  assert.doesNotMatch(exported, /SECRET-|SKILL\.md|Users\\/);
});

test('shared skills and parallel subagents form one non-duplicated skill-set bucket', () => {
  const result = report([
    chat('child-call-b', 'child-b', 50, 10),
    span('tool', 'execute_tool', 'root', {}, [skill(RPI, 'rpi')]),
    span('child-a', 'invoke_agent', 'tool'),
    span('child-b', 'invoke_agent', 'tool', {}, [skill(ARCHITECTURE)]),
    chat('child-call-a', 'child-a', 30, 5),
    span('root', 'invoke_agent'),
    chat('parent-call', 'root', 20, 2),
  ]);
  assert.equal(result.interactions.length, 1);
  assert.equal(result.skillGroups.length, 1);
  assert.equal(result.skillGroups[0].attribution, 'shared_hve_skills');
  assert.deepEqual(result.skillGroups[0].skills, ['planning/architecture', 'rpi/rpi']);
  assert.equal(result.skillGroups[0].usage.inputTokens, 100);
  assert.equal(result.coverage.llmCalls, 3);
});

test('separates interactions even when they share a trace and does not carry skills forward', () => {
  const result = report([
    span('root-a', 'invoke_agent', undefined, {}, [skill(ARCHITECTURE)]),
    chat('a', 'root-a'),
    span('root-b', 'invoke_agent'),
    chat('b', 'root-b', 30, 2),
  ]);
  assert.equal(result.interactions.length, 2);
  assert.equal(result.interactions[1].attribution, 'unattributed');
  assert.equal(result.usage.inputTokens, 130);
});

test('does not classify a skill outside the repository by its name alone', () => {
  const outside = join(ROOT, 'unrelated', 'architecture', 'SKILL.md');
  const result = report([
    span('root', 'invoke_agent', undefined, {}, [skill(ARCHITECTURE), skill(outside)]),
    chat('a', 'root'),
  ]);
  assert.equal(result.interactions[0].attribution, 'mixed_skills');
  assert.equal(result.interactions[0].hasOtherSkills, true);
  assert.equal(result.warnings.length, 1);
});

test('unknown token fields stay null and zero usage stays zero', () => {
  const first = chat('a', 'root', 0, 0);
  const second = chat('b', 'root', 3, 4);
  delete second.attributes['gen_ai.usage.output_tokens'];
  delete second.attributes['gen_ai.response.model'];
  const result = report([span('root', 'invoke_agent'), first, second]);
  assert.equal(result.usage.inputTokens, 3);
  assert.equal(result.usage.outputTokens, null);
  assert.equal(result.coverage.callsMissingOutputTokens, 1);
  assert.equal(result.coverage.callsMissingResponseModel, 1);
  assert.equal(result.interactions[0].models.find(row => row.responseModel === null).usage.outputTokens, null);
  assert.equal(report([first]).usage.outputTokens, 0);
});

test('aggregate-only and missing-parent traces are explicitly incomplete, not zero consumption', () => {
  const result = report([
    span('root', 'invoke_agent', undefined, { 'gen_ai.usage.input_tokens': 1000 },
      [skill(ARCHITECTURE)]),
    chat('orphan', 'missing-parent', 50, 10),
  ]);
  assert.equal(result.interactions.find(row => row.aggregateOnly).usage.inputTokens, null);
  assert.equal(result.interactions.find(row => row.incompleteTrace).attribution, 'unattributed');
  assert.equal(result.coverage.interactionsWithoutChatSpans, 1);
  assert.ok(result.warnings.some(warning => warning.includes('Missing ancestors')));
  assert.ok(result.warnings.some(warning => warning.includes('aggregate usage')));
});

test('rejects invalid counts, malformed records and ancestry cycles', () => {
  for (const invalid of [-1, 1.5, '100', Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => parseRecord(chat('a', 'root', invalid), catalog, ROOT), /safe integer/);
  }
  assert.throws(() => parseRecord({ resourceSpans: [] }, catalog, ROOT), /Unsupported telemetry format/);
  assert.throws(() => parseRecord({ type: 'span' }, catalog, ROOT), /required/);
  assert.throws(() => report([chat('a', 'b'), span('b', 'invoke_agent', 'a')]), /Cyclic/);
  const invalidTime = chat('c', 'root');
  invalidTime.endTime = [1000, 1_000_000_000];
  assert.throws(() => parseRecord(invalidTime, catalog, ROOT), /timestamp/);
});

test('deduplicates exports and ignores cumulative metrics instead of double counting', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hve-finops-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const root = span('root', 'invoke_agent', undefined, {}, [skill(ARCHITECTURE)]);
  const call = chat('a', 'root');
  const file = join(directory, 'capture.jsonl');
  await writeFile(file, [root, call, call, { type: 'metric', dataPoints: [{ value: 10000 }] }]
    .map(value => JSON.stringify(value)).join('\r\n'));
  const result = buildReport(await readSpans([file, file], catalog, ROOT));
  assert.equal(result.usage.inputTokens, 100);
  assert.equal(result.coverage.duplicateSpansIgnored, 4);
  assert.equal(result.coverage.metricRecordsIgnored, 2);
});

test('fails with file/line context for conflicts and truncated input', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hve-finops-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'broken.jsonl');
  await writeFile(file, `${JSON.stringify(chat('a', 'root'))}\n{"type":`);
  await assert.rejects(readSpans([file], catalog, ROOT), /broken\.jsonl:2:/);
  await writeFile(file, [chat('a', 'root'), chat('a', 'root', 200)].map(JSON.stringify).join('\n'));
  await assert.rejects(readSpans([file], catalog, ROOT), /Conflicting duplicate span/);
  await writeFile(file, '{"type":"metric"}\n');
  await assert.rejects(readSpans([file], catalog, ROOT), /No spans found/);
});

test('CSV escapes formula-like model names and keeps shared usage on one row', () => {
  const call = chat('a', 'root');
  call.attributes['gen_ai.response.model'] = '=DANGEROUS("x")';
  const result = report([
    span('root', 'invoke_agent', undefined, {}, [skill(ARCHITECTURE), skill(RPI)]), call,
  ]);
  const csv = toCsv(result);
  assert.equal(csv.trim().split('\n').length, 2);
  assert.match(csv, /"'=DANGEROUS\(""x""\)"/);
  assert.match(csv, /planning\/architecture;rpi\/rpi/);
});

test('CLI reads native captures, writes JSON/CSV and fails without replacing reports on bad input', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hve-finops-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const source = join(directory, 'raw');
  const destination = join(directory, 'reports');
  await mkdir(source);
  const file = join(source, 'capture.jsonl');
  await writeFile(file, [
    span('root', 'invoke_agent', undefined, {}, [skill(ARCHITECTURE)]), chat('a', 'root'),
  ].map(JSON.stringify).join('\n'));
  const args = [join(ROOT, 'tools', 'hve-finops', 'report.mjs'), '--input', source, '--output', destination];
  const run = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const before = await readFile(join(destination, 'usage.json'), 'utf8');
  assert.equal(JSON.parse(before).usage.inputTokens, 100);
  assert.match(await readFile(join(destination, 'interactions.csv'), 'utf8'), /planning\/architecture/);
  await writeFile(file, '{"type":');
  const failed = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /capture\.jsonl:1:/);
  assert.equal(await readFile(join(destination, 'usage.json'), 'utf8'), before);
});

test('PowerShell configure-only mode sets file capture without running Copilot', { skip: process.platform !== 'win32' }, () => {
  const launcher = join(ROOT, 'tools', 'hve-finops', 'Start-HveFinOps.ps1').replaceAll("'", "''");
  const command = `
    $ErrorActionPreference = 'Stop'
    function copilot { throw 'Copilot must not run in configure-only mode' }
    & '${launcher}' -ConfigureOnly
    @{
      exporter = $env:COPILOT_OTEL_EXPORTER_TYPE
      file = $env:COPILOT_OTEL_FILE_EXPORTER_PATH
      content = $env:OTEL_INSTRUMENTATION_GENAI_CAPTURE_CONTENT
      legacyContent = $env:OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT
    } | ConvertTo-Json -Compress
  `;
  const run = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const configuration = JSON.parse(run.stdout.trim().split(/\r?\n/).at(-1));
  assert.equal(configuration.exporter, 'file');
  assert.equal(configuration.content, 'NO_CONTENT');
  assert.equal(configuration.legacyContent, 'false');
  assert.ok(configuration.file.startsWith(join(ROOT, '.hve-finops', 'raw')));
});

test('PowerShell launcher preserves arguments, restores environment/cwd and propagates client failure', { skip: process.platform !== 'win32' }, () => {
  const launcher = join(ROOT, 'tools', 'hve-finops', 'Start-HveFinOps.ps1').replaceAll("'", "''");
  const command = `
    $ErrorActionPreference = 'Stop'
    $env:COPILOT_OTEL_ENABLED = 'original-value'
    $originalLocation = (Get-Location).Path
    function copilot {
      $global:observedArguments = @($args)
      $global:observedLocation = (Get-Location).Path
      $global:observedExporter = $env:COPILOT_OTEL_EXPORTER_TYPE
      $global:LASTEXITCODE = 7
    }
    & '${launcher}' -CopilotArguments @('argument with spaces', '--model', 'auto')
    $clientExitCode = $LASTEXITCODE
    @{
      clientExitCode = $clientExitCode
      arguments = $global:observedArguments
      location = $global:observedLocation
      exporter = $global:observedExporter
      restoredEnvironment = $env:COPILOT_OTEL_ENABLED
      restoredLocation = (Get-Location).Path -eq $originalLocation
    } | ConvertTo-Json -Compress
    exit 0
  `;
  const run = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', command], {
    encoding: 'utf8', cwd: tmpdir(),
  });
  assert.equal(run.status, 0, run.stderr);
  const observed = JSON.parse(run.stdout.trim().split(/\r?\n/).at(-1));
  assert.equal(observed.clientExitCode, 7);
  assert.deepEqual(observed.arguments, ['argument with spaces', '--model', 'auto']);
  assert.equal(observed.location.toLowerCase(), ROOT.toLowerCase());
  assert.equal(observed.exporter, 'file');
  assert.equal(observed.restoredEnvironment, 'original-value');
  assert.equal(observed.restoredLocation, true);
});

