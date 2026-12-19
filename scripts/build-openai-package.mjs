#!/usr/bin/env node
// Build the ZIP uploaded at https://platform.openai.com/plugins.
//
// It is a separate package because OpenAI needs listing, review and OAuth fields
// that the Claude plugin and the Codex marketplace do not read. The skills and the
// icon come from plugins/wavewise; only openai/plugin.json and openai/mcp.json differ.
// Field rules: https://developers.openai.com/plugins/deploy/submission (read 2026-12-19).
//
//   node scripts/build-openai-package.mjs [--out dist/wavewise-openai.zip]
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const at = (...parts) => join(root, ...parts);
const read = (path) => JSON.parse(readFileSync(at(path), 'utf8'));
const outFlag = process.argv.indexOf('--out');
const out = resolve(outFlag > 0 ? process.argv[outFlag + 1] : at('dist/wavewise-openai.zip'));

const manifest = read('openai/plugin.json');
const mcp = read('openai/mcp.json');
const shared = read('plugins/wavewise/.claude-plugin/plugin.json');
const sharedMcp = read('plugins/wavewise/.mcp.json');

const problems = [];
const expect = (ok, message) => ok || problems.push(message);
const CATEGORIES = [
  'Productivity', 'Creativity', 'Developer Tools', 'Business & Operations', 'Data & Analytics', 'Communication',
  'Education & Research', 'Security', 'Finance', 'Healthcare', 'Travel', 'Entertainment', 'Other',
];
const oneLine = (value, max) => typeof value === 'string' && value.trim() !== '' && !value.includes('\n') && value.length <= max;
const https = (value) => typeof value === 'string' && value.startsWith('https://');

const ui = manifest.interface;
expect(manifest.name === shared.name && manifest.version === shared.version, 'name and version match the Claude plugin');
expect(oneLine(ui.displayName, 30), 'displayName is one line of at most 30 characters');
expect(oneLine(ui.shortDescription, 30), `shortDescription is one line of at most 30 characters (now ${ui.shortDescription?.length})`);
expect(ui.longDescription?.trim() && ui.longDescription.length <= 4000, 'longDescription is at most 4000 characters');
expect(oneLine(ui.developerName, 80), 'developerName is one line of at most 80 characters');
expect(CATEGORIES.includes(ui.category), `category "${ui.category}" is not one OpenAI offers`);
expect(ui.capabilities?.length <= 20, 'at most 20 capabilities');
expect(ui.defaultPrompt?.length <= 3 && ui.defaultPrompt.every((prompt) => oneLine(prompt, 128)), 'at most 3 default prompts of 128 characters');
expect(manifest.keywords?.length <= 25, 'at most 25 keywords');
for (const key of ['websiteURL', 'supportURL', 'privacyPolicyURL', 'termsOfServiceURL']) expect(https(ui[key]), `${key} is an https URL`);

const review = manifest.extensions['com.openai'].review;
const { positive = [], negative = [] } = review.test_cases ?? {};
const filled = (row, keys) => keys.every((key) => typeof row[key] === 'string' && row[key].trim() !== '');
expect(positive.length === 5, `exactly 5 positive cases (now ${positive.length})`);
expect(negative.length === 3, `exactly 3 negative cases (now ${negative.length})`);
expect(positive.every((row) => filled(row, ['description', 'prompt', 'tools_triggered', 'expected_behavior'])), 'every positive case is complete');
expect(negative.every((row) => filled(row, ['description', 'prompt'])), 'every negative case is complete');
expect(typeof review.commerce === 'boolean', 'review.commerce is a boolean');
expect(!/test_credentials|reviewer_instructions/u.test(JSON.stringify([manifest, mcp])), 'reviewer access goes in the portal form, never in the ZIP');

const server = mcp.mcpServers?.wavewise;
const auth = server?.extensions?.['com.openai']?.auth;
expect(Object.keys(mcp.mcpServers ?? {}).length === 1 && server?.url === sharedMcp.mcpServers.wavewise.url, 'one server, at the URL the Claude plugin uses');
expect(auth?.type === 'oauth' && https(auth.authorizationUrl) && https(auth.tokenUrl) && auth.client?.mode === 'cimd', 'OAuth block is complete');

const skills = readdirSync(at('plugins/wavewise/skills'));
for (const skill of skills) {
  const text = readFileSync(at('plugins/wavewise/skills', skill, 'SKILL.md'), 'utf8');
  expect(!/claude|anthropic/iu.test(text), `skill ${skill} is written for any assistant`);
}

if (problems.length > 0) {
  for (const problem of problems) console.error(`openai-package: ${problem}`);
  process.exit(1);
}

const stage = mkdtempSync(join(tmpdir(), 'wavewise-openai-'));
try {
  cpSync(at('openai/plugin.json'), join(stage, '.codex-plugin/plugin.json'));
  cpSync(at('openai/mcp.json'), join(stage, '.mcp.json'));
  cpSync(at('plugins/wavewise/skills'), join(stage, 'skills'), { recursive: true });
  cpSync(at('plugins/wavewise/.claude-plugin/icon.png'), join(stage, 'assets/icon.png'));
  cpSync(at('LICENSE'), join(stage, 'LICENSE'));
  for (const path of [ui.logo, ui.composerIcon]) if (!existsSync(join(stage, path))) throw new Error(`missing ${path}`);
  mkdirSync(dirname(out), { recursive: true });
  rmSync(out, { force: true });
  execFileSync('zip', ['-X', '-q', '-r', out, '.', '-x', '*.DS_Store'], { cwd: stage });
} finally {
  rmSync(stage, { recursive: true, force: true });
}
console.log(`openai-package: ok, ${skills.length} skills, ${positive.length}+${negative.length} test cases -> ${out}`);
if (!https(review.demo_recording_url)) console.log('openai-package: still needed before submission: review.demo_recording_url (video walkthrough)');
