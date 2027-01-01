import { createHmac } from 'node:crypto';
import { expect } from '@playwright/test';
import { bootBrowser } from './harness.mjs';
const f = await bootBrowser({ entry: 'tests/browser/link-server.ts' }),
  { page, api } = f;
try {
  const room = await f.createRoom('공유할 기억 출처');
  await page.getByLabel('메시지', { exact: true }).fill('게임 이름은 별빛숲이야');
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  await expect(page.locator('[data-role=assistant]')).toHaveCount(1);
  const turn = (await api(`/rooms/${room.id}/messages`)).find((t) => t.role === 'user');
  await api('/memories', 'POST', {
    roomId: room.id,
    text: '게임 이름 별빛숲',
    sourceIds: [turn.id],
    explicit: true,
    keywords: ['게임'],
  });
  await page.getByRole('button', { name: '계정 · 방 설정', exact: true }).click();
  await page.getByRole('button', { name: 'Instagram 연결 코드', exact: true }).click();
  const code = await page.locator('.code-box code').textContent();
  const raw = JSON.stringify({
    object: 'instagram',
    entry: [
      {
        id: 'synthetic-a',
        messaging: [
          {
            sender: { id: 'exact-native-peer' },
            recipient: { id: 'synthetic-a' },
            timestamp: Date.now(),
            message: { mid: 'proof-1', text: '!link ' + code },
          },
        ],
      },
    ],
  });
  const response = await f.context.request.post(f.base + '/webhooks/instagram', {
    headers: {
      'Content-Type': 'application/json',
      'X-Hub-Signature-256':
        'sha256=' + createHmac('sha256', 'synthetic-browser-secret').update(raw).digest('hex'),
    },
    data: raw,
  });
  expect(response.status()).toBe(200);
  await page.reload();
  await page.getByRole('button', { name: '계정 · 방 설정', exact: true }).click();
  const card = page.locator('.account-link');
  await expect(card).toContainText('synthetic-a');
  await expect(card).toContainText('exact-native-peer');
  await card.getByRole('button', { name: '이 계정이 맞아요 · 연결', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: '연결 계정 확인', exact: true });
  await expect(confirm.getByRole('button', { name: '계정 연결 확정', exact: true })).toBeDisabled();
  await confirm.getByRole('checkbox').check();
  await confirm.getByRole('button', { name: '계정 연결 확정', exact: true }).click();
  await expect(card).toContainText('연결됨');
  await card.getByRole('button', { name: '공유 방향과 기억 관리', exact: true }).click();
  await expect(card).toContainText('현재 허용한 기억 0건');
  await card.getByLabel('공유할 기억의 출처 대화').selectOption(room.id);
  const grant = card.getByRole('checkbox', {
    name: '이 계정에 공유: 게임 이름 별빛숲',
    exact: true,
  });
  await grant.click();
  await expect(card).toContainText('현재 허용한 기억 1건');
  await expect(grant).toBeChecked();
  await card.getByRole('button', { name: '이 기억 공유 철회', exact: true }).click();
  await expect(card).toContainText('현재 허용한 기억 0건');
  await grant.click();
  await expect(card).toContainText('현재 허용한 기억 1건');
  for (const width of [360, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
      ),
    ).toBe(true);
  }
  const nativeRaw = JSON.stringify({
    object: 'instagram',
    entry: [
      {
        id: 'synthetic-a',
        messaging: [
          {
            sender: { id: 'exact-native-peer' },
            recipient: { id: 'synthetic-a' },
            timestamp: Date.now(),
            message: { mid: 'native-chat', text: '게임 이름을 알려줘' },
          },
        ],
      },
    ],
  });
  expect(
    (
      await f.context.request.post(f.base + '/webhooks/instagram', {
        headers: {
          'Content-Type': 'application/json',
          'X-Hub-Signature-256':
            'sha256=' +
            createHmac('sha256', 'synthetic-browser-secret').update(nativeRaw).digest('hex'),
        },
        data: nativeRaw,
      })
    ).status(),
  ).toBe(200);
  await expect
    .poll(
      async () =>
        (await api('/conversations/directory')).groups
          .flatMap((g) => g.rooms)
          .filter((r) => r.platform === 'instagram').length,
    )
    .toBe(1);
  await page.getByRole('button', { name: '플랫폼별 대화', exact: true }).click();
  await page.getByLabel('찾을 플랫폼').selectOption('instagram');
  const nativeCard = page.locator('.platform-conversation');
  await expect(nativeCard).toHaveCount(1);
  await expect(nativeCard).toContainText('명시적 공유 1건');
  await expect(nativeCard).toContainText('synthetic-a');
  for (const width of [360, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
      ),
    ).toBe(true);
  }
  await nativeCard.getByRole('button', { name: '이 대화 열기', exact: true }).click();
  await expect(page.getByRole('note')).toContainText('외부 플랫폼에는 발송되지 않아요');
  await expect(page.locator('[data-role=user]')).toHaveCount(1);
  await expect(page.locator('[data-role=user]')).not.toContainText('게임 이름은 별빛숲이야');
  const nativeDeliveries = (await api('/admin/deliveries')).filter(
    (d) => d.platform === 'instagram',
  ).length;
  await page.getByLabel('메시지', { exact: true }).fill('웹에서만 관리하는 새 입력');
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  await expect(page.locator('[data-role=user]')).toHaveCount(2);
  await expect(page.locator('[data-role=assistant]')).toHaveCount(2);
  expect((await api('/admin/deliveries')).filter((d) => d.platform === 'instagram').length).toBe(
    nativeDeliveries,
  );
  await page.getByRole('button', { name: '계정 · 방 설정', exact: true }).click();
  await card.getByRole('button', { name: '연결과 공유 해제', exact: true }).click();
  const unlink = page.getByRole('dialog', { name: '연결과 공유 해제 확인', exact: true });
  await expect(unlink).toContainText('공유 권한 1건');
  await unlink.getByRole('button', { name: '이 계정 연결과 공유 해제 확정', exact: true }).click();
  await expect(card).toHaveCount(0);
  const links = await api('/links');
  expect(links.identities.filter((i) => i.platform === 'instagram').length).toBe(0);
  expect(links.identities.filter((i) => i.platform === 'web').length).toBe(1);
  if (f.errors.length) throw Error(f.errors.join('\n'));
  console.log(
    'Browser accounts passed: real local API and Engine, signed synthetic Instagram DM proof, exact identity confirmation, zero default sharing, selected fact grant/revoke, scoped multi-platform discovery/opening, no external send from Web management, and unlink. No live account used.',
  );
} finally {
  await f.close();
}
