// Copyright (c) 2026 Microsoft Corporation. All rights reserved.
// SPDX-License-Identifier: MIT

import { createReadStream } from 'node:fs';
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TOKEN_FIELDS = {
  inputTokens: 'gen_ai.usage.input_tokens',
  outputTokens: 'gen_ai.usage.output_tokens',
  cacheReadTokens: 'gen_ai.usage.cache_read.input_tokens',
  cacheWriteTokens: 'gen_ai.usage.cache_write.input_tokens',
  reasoningTokens: 'gen_ai.usage.reasoning.output_tokens',
};

function object(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  return value;
}

function optionalText(value, label) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${label} must be a non-empty string`);
  }
  return value;
}

function tokenCount(value, label) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative safe integer`);
  }
  return value;
}

function timestamp(value, label) {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || value.length !== 2
      || !value.every(part => Number.isSafeInteger(part) && part >= 0)
      || value[1] >= 1_000_000_000) {
    throw new Error(`${label} must be a native [seconds, nanoseconds] timestamp`);
  }
  const milliseconds = value[0] * 1000 + value[1] / 1_000_000;
  if (!Number.isFinite(new Date(milliseconds).getTime())) throw new Error(`Invalid ${label}`);
  return milliseconds;
}

function canonicalPath(value) {
  const normalized = value.replace(/[\\/]/g, sep);
  const absolute = resolve(normalized);
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute;
}

export async function loadSkillCatalog(repositoryRoot) {
  const root = join(repositoryRoot, '.github', 'skills');
  const catalog = new Map();
  async function visit(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const location = join(directory, entry.name);
      if (entry.isDirectory()) await visit(location);
      else if (entry.isFile() && entry.name === 'SKILL.md') {
        catalog.set(canonicalPath(location), relative(root, directory).split(sep).join('/'));
      }
    }
  }
  await visit(root);
  if (catalog.size === 0) throw new Error('No repository HVE skills found in .github\\skills');
  return catalog;
}

// Native Copilot's file exporter writes flat span records, not OTLP resourceSpans.
export function parseRecord(record, catalog, repositoryRoot) {
  object(record, 'JSONL record');
  if (record.type === 'metric') return null;
  if (record.type !== 'span') {
    throw new Error('Unsupported telemetry format: expected native Copilot type="span" or "metric" JSONL');
  }
  const traceId = optionalText(record.traceId, 'traceId');
  const spanId = optionalText(record.spanId, 'spanId');
  if (!traceId || !spanId) throw new Error('Span traceId and spanId are required');
  const attributes = object(record.attributes ?? {}, 'span attributes');
  const resource = object(record.resource?.attributes ?? {}, 'resource attributes');
  const start = timestamp(record.startTime, 'startTime');
  const end = timestamp(record.endTime, 'endTime');
  if (start !== null && end !== null && end < start) throw new Error('Span ends before it starts');
  const usage = Object.fromEntries(
    Object.entries(TOKEN_FIELDS).map(([field, attribute]) => [
      field, tokenCount(attributes[attribute], attribute),
    ]),
  );
  // VS Code uses cache_creation for the same measure.
  usage.cacheWriteTokens ??= tokenCount(
    attributes['gen_ai.usage.cache_creation.input_tokens'],
    'gen_ai.usage.cache_creation.input_tokens',
  );
  const events = record.events ?? [];
  if (!Array.isArray(events)) throw new Error('span events must be an array');
  const skills = new Set();
  let hasOtherSkills = false;
  for (const event of events) {
    object(event, 'span event');
    if (event.name !== 'github.copilot.skill.invoked') continue;
    const metadata = object(event.attributes ?? {}, 'skill event attributes');
    const skillPath = optionalText(metadata['github.copilot.skill.path'], 'skill path');
    const skill = skillPath
      ? catalog.get(canonicalPath(isAbsolute(skillPath) ? skillPath : join(repositoryRoot, skillPath)))
      : undefined;
    if (skill) skills.add(skill);
    else hasOtherSkills = true;
  }
  return {
    traceId,
    spanId,
    parentSpanId: optionalText(record.parentSpanId, 'parentSpanId'),
    operation: optionalText(attributes['gen_ai.operation.name'], 'operation'),
    requestedModel: optionalText(attributes['gen_ai.request.model'], 'requested model'),
    responseModel: optionalText(attributes['gen_ai.response.model'], 'response model'),
    runtimeVersion: optionalText(resource['service.version'], 'runtime version'),
    start,
    end,
    usage,
    skills: [...skills].sort(),
    hasOtherSkills,
    failed: record.status?.code === 2,
  };
}

export async function readSpans(files, catalog, repositoryRoot) {
  const spans = new Map();
  let duplicateSpans = 0;
  let metricRecordsIgnored = 0;
  for (const file of files) {
    const input = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
    let lineNumber = 0;
    try {
      for await (const line of input) {
        lineNumber++;
        if (!line.trim()) continue;
        const span = parseRecord(JSON.parse(line.replace(/^\uFEFF/, '')), catalog, repositoryRoot);
        if (!span) {
          metricRecordsIgnored++;
          continue;
        }
        const key = `${span.traceId}:${span.spanId}`;
        if (spans.has(key)) {
          if (!isDeepStrictEqual(spans.get(key), span)) {
            throw new Error(`Conflicting duplicate span ${key}`);
          }
          duplicateSpans++;
        }
        else spans.set(key, span);
      }
    }
    catch (error) {
      throw new Error(`${file}:${lineNumber}: ${error.message}`, { cause: error });
    }
    finally {
      input.close();
    }
  }
  if (spans.size === 0) throw new Error('No spans found. Capture an agent interaction before generating a report.');
  return { spans, duplicateSpans, metricRecordsIgnored };
}

function ancestry(span, spans) {
  const visited = new Set();
  let current = span;
  let root = null;
  while (current) {
    if (visited.has(current.spanId)) throw new Error(`Cyclic span ancestry in trace ${span.traceId}`);
    visited.add(current.spanId);
    if (current.operation === 'invoke_agent') root = current;
    if (!current.parentSpanId) return { root, anchor: current.spanId, incomplete: root === null };
    const parent = spans.get(`${span.traceId}:${current.parentSpanId}`);
    if (!parent) return { root, anchor: current.spanId, incomplete: true };
    current = parent;
  }
}

function emptyUsage() {
  return Object.fromEntries(Object.keys(TOKEN_FIELDS).map(field => [field, null]));
}

function sumUsage(calls) {
  return Object.fromEntries(Object.keys(TOKEN_FIELDS).map(field => {
    if (calls.length === 0 || calls.some(call => call.usage[field] === null)) return [field, null];
    const total = calls.reduce((sum, call) => sum + call.usage[field], 0);
    if (!Number.isSafeInteger(total)) throw new Error(`Unsafe aggregate token count: ${field}`);
    return [field, total];
  }));
}

function attribution(skills, hasOtherSkills) {
  if (skills.length === 0) return 'unattributed';
  if (hasOtherSkills) return 'mixed_skills';
  return skills.length === 1 ? 'single_hve_skill' : 'shared_hve_skills';
}

export function buildReport(capture) {
  const groups = new Map();
  for (const span of capture.spans.values()) {
    if (span.operation !== 'chat' && span.operation !== 'invoke_agent'
        && span.skills.length === 0 && !span.hasOtherSkills) continue;
    const lineage = ancestry(span, capture.spans);
    const key = `${span.traceId}:${lineage.root?.spanId ?? lineage.anchor}`;
    if (!groups.has(key)) {
      groups.set(key, {
        interactionId: key,
        skills: new Set(),
        hasOtherSkills: false,
        incompleteTrace: false,
        calls: [],
        aggregateUsageObserved: false,
        start: null,
        end: null,
        runtimeVersions: new Set(),
      });
    }
    const group = groups.get(key);
    for (const skill of span.skills) group.skills.add(skill);
    group.hasOtherSkills ||= span.hasOtherSkills;
    group.incompleteTrace ||= lineage.incomplete;
    if (span.start !== null) group.start = Math.min(group.start ?? span.start, span.start);
    if (span.end !== null) group.end = Math.max(group.end ?? span.end, span.end);
    if (span.runtimeVersion !== null) group.runtimeVersions.add(span.runtimeVersion);
    group.aggregateUsageObserved ||= span.operation === 'invoke_agent'
      && Object.values(span.usage).some(value => value !== null);
    if (span.operation === 'chat') group.calls.push(span);
  }

  const interactions = [];
  const skillGroups = new Map();
  const allCalls = [];
  for (const group of [...groups.values()].sort((a, b) => a.interactionId.localeCompare(b.interactionId))) {
    const skills = [...group.skills].sort();
    const category = attribution(skills, group.hasOtherSkills);
    const models = new Map();
    for (const call of group.calls) {
      const key = JSON.stringify([call.requestedModel, call.responseModel]);
      if (!models.has(key)) models.set(key, []);
      models.get(key).push(call);
    }
    const modelUsage = [...models.values()].map(calls => ({
      requestedModel: calls[0].requestedModel,
      responseModel: calls[0].responseModel,
      llmCalls: calls.length,
      failedCalls: calls.filter(call => call.failed).length,
      usage: sumUsage(calls),
    })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    interactions.push({
      interactionId: group.interactionId,
      skills,
      attribution: category,
      hasOtherSkills: group.hasOtherSkills,
      incompleteTrace: group.incompleteTrace,
      startedAt: group.start === null ? null : new Date(group.start).toISOString(),
      endedAt: group.end === null ? null : new Date(group.end).toISOString(),
      durationSeconds: group.start === null || group.end === null ? null : (group.end - group.start) / 1000,
      runtimeVersions: [...group.runtimeVersions].sort(),
      llmCalls: group.calls.length,
      aggregateOnly: group.calls.length === 0 && group.aggregateUsageObserved,
      usage: sumUsage(group.calls),
      models: modelUsage,
    });
    const setKey = JSON.stringify([skills, category]);
    if (!skillGroups.has(setKey)) {
      skillGroups.set(setKey, { skills, attribution: category, interactions: 0, calls: [] });
    }
    const summary = skillGroups.get(setKey);
    summary.interactions++;
    summary.calls.push(...group.calls);
    allCalls.push(...group.calls);
  }
  const warnings = [];
  if (allCalls.length === 0) warnings.push('No per-call chat spans observed; token totals are unknown.');
  if (interactions.some(row => row.incompleteTrace)) {
    warnings.push('Missing ancestors: some interaction boundaries or skill associations are incomplete.');
  }
  if (allCalls.some(call => call.usage.inputTokens === null || call.usage.outputTokens === null)) {
    warnings.push('Some calls lack input/output usage; affected totals are null, not zero.');
  }
  if (interactions.some(row => row.aggregateOnly)) {
    warnings.push('Agent aggregate usage without chat spans was not counted; capture may be incomplete.');
  }
  if (interactions.some(row => row.hasOtherSkills)) {
    warnings.push('Unrecognized or non-repository skills were observed; they are not classified as HVE.');
  }
  return {
    schemaVersion: 1,
    attributionMethod: 'observed_skill_set_per_interaction',
    warnings,
    coverage: {
      uniqueSpans: capture.spans.size,
      duplicateSpansIgnored: capture.duplicateSpans,
      metricRecordsIgnored: capture.metricRecordsIgnored,
      interactions: interactions.length,
      llmCalls: allCalls.length,
      callsMissingInputTokens: allCalls.filter(call => call.usage.inputTokens === null).length,
      callsMissingOutputTokens: allCalls.filter(call => call.usage.outputTokens === null).length,
      callsMissingResponseModel: allCalls.filter(call => call.responseModel === null).length,
      interactionsWithoutChatSpans: interactions.filter(row => row.llmCalls === 0).length,
    },
    usage: sumUsage(allCalls),
    skillGroups: [...skillGroups.values()].map(group => ({
      skills: group.skills,
      attribution: group.attribution,
      interactions: group.interactions,
      llmCalls: group.calls.length,
      usage: sumUsage(group.calls),
    })),
    interactions,
  };
}

function csvCell(value) {
  if (value === null || value === undefined) return '';
  let text = String(value);
  // Quoting alone does not prevent spreadsheet formula execution.
  if (typeof value === 'string' && /^[=+\-@\t\r\n]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

export function toCsv(report) {
  const columns = [
    'interactionId', 'startedAt', 'endedAt', 'durationSeconds', 'skills',
    'attribution', 'hasOtherSkills', 'incompleteTrace', 'aggregateOnly',
    'requestedModel', 'responseModel', 'llmCalls', 'failedCalls', ...Object.keys(TOKEN_FIELDS),
  ];
  const rows = [columns.map(csvCell).join(',')];
  for (const interaction of report.interactions) {
    const models = interaction.models.length ? interaction.models : [{
      requestedModel: null, responseModel: null, llmCalls: 0, failedCalls: 0, usage: emptyUsage(),
    }];
    for (const model of models) {
      const row = {
        ...interaction, ...model, ...model.usage, skills: interaction.skills.join(';'),
      };
      rows.push(columns.map(column => csvCell(row[column])).join(','));
    }
  }
  return `${rows.join('\n')}\n`;
}

async function inputFiles(inputPath) {
  if ((await stat(inputPath)).isFile()) return [inputPath];
  const entries = await readdir(inputPath, { withFileTypes: true });
  const files = entries.filter(entry => entry.isFile() && entry.name.endsWith('.jsonl'))
    .map(entry => join(inputPath, entry.name)).sort();
  if (files.length === 0) throw new Error('No .jsonl capture files found in input directory');
  return files;
}

async function main(args) {
  const options = new Map();
  for (let index = 0; index < args.length; index += 2) {
    if (!['--input', '--output'].includes(args[index]) || !args[index + 1]
        || options.has(args[index])) {
      throw new Error('Usage: node tools\\hve-finops\\report.mjs [--input file-or-directory] [--output directory]');
    }
    options.set(args[index], resolve(args[index + 1]));
  }
  const source = options.get('--input') ?? join(REPO_ROOT, '.hve-finops', 'raw');
  const destination = options.get('--output') ?? join(REPO_ROOT, '.hve-finops', 'reports');
  const catalog = await loadSkillCatalog(REPO_ROOT);
  const capture = await readSpans(await inputFiles(source), catalog, REPO_ROOT);
  const report = buildReport(capture);
  await mkdir(destination, { recursive: true });
  await writeFile(join(destination, 'usage.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  await writeFile(join(destination, 'interactions.csv'), toCsv(report), 'utf8');
  console.log(`Report: ${join(destination, 'usage.json')}`);
  console.log(`CSV: ${join(destination, 'interactions.csv')}`);
  console.log(`${report.coverage.interactions} interactions, ${report.coverage.llmCalls} LLM calls`);
  for (const warning of report.warnings) console.warn(`WARNING: ${warning}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch(error => {
    console.error(`HVE FinOps report failed: ${error.message}`);
    process.exitCode = 1;
  });
}

