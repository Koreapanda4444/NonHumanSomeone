import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { initialDiagnostics } from '../apps/server/src/diagnostics.js';
import { SqliteRepository } from '../packages/storage/src/index.js';
test('C67 offline diagnostics distinguish disabled platforms empty allowlists and missing image settings without identifiers', () => {
  const result = initialDiagnostics(
    {
      TEXT_PROVIDER: 'mock',
      DISCORD_ENABLED: 'true',
      DISCORD_BOT_TOKEN: 'PRIVATE_TOKEN',
      DISCORD_ALLOWED_GUILDS: 'PRIVATE_GUILD',
      IMAGE_PROVIDER: 'gemini',
      IMAGE_MODEL: 'test-image',
      GEMINI_IMAGE_API_KEY: ' ',
      GEMINI_API_KEY: 'PRIVATE_GEMINI',
    },
    { discordEnabled: false, imagesEnabled: true },
  );
  assert.equal(result.text.mock, true);
  assert.equal(result.discord.enabled, false);
  assert.equal(result.discord.enabledSource, 'saved_setting');
  assert.deepEqual(result.discord.allowlistCounts, { guilds: 1, channels: 0, directUsers: 0 });
  assert.ok(result.discord.reasons.includes('channel_allowlist_empty'));
  assert.equal(result.images.keySource, 'same_provider_general');
  assert.equal(result.images.configured, true);
  assert.equal(result.externalCalls, 0);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_/);
});
test('C67 doctor reads persisted switch priority in read-only mode and never sends external requests', () => {
  const data = mkdtempSync(join(tmpdir(), 'nhs-doctor-')),
    store = new SqliteRepository(join(data, 'nhs.sqlite'));
  store.put('settings', { id: 'platform:discord', enabled: false });
  store.put('settings', { id: 'images-enabled', value: false });
  store.close();
  try {
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        'tsx',
        '--input-type',
        'module',
        '-e',
        `process.chdir(${JSON.stringify(data)}); await import(${JSON.stringify(pathToFileURL(resolve('scripts/doctor.ts')).href)});`,
      ],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          DATA_DIR: data,
          TEXT_PROVIDER: 'mock',
          DISCORD_ENABLED: 'true',
          DISCORD_BOT_TOKEN: 'PRIVATE_TOKEN',
          DISCORD_ALLOWED_GUILDS: 'PRIVATE_GUILD',
          DISCORD_ALLOWED_CHANNELS: 'PRIVATE_CHANNEL',
          INSTAGRAM_ACCOUNT_ID: '',
          META_APP_SECRET: '',
          META_VERIFY_TOKEN: '',
          META_ACCESS_TOKEN: '',
          META_GRAPH_VERSION: '',
        },
        timeout: 10000,
      },
    );
    assert.equal(result.status, 1, result.stderr);
    const json = JSON.parse(result.stdout);
    assert.equal(json.checks.webBuild, false);
    assert.equal(json.checks.savedSettingsReadable, true);
    assert.equal(json.diagnosis.discord.enabled, false);
    assert.equal(json.diagnosis.discord.enabledSource, 'saved_setting');
    assert.equal(json.diagnosis.images.enabled, false);
    assert.equal(json.diagnosis.externalCalls, 0);
    assert.doesNotMatch(result.stdout, /PRIVATE_/);
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});
