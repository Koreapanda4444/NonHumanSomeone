import { expect } from '@playwright/test';
import { bootBrowser } from './harness.mjs';
const f = await bootBrowser(),
  { page, api } = f;
try {
  const room = await f.createRoom('전송 확인 유실');
  let attempted = 0,
    firstId,
    secondId;
  await page.route('**/api/v1/rooms/*/messages', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    attempted++;
    const body = route.request().postDataJSON();
    if (attempted === 1) {
      firstId = body.clientRequestId;
      await route.fetch();
      await route.abort('failed');
    } else {
      secondId = body.clientRequestId;
      await route.continue();
    }
  });
  await page.getByLabel('메시지', { exact: true }).fill('접수 후 확인 유실을 재현해줘.');
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect
    .poll(
      async () =>
        (await api(`/rooms/${room.id}/messages`)).filter(
          (t) => t.role === 'assistant' && t.status === 'sent',
        ).length,
    )
    .toBe(1);
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  await expect(page.getByLabel('메시지', { exact: true })).toHaveValue('');
  expect(secondId, 'A retry after a lost acknowledgement must reuse its request ID').toBe(firstId);
  expect(
    (await api(`/rooms/${room.id}/messages`)).filter((t) => t.role === 'assistant').length,
  ).toBe(1);
  await page.unroute('**/api/v1/rooms/*/messages');
  let releaseAck, received;
  const ackGate = new Promise((r) => (releaseAck = r)),
    ackReceived = new Promise((r) => (received = r));
  await page.route('**/api/v1/rooms/*/messages', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const response = await route.fetch();
    received();
    await ackGate;
    await route.fulfill({ response });
  });
  await page.getByLabel('메시지', { exact: true }).fill('접수한 원래 입력');
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  await ackReceived;
  await page.getByLabel('메시지', { exact: true }).fill('전송 확인을 기다리며 작성한 다음 초안');
  releaseAck();
  await expect(page.getByRole('button', { name: '보내기', exact: true })).toBeEnabled();
  await expect(page.getByLabel('메시지', { exact: true })).toHaveValue(
    '전송 확인을 기다리며 작성한 다음 초안',
  );
  await page.unroute('**/api/v1/rooms/*/messages');

  const file = {
    name: 'retry.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('synthetic fault upload'),
  };
  let rejected = false;
  await page.route('**/api/v1/media', (route) => {
    if (route.request().method() === 'POST' && !rejected) {
      rejected = true;
      return route.fulfill({ status: 503, json: { error: '합성 업로드 일시 오류' } });
    }
    return route.continue();
  });
  await page.locator('input[type=file]').setInputFiles(file);
  await expect(page.getByRole('alert')).toContainText('합성 업로드');
  await page.getByRole('button', { name: '첨부 업로드 다시 시도', exact: true }).click();
  await expect(page.locator('.composer .tag').filter({ hasText: 'retry.txt' })).toBeVisible();
  await page.getByRole('button', { name: 'retry.txt 첨부 제거', exact: true }).click();
  await page.unroute('**/api/v1/media');
  let releaseUpload, uploadReceived;
  const uploadGate = new Promise((r) => (releaseUpload = r)),
    uploadStarted = new Promise((r) => (uploadReceived = r));
  await page.route('**/api/v1/media', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const response = await route.fetch();
    uploadReceived();
    await uploadGate;
    await route.fulfill({ response }).catch(() => {});
  });
  await page.locator('input[type=file]').setInputFiles(file);
  await uploadStarted;
  const other = await f.createRoom('늦은 응답 격리');
  releaseUpload();
  await page.unroute('**/api/v1/media');
  await expect(page.locator('.composer .tag')).toHaveCount(0);
  await page.getByLabel('메시지', { exact: true }).fill('서버를 재시작해도 한 번만 처리해줘.');
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  await expect(page.locator('[data-role=assistant]')).toHaveCount(1);
  const before = await api(`/rooms/${other.id}/messages`);
  await f.restart();
  await expect
    .poll(async () => (await api(`/rooms/${other.id}/messages`)).length)
    .toBe(before.length);
  await page.reload();
  await expect(page.locator('[data-role=assistant]')).toHaveCount(1);
  await page.getByLabel('메시지', { exact: true }).fill('재접속 뒤 새 입력');
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  await expect(page.locator('[data-role=assistant]')).toHaveCount(2);
  for (let i = 0; i < 28; i++) {
    await api(`/rooms/${other.id}/messages`, 'POST', {
      text: '기록 페이지 ' + String(i).padStart(2, '0') + ' 🐼',
      clientRequestId: 'history-' + i,
    });
  }
  await expect
    .poll(
      async () =>
        (await api(`/rooms/${other.id}/messages`)).filter(
          (t) => t.role === 'assistant' && t.status === 'sent',
        ).length,
    )
    .toBe(30);
  await page.reload();
  await expect(page.getByRole('button', { name: '이전 기록 불러오기', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '이전 기록 불러오기', exact: true }).click();
  await expect(page.locator('[data-role=user]')).toHaveCount(30);
  const ids = await page.locator('article.message').evaluateAll((es) => es.map((e) => e.id));
  expect(ids.length).toBe(60);
  expect(new Set(ids).size).toBe(ids.length);
  const texts = await page.locator('[data-role=user] .message-body').allTextContents();
  expect(texts.slice(2)).toEqual(
    Array.from({ length: 28 }, (_, i) => '기록 페이지 ' + String(i).padStart(2, '0') + ' 🐼'),
  );
  await page
    .getByLabel('메시지', { exact: true })
    .fill('긴 코드 🐼\n```text\n' + 'x'.repeat(1800) + '\n```');
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  await expect(page.locator('[data-role=user] pre')).toHaveCount(1);
  for (const width of [360, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
      ),
    ).toBe(true);
  }

  if (f.errors.length) throw Error(f.errors.join('\n'));
  console.log(
    'Browser transport faults passed: real local acceptance with simulated lost/delayed acknowledgements, stable IDs, preserved drafts, failed/retried and late uploads, real isolated server restart and history pagination',
  );
} finally {
  await f.close();
}
