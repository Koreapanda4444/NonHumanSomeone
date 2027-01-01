import { stopChild } from './process.ts';
import { chromium, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const data = mkdtempSync(join(tmpdir(), 'nhs-browser-')),
  port = 32000 + Math.floor(Math.random() * 10000),
  base = `http://127.0.0.1:${port}`;
const artifacts = process.env.NHS_BROWSER_ARTIFACT_DIR;
if (artifacts) mkdirSync(artifacts, { recursive: true });
const child = spawn(process.execPath, ['dist/apps/server/src/main.js'], {
  env: {
    ...process.env,
    PORT: String(port),
    HOST: '127.0.0.1',
    DATA_DIR: data,
    TEXT_PROVIDER: 'mock',
    DISCORD_ENABLED: 'false',
    INSTAGRAM_ENABLED: 'false',
    WEB_ORIGIN: base,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
child.stdout.on('data', (x) => (output += x));
child.stderr.on('data', (x) => (output += x));
let browser;
const errors = [];
try {
  let ready = false;
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(base + '/health')).ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!ready) throw Error('Server startup failed: ' + output);
  browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  await page.getByLabel('이름', { exact: true }).fill('browser-owner');
  await page.getByLabel('비밀번호', { exact: true }).fill('synthetic-browser-passphrase');
  await page.getByLabel('초기 등록 코드').fill(readFileSync(join(data, 'bootstrap-code'), 'utf8'));
  await page.getByRole('button', { name: '계정 만들기', exact: true }).click();
  await expect(page.getByRole('button', { name: '＋ 새 대화', exact: true })).toBeVisible();
  const theme = page.getByLabel('화면 테마', { exact: true });
  await theme.selectOption('light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(page.getByLabel('화면 테마', { exact: true })).toHaveValue('light');
  await page.getByLabel('화면 테마', { exact: true }).selectOption('system');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: '상세 설정 열기' }).click();
  await expect(page.locator('#nhs-details')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#nhs-details')).toBeHidden();
  await page.getByRole('button', { name: '＋ 새 대화', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '새 대화' });
  await dialog.getByLabel('대화 이름').fill('브라우저 검증');
  await dialog.getByRole('button', { name: '만들기', exact: true }).click();
  await page.getByRole('button', { name: '＋ 새 대화', exact: true }).click();
  await dialog.getByLabel('대화 이름').fill('생성 직후 선택 검증');
  await dialog.getByRole('button', { name: '만들기', exact: true }).click();
  await expect(page.locator('.room-list button.active')).toContainText('생성 직후 선택 검증');
  await page.getByLabel('메시지', { exact: true }).fill('새 방에만 저장하는 합성 입력');
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  await expect(page.locator('[data-role=user]')).toContainText('새 방에만 저장하는 합성 입력');
  await page.locator('.room-list button').filter({ hasText: '브라우저 검증' }).click();
  await expect(page.locator('[data-role=user]')).toHaveCount(0);
  await page.getByRole('button', { name: '고정', exact: true }).click();
  await expect(page.getByRole('button', { name: '고정 해제', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByLabel('플랫폼 필터').selectOption('discord');
  await expect(page.getByRole('heading', { name: '새 대화를 만들어 보세요' })).toBeVisible();
  await page.getByLabel('플랫폼 필터').selectOption('web');
  await expect(page.getByLabel('메시지', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '보관', exact: true }).click();
  await page.getByRole('button', { name: '보관한 대화', exact: true }).click();
  await page.getByRole('button', { name: '보관 해제', exact: true }).click();
  await page.getByRole('button', { name: '진행 중인 대화', exact: true }).click();
  await expect(page.getByLabel('메시지', { exact: true })).toBeVisible();
  for (const width of [360, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: width < 500 ? 640 : 900 });
    await expect(page.getByLabel('메시지', { exact: true })).toBeVisible();
    const metrics = await page.evaluate(() => ({
      width: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
      bottom: document.querySelector('.composer')?.getBoundingClientRect().bottom,
      height: innerHeight,
    }));
    if (metrics.scroll > metrics.width + 1 || (metrics.bottom ?? Infinity) > metrics.height + 1)
      throw Error('Responsive composer overflow at ' + width);
    if (artifacts)
      await page.screenshot({ path: join(artifacts, 'layout-light-' + width + '.png') });
  }
  if (artifacts) {
    await page.getByLabel('화면 테마', { exact: true }).selectOption('dark');
    await page.screenshot({ path: join(artifacts, 'layout-dark-1440.png') });
    await page.getByLabel('화면 테마', { exact: true }).selectOption('system');
  }
  await page.setViewportSize({ width: 360, height: 480 });
  await page.getByLabel('메시지', { exact: true }).focus();
  if ((await page.locator('.composer').evaluate((e) => e.getBoundingClientRect().bottom)) > 480)
    throw Error('Reduced viewport obscures composer');
  await page.getByRole('button', { name: '대화 목록 열기' }).click();
  await expect(page.getByRole('dialog', { name: '대화 목록과 도구' })).toBeVisible();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('button', { name: '로그아웃', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '대화 목록 열기' })).toBeFocused();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('button', { name: '＋ 새 대화', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '새 대화' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: '새 대화' })).toHaveCount(0);
  await page.locator('input[type=file]').setInputFiles({
    name: 'invalid.bin',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('unsupported'),
  });
  await expect(page.getByRole('alert')).toContainText('PNG');
  await expect(page.locator('.composer .tag')).toHaveCount(0);
  await page.locator('input[type=file]').setInputFiles({
    name: 'pixel.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z2SIAAAAASUVORK5CYII=',
      'base64',
    ),
  });
  await page.getByRole('button', { name: 'pixel.png 미리보기', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'pixel.png 미리보기' })).toBeVisible();
  await page.getByRole('button', { name: '미리보기 닫기', exact: true }).click();
  await page.getByRole('button', { name: 'pixel.png 첨부 제거', exact: true }).click();
  await expect(page.locator('.composer .tag')).toHaveCount(0);
  await page.locator('input[type=file]').setInputFiles({
    name: 'sample.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('synthetic attachment text'),
  });
  await expect(page.locator('.composer .tag').filter({ hasText: 'sample.txt' })).toBeVisible();
  await page.getByRole('button', { name: '텍스트 미리보기', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'sample.txt 미리보기' })).toContainText(
    'synthetic attachment text',
  );
  await page.getByRole('button', { name: '미리보기 닫기', exact: true }).click();

  await page.getByLabel('메시지', { exact: true }).fill('한글 조합 🐼');
  await page
    .getByLabel('메시지', { exact: true })
    .dispatchEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: true, keyCode: 229 });
  await expect(page.getByLabel('메시지', { exact: true })).toHaveValue('한글 조합 🐼');
  await expect(page.locator('[data-role=user]')).toHaveCount(0);
  await page.getByLabel('메시지', { exact: true }).fill('게임 이름을 기억할 준비');
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  await expect(page.locator('[data-role=assistant] .message-body')).toContainText('모의');
  const download = page.getByRole('link', { name: 'sample.txt', exact: true });
  await expect(download).toBeVisible();
  const fileResponse = await page.request.get(
    new URL(await download.getAttribute('href'), base).href,
  );
  if ((await fileResponse.text()) !== 'synthetic attachment text')
    throw Error('Attachment read failed');
  await page.getByText('메시지 검색', { exact: true }).click();
  await page.getByLabel('본문 검색', { exact: true }).fill('게임 이름을 기억할 준비');
  await page.getByLabel('발신자', { exact: true }).selectOption({ index: 2 });
  await page.getByRole('button', { name: '검색 실행', exact: true }).click();
  await expect(page.locator('.search-results')).toContainText('검색 결과 1건');
  await page.locator('.search-results > button').first().click();
  await expect(page.locator('[data-role=user]').first()).toBeFocused();
  await page.getByText('메시지 검색', { exact: true }).click();
  await page.getByRole('button', { name: '다시 생성', exact: true }).click();
  await expect(page.locator('[data-role=assistant]')).toHaveCount(2);
  await page
    .locator('[data-role=assistant]')
    .last()
    .getByRole('button', { name: '답변 버전', exact: true })
    .click();
  const versions = page
    .locator('[data-role=assistant]')
    .last()
    .getByRole('region', { name: '답변 버전 목록' });
  await expect(versions).toContainText('2 / 2');
  await versions.getByRole('button', { name: '이전 버전', exact: true }).click();
  await versions.getByRole('button', { name: '이 답변을 활성화', exact: true }).click();
  await expect(versions).toContainText('활성 답변');
  await page
    .locator('[data-role=user]')
    .first()
    .getByRole('button', { name: '수정', exact: true })
    .click();
  await page.getByLabel('수정할 메시지').fill('게임 이름을 기억할 준비 🐼');
  await page.getByRole('button', { name: '수정 저장', exact: true }).click();
  await expect(page.locator('[data-role=user] .message-body')).toContainText('🐼');
  await expect(page.locator('[data-role=assistant]')).toHaveCount(0);
  await page
    .locator('[data-role=user]')
    .first()
    .getByRole('button', { name: '메시지 삭제', exact: true })
    .click();
  await page
    .getByRole('dialog', { name: '메시지 삭제', exact: true })
    .getByRole('button', { name: '취소', exact: true })
    .click();
  async function responsive(label) {
    for (const width of [360, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      await expect
        .poll(() =>
          page.evaluate(
            () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
          ),
        )
        .toBe(true);
      for (const panel of await page.locator('.feature-page,.editor').all())
        expect(
          await panel.evaluate((e) => e.scrollWidth <= e.clientWidth + 1),
          label + ' form overflow at ' + width,
        ).toBe(true);
      if (artifacts) await page.screenshot({ path: join(artifacts, label + '-' + width + '.png') });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
  }
  await page.getByRole('button', { name: '캐릭터 보관함', exact: true }).click();
  await page.getByRole('button', { name: '편집 · 미리보기', exact: true }).first().click();
  await expect(page.getByLabel(/솔직함 ·/)).toBeVisible();
  await responsive('character-editor');
  const honesty = page.getByLabel('솔직함 수치', { exact: true }),
    beforeHonesty = await honesty.inputValue();
  await honesty.fill('77');
  await expect(page.getByLabel(/솔직함 ·/)).toHaveValue('77');
  await page.getByRole('button', { name: '변경 취소', exact: true }).click();
  await expect(honesty).toHaveValue(beforeHonesty);
  await honesty.fill('125');
  await page.getByRole('button', { name: '새 버전 저장', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Invalid request');
  await expect(honesty).toHaveValue('125');
  await honesty.fill('77');
  await page.getByLabel('text 작업 모델', { exact: true }).selectOption('runtime-text');
  await page.getByLabel('summary 작업 모델', { exact: true }).selectOption('local');

  await page.getByLabel('별명 · 쉼표로 구분', { exact: true }).fill('브라우저 별명');
  await page.getByRole('button', { name: '미리보기', exact: true }).click();
  await expect(page.locator('.preview-response')).toContainText('모의');
  const interests = page.getByLabel('관심사 · 쉼표로 구분', { exact: true });
  await interests.fill('게임, ');
  await expect(interests).toHaveValue('게임, ');
  await interests.pressSequentially('피아노');
  await page.getByRole('button', { name: '새 버전 저장', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '새 버전을 저장' })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: '캐릭터 보관함', exact: true }).click();

  await page.getByRole('button', { name: '편집 · 미리보기', exact: true }).first().click();
  await expect(interests).toHaveValue('게임, 피아노');
  await expect(page.getByLabel('솔직함 수치', { exact: true })).toHaveValue('77');
  await expect(page.getByLabel('summary 작업 모델', { exact: true })).toHaveValue('local');
  await page.getByLabel('이전 버전 비교').selectOption('1');
  await expect(page.getByLabel('별명 · 쉼표로 구분', { exact: true })).toHaveValue('브라우저 별명');
  await expect(page.locator('.editor table')).toContainText('presentation');
  await responsive('version-compare');
  await page.getByRole('button', { name: '같은 질문으로 두 버전 비교', exact: true }).click();
  await expect(page.locator('.preview-response')).toHaveCount(2);
  await page.getByRole('button', { name: '이 버전을 새 버전으로 복원', exact: true }).click();
  await expect(page.getByRole('heading', { name: '캐릭터 편집', exact: true })).toHaveCount(0);
  const downloadEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: '설정 내보내기', exact: true }).first().click();
  const characterDownload = await downloadEvent,
    exported = JSON.parse(readFileSync(await characterDownload.path(), 'utf8'));
  if (exported.format !== 'nhs.character' || exported.character.presentation.avatarMediaId !== null)
    throw Error('Character export failed');
  const imported = {
    ...exported,
    character: { ...exported.character, id: 'browser-import', name: '브라우저 가져오기' },
  };
  await page.getByLabel('캐릭터 JSON 가져오기').setInputFiles({
    name: 'browser-character.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(imported)),
  });
  await page.getByRole('button', { name: '검토한 설정 가져오기', exact: true }).click();
  await expect(page.getByRole('heading', { name: '브라우저 가져오기', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '편집 · 미리보기', exact: true }).first().click();
  await page.getByLabel('이전 버전 비교').selectOption('1');
  await page.getByLabel('복제할 새 ID').fill('browser-saved-copy');
  await page.getByRole('button', { name: '선택한 저장 버전 설정만 복제', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: exported.character.name + ' 사본', exact: true }),
  ).toBeVisible();
  await page.locator('.editor').getByRole('button', { name: '닫기', exact: true }).click();

  await page.getByRole('button', { name: '기억 검토', exact: true }).click();
  await page.getByText('대화에서 기억 저장하기', { exact: true }).click();
  await page.getByLabel('출처 메시지').selectOption({ index: 1 });
  await page.getByLabel('기억할 내용').fill('게임 이름은 별숲이야');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.locator('.memory-text').first()).toContainText('별숲');
  await responsive('memories');
  await page.getByLabel('출처 메시지').selectOption({ index: 1 });
  await page.getByLabel('기억할 내용').fill('게임 이름은 별숲이야');
  await page.getByLabel('내가 확인한 사실로 저장').uncheck();
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.locator('.memory-card')).toHaveCount(2);
  await page.getByLabel('기억 상태', { exact: true }).selectOption('candidate');
  await expect(page.locator('.memory-card')).toHaveCount(1);
  await page.locator('.memory-card').getByRole('checkbox').first().check();
  await page.getByRole('button', { name: '선택 후보 승인', exact: true }).click();
  await expect(page.locator('.memory-card')).toHaveCount(0);
  await page.getByLabel('기억 상태', { exact: true }).selectOption('all');
  await expect(page.locator('.memory-card')).toHaveCount(2);
  const mergeVisibleMemories = async () => {
    for (const card of await page.locator('.memory-card').all())
      await card.getByRole('checkbox').first().check();
    await page.getByRole('button', { name: '선택 기억 병합', exact: true }).click();
    await page
      .getByRole('dialog', { name: '기억 병합', exact: true })
      .getByRole('button', { name: '병합 저장', exact: true })
      .click();
    await expect(page.locator('.memory-card')).toHaveCount(1);
  };
  await mergeVisibleMemories();
  await page.getByRole('button', { name: '병합 되돌리기', exact: true }).click();
  await expect(page.locator('.memory-card')).toHaveCount(2);
  await mergeVisibleMemories();
  await page.getByText('기간과 중요도 설정', { exact: true }).click();
  await page.getByLabel('기억 중요도', { exact: true }).fill('70');
  await page.getByRole('button', { name: '기간·중요도 저장', exact: true }).click();
  await expect(page.locator('.memory-card')).toContainText('중요도 70');

  await page.getByRole('button', { name: '정정', exact: true }).click();
  await page.getByLabel('정정할 내용').fill('게임 이름은 새별숲이야');
  await page.getByRole('button', { name: '정정 저장', exact: true }).click();
  await expect(page.locator('.memory-text').first()).toContainText('새별숲');
  await page.getByRole('button', { name: '계정 · 방 설정', exact: true }).click();
  await responsive('connections');
  const participationPanel = page.locator('.participation-panel');
  await page.getByLabel('방 참여 모드', { exact: true }).selectOption('CONVERSATION');
  await page.getByLabel('후속 발언 허용 시간', { exact: true }).fill('12');
  await page.getByLabel('자동 참여 허용 대상', { exact: true }).selectOption('selected');
  await participationPanel.getByRole('checkbox', { name: /browser-owner/ }).check();
  await page.getByRole('button', { name: '방 참여 설정 저장', exact: true }).click();
  await expect(participationPanel).toHaveCount(1);
  await expect(participationPanel).toContainText('현재 CONVERSATION');
  await expect(participationPanel).toContainText('후속 발언 12초');
  await page.getByRole('button', { name: '참여 설정 새로고침', exact: true }).click();
  await expect(page.getByLabel('방 참여 모드', { exact: true })).toHaveValue('CONVERSATION');
  await page.getByLabel('나의 호칭', { exact: true }).fill('브라우저 호칭');
  await page.getByLabel('나에게 쓰는 말투', { exact: true }).selectOption('polite');
  await page.getByRole('button', { name: '내 대화 선호 저장', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '내 대화 선호를 반영' })).toBeVisible();
  await expect(page.getByLabel('나의 호칭', { exact: true })).toHaveValue('브라우저 호칭');
  await page.getByRole('button', { name: '내 대화 선호 상속', exact: true }).click();
  await expect(page.getByLabel('나의 호칭', { exact: true })).toHaveValue('');
  await expect(
    page.getByRole('heading', { name: '가상 캐릭터의 일시적 상태', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: '현재 구간 상태 초기화', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '설정을 반영' })).toBeVisible();
  const frequency = page.getByLabel(/의미별 메시지 나누기 빈도/);
  await frequency.selectOption('100');
  await expect(frequency).toHaveValue('100');
  await frequency.selectOption('0');
  await expect(frequency).toHaveValue('0');
  const automatic = page.getByRole('checkbox', {
    name: '이 방에서 나에 대한 자동 참여 허용',
    exact: true,
  });
  await expect(automatic).toBeChecked();
  await automatic.uncheck();
  await page.getByRole('button', { name: '내 자동 참여 설정 저장', exact: true }).click();
  await expect(automatic).not.toBeChecked();
  await page.getByRole('button', { name: '이 방의 개인 설정 초기화', exact: true }).click();
  await expect(automatic).toBeChecked();
  await page.getByRole('button', { name: 'Discord 연결 코드', exact: true }).click();
  await expect(page.locator('.code-box').first()).toBeVisible();
  await page.getByRole('button', { name: '취소', exact: true }).first().click();
  await page.getByRole('button', { name: '운영 상태', exact: true }).click();
  await expect(page.getByRole('heading', { name: '사용량과 한도' })).toBeVisible();
  const overview = page.locator('.operational-overview');
  await expect(overview.getByRole('heading', { name: '운영 집계', exact: true })).toBeVisible();
  await responsive('operations');
  const instagramDiagnostics = page.locator('.instagram-diagnostics');
  await expect(instagramDiagnostics).toContainText('unconfigured');
  await instagramDiagnostics
    .getByRole('button', { name: 'Instagram 모의 왕복 시험', exact: true })
    .click();
  await expect(instagramDiagnostics.getByRole('status')).toContainText('mock · passed · 모의 검증');
  await expect(instagramDiagnostics.getByRole('status')).toContainText('unverified');
  await expect(
    instagramDiagnostics.getByRole('button', { name: 'Instagram 계정 읽기 진단', exact: true }),
  ).toBeDisabled();

  await page.getByLabel('운영 플랫폼', { exact: true }).selectOption('web');
  await page.getByLabel('운영 작업', { exact: true }).selectOption('text');
  await page.getByRole('button', { name: '운영 필터 적용', exact: true }).click();
  await expect(overview).toContainText('플랫폼: web');
  await expect(overview).toContainText('비용 미확인');
  await page.getByLabel('운영 플랫폼', { exact: true }).selectOption('instagram');
  await page.getByRole('button', { name: '운영 필터 적용', exact: true }).click();
  await expect(overview).toContainText('플랫폼: instagram');
  await expect(overview.locator('.metric-grid strong').first()).toHaveText('0');
  await page.getByLabel('운영 플랫폼', { exact: true }).selectOption('');
  await page.getByLabel('운영 작업', { exact: true }).selectOption('');
  await page.getByRole('button', { name: '운영 필터 적용', exact: true }).click();

  const instagramPlatform = page
    .getByRole('heading', { name: 'instagram', exact: true })
    .locator('..');
  await instagramPlatform
    .getByRole('button', { name: '연결 다시 시도 · 1초 후', exact: true })
    .click();
  await expect(
    instagramPlatform.getByRole('button', { name: '플랫폼 중지', exact: true }),
  ).toBeEnabled();
  await expect(instagramPlatform).toContainText('unconfigured');
  await instagramPlatform.getByRole('button', { name: '플랫폼 중지', exact: true }).click();
  await expect(instagramPlatform).toContainText('입력·알림 중지');
  await expect(page.getByRole('heading', { name: 'web', exact: true }).locator('..')).toContainText(
    '입력·알림 사용',
  );
  await expect(page.getByRole('heading', { name: '대화별 최종 적용값' })).toBeVisible();
  await page.getByRole('button', { name: '지금 백업', exact: true }).click();
  await expect(
    page.getByRole('button', { name: '무결성 · 복구 조건 확인', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: '무결성 · 복구 조건 확인', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '무결성 확인 완료' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '대화 목록 열기' }).click();
  await page.locator('.room-list button').filter({ hasText: '브라우저 검증' }).click();
  await expect(page.getByLabel('메시지', { exact: true })).toBeVisible();
  const width = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }));
  if (width.scroll > width.width + 1) throw Error('Mobile horizontal overflow');
  await page.getByRole('button', { name: '대화 목록 열기' }).click();
  await page.getByRole('button', { name: '로그아웃', exact: true }).click();
  await expect(page.getByRole('button', { name: '로그인', exact: true })).toBeVisible();

  await page.getByLabel('이름', { exact: true }).fill('browser-owner');
  await page.getByLabel('비밀번호', { exact: true }).fill('synthetic-browser-passphrase');
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await page.getByRole('button', { name: '대화 목록 열기' }).click();
  await page.getByRole('button', { name: '계정 · 방 설정', exact: true }).click();
  await page.getByRole('button', { name: '이 기기 로그아웃', exact: true }).click();
  await expect(page.getByRole('button', { name: '로그인', exact: true })).toBeVisible();
  if (errors.length) throw Error(errors.join('\n'));
  console.log(
    'Browser smoke passed: owner setup, room, chat, preview, memory correction, links, operations, mobile and logout',
  );
} finally {
  if (errors.length) console.error('Browser page errors:', errors);
  if (browser) await browser.close();
  await stopChild(child);
  rmSync(data, { recursive: true, force: true });
}
