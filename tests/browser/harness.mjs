import { chromium, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
export async function bootBrowser(options = {}) {
  const reservation = createServer();
  await new Promise((r) => reservation.listen(0, '127.0.0.1', r));
  const port = reservation.address().port;
  await new Promise((r) => reservation.close(r));
  const data = mkdtempSync(join(tmpdir(), 'nhs-browser-fault-')),
    base = 'http://127.0.0.1:' + port;
  let child;
  const launch = () => {
    child = spawn(process.execPath, ['dist/apps/server/src/main.js'], {
      env: {
        ...process.env,
        HOST: '127.0.0.1',
        PORT: String(port),
        DATA_DIR: data,
        WEB_ORIGIN: base,
        TEXT_PROVIDER: 'mock',
        DAILY_CALLS: '100000',
        DISCORD_ENABLED: 'false',
        INSTAGRAM_ENABLED: 'false',
        IMAGE_PROVIDER: 'disabled',
        IMAGE_ENABLED: 'false',
        VOICE_ENABLED: 'false',
        STT_API_KEY: '',
        TTS_API_KEY: '',
        DISCORD_BOT_TOKEN: '',
        META_ACCESS_TOKEN: '',
        META_APP_SECRET: '',
        META_VERIFY_TOKEN: '',
        INSTAGRAM_ACCOUNT_ID: '',
        META_GRAPH_VERSION: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  };
  let output = '',
    browser;
  const observe = () => {
    child.stdout.on('data', (b) => (output += b));
    child.stderr.on('data', (b) => (output += b));
  };
  launch();
  observe();
  async function stop() {
    child.kill('SIGTERM');
    await new Promise((r) => {
      if (child.exitCode !== null) return r();
      child.once('exit', r);
      setTimeout(() => {
        child.kill('SIGKILL');
        r();
      }, 5000).unref();
    });
  }
  async function close() {
    if (browser) await browser.close();
    await stop();
    rmSync(data, { recursive: true, force: true });
  }
  async function ready() {
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch(base + '/health')).ok) return;
      } catch {}
      await new Promise((r) => setTimeout(r, 80));
    }
    throw Error('Synthetic server failed: ' + output);
  }
  async function restart() {
    await stop();
    launch();
    observe();
    await ready();
  }
  try {
    await ready();
    browser = await chromium.launch({
      headless: true,
      ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } }),
      page = await context.newPage();
    if (options.init) await context.addInitScript(options.init);
    if (options.routes) await options.routes(page);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(base);
    await page.getByLabel('이름', { exact: true }).fill('fault-owner');
    await page.getByLabel('비밀번호', { exact: true }).fill('synthetic-fault-passphrase');
    await page
      .getByLabel('초기 등록 코드')
      .fill(readFileSync(join(data, 'bootstrap-code'), 'utf8'));
    await page.getByRole('button', { name: '계정 만들기', exact: true }).click();
    await expect(page.getByRole('button', { name: '＋ 새 대화', exact: true })).toBeVisible();
    const api = async (path, method = 'GET', body) => {
      const response = await context.request.fetch(base + '/api/v1' + path, {
        method,
        headers: { 'X-NHS-Request': '1', 'Content-Type': 'application/json' },
        ...(body ? { data: body } : {}),
      });
      if (!response.ok()) throw Error('Synthetic API failed ' + path + ' ' + response.status());
      return response.json();
    };
    async function createRoom(name) {
      await page.getByRole('button', { name: '＋ 새 대화', exact: true }).click();
      await page
        .getByRole('dialog', { name: '새 대화', exact: true })
        .getByLabel('대화 이름')
        .fill(name);
      await page
        .getByRole('dialog', { name: '새 대화', exact: true })
        .getByRole('button', { name: '만들기', exact: true })
        .click();
      await expect(page.getByLabel('메시지', { exact: true })).toBeVisible();
      return (await api('/rooms')).find((r) => r.name === name);
    }
    return { browser, context, page, api, createRoom, errors, close, restart, base, data };
  } catch (e) {
    await close();
    throw e;
  }
}
