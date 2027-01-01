import { expect } from '@playwright/test';
import { bootBrowser } from './harness.mjs';
const f = await bootBrowser({
  init: () => {
    const state = (window.__syntheticVoice = {
      permissions: [],
      stopped: 0,
      plays: 0,
      pauses: 0,
      created: 0,
      revoked: 0,
    });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: () =>
          new Promise((resolve) =>
            state.permissions.push(() =>
              resolve({ getTracks: () => [{ stop: () => state.stopped++ }] }),
            ),
          ),
      },
    });
    window.MediaRecorder = class {
      static isTypeSupported() {
        return true;
      }
      state = 'inactive';
      constructor(_stream, options) {
        this.mimeType = options.mimeType;
      }
      start() {
        this.state = 'recording';
      }
      stop() {
        if (this.state !== 'recording') return;
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob(['synthetic audio'], { type: this.mimeType }) });
        queueMicrotask(() => this.onstop?.());
      }
    };
    window.Audio = class {
      play() {
        state.plays++;
        return Promise.resolve();
      }
      pause() {
        state.pauses++;
      }
      load() {}
      removeAttribute() {}
    };
    URL.createObjectURL = () => {
      state.created++;
      return 'blob:synthetic-audio';
    };
    URL.revokeObjectURL = () => state.revoked++;
  },
  routes: (page) =>
    page.route('**/api/v1/voice/status', (route) =>
      route.fulfill({ json: { input: true, output: true } }),
    ),
});
const { page } = f;
let releaseSpeech = () => {},
  releaseTranscript = () => {};
try {
  await f.createRoom('음성 수명 검증');
  await page.getByLabel('메시지', { exact: true }).fill('모의 음성 수명 시험');
  await page.getByRole('button', { name: '보내기', exact: true }).click();
  await expect(page.locator('[data-role=assistant]')).toHaveCount(1);
  const input = page.getByRole('button', { name: '마이크로 입력', exact: true });
  await input.click();
  await page.getByRole('button', { name: '음성 취소', exact: true }).click();
  await page.evaluate(() => window.__syntheticVoice.permissions.shift()());
  await expect.poll(() => page.evaluate(() => window.__syntheticVoice.stopped)).toBe(1);
  await expect(page.getByLabel('메시지', { exact: true })).toHaveValue('');
  let gotTranscript;
  const transcriptStarted = new Promise((r) => (gotTranscript = r)),
    transcriptGate = new Promise((r) => (releaseTranscript = r));
  await page.route('**/api/v1/rooms/*/transcribe', async (route) => {
    gotTranscript();
    await transcriptGate;
    await route.fulfill({ json: { text: '독립 인식 결과' } }).catch(() => {});
  });
  await input.click();
  await page.evaluate(() => window.__syntheticVoice.permissions.shift()());
  await expect(page.getByRole('button', { name: '녹음 중지', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '녹음 중지', exact: true }).click();
  await transcriptStarted;
  await page.route('**/api/v1/turns/*/speech', (route) =>
    route.fulfill({ contentType: 'audio/mpeg', body: Buffer.from('synthetic output') }),
  );
  await page.getByRole('button', { name: 'AI 음성으로 듣기', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__syntheticVoice.plays)).toBe(1);
  await page.getByRole('button', { name: '재생 중지', exact: true }).click();
  releaseTranscript();
  await expect(page.getByLabel('메시지', { exact: true })).toHaveValue('독립 인식 결과');
  expect(
    await page.evaluate(() => window.__syntheticVoice.created === window.__syntheticVoice.revoked),
  ).toBe(true);
  await page.unroute('**/api/v1/turns/*/speech');
  await page.unroute('**/api/v1/rooms/*/transcribe');
  let gotSpeech;
  const speechStarted = new Promise((r) => (gotSpeech = r)),
    speechGate = new Promise((r) => (releaseSpeech = r));
  await page.route('**/api/v1/turns/*/speech', async (route) => {
    gotSpeech();
    await speechGate;
    await route
      .fulfill({ contentType: 'audio/mpeg', body: Buffer.from('late synthetic output') })
      .catch(() => {});
  });
  await page.getByRole('button', { name: 'AI 음성으로 듣기', exact: true }).click();
  await speechStarted;
  await page.getByRole('button', { name: '음성 준비 취소', exact: true }).click();
  releaseSpeech();
  await expect(page.getByRole('button', { name: 'AI 음성으로 듣기', exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__syntheticVoice.plays)).toBe(1);
  await page.unroute('**/api/v1/turns/*/speech');
  let gotLate;
  const lateStarted = new Promise((r) => (gotLate = r)),
    lateGate = new Promise((r) => (releaseTranscript = r));
  await page.route('**/api/v1/rooms/*/transcribe', async (route) => {
    gotLate();
    await lateGate;
    await route.fulfill({ json: { text: '다른 방에 들어가면 안 되는 늦은 결과' } }).catch(() => {});
  });
  await input.click();
  await page.evaluate(() => window.__syntheticVoice.permissions.shift()());
  await page.getByRole('button', { name: '녹음 중지', exact: true }).click();
  await lateStarted;
  await f.createRoom('음성 격리 대상');
  releaseTranscript();
  await expect(page.getByLabel('메시지', { exact: true })).toHaveValue('');
  await page.unroute('**/api/v1/rooms/*/transcribe');
  await page.route('**/api/v1/rooms/*/transcribe', (route) =>
    route.fulfill({ json: { text: '60초 자동 중지' } }),
  );
  await page.clock.install();
  await input.click();
  await page.evaluate(() => window.__syntheticVoice.permissions.shift()());
  await expect(page.getByRole('button', { name: '녹음 중지', exact: true })).toBeVisible();
  await page.clock.fastForward(60001);
  await expect(page.getByLabel('메시지', { exact: true })).toHaveValue('60초 자동 중지');
  if (f.errors.length) throw Error(f.errors.join('\n'));
  console.log(
    'Browser voice lifecycle passed with explicitly simulated device/STT/TTS: late permission, independent capture/playback, cancellation, room isolation, URL release and virtual 60s cap. No real microphone or provider tested.',
  );
} finally {
  releaseSpeech();
  releaseTranscript();
  await f.close();
}
