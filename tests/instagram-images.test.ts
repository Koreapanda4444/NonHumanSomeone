import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteRepository } from '../packages/storage/src/index.js';
import { MediaService } from '../packages/storage/src/media.js';
import { MediaLinks } from '../packages/storage/src/media-links.js';
import { Engine, type Turn } from '../packages/core/src/engine.js';
import { incomingSchema } from '../packages/core/src/types.js';
import { actorFor } from '../packages/core/src/scopes.js';
import { configureImages } from '../apps/server/src/image-runtime.js';
import { InstagramWebhook } from '../packages/adapters/src/instagram/webhook.js';
import { InstagramAdapter } from '../packages/adapters/src/instagram/adapter.js';
import { InstagramClient } from '../packages/adapters/src/instagram/client.js';
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const wait = async (check: () => boolean) => {
  const until = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > until) throw Error('Image condition timeout');
    await new Promise((r) => setTimeout(r, 5));
  }
};
function fixture() {
  const s = new SqliteRepository(),
    blobs = new Map<string, Buffer>();
  let now = Date.now(),
    paid = 0,
    vision = 0,
    imageSent = 0,
    issued = '';
  const e = new Engine(
      s,
      {
        name: 'synthetic',
        supportsVision: true,
        generate: async () => {
          vision++;
          return { text: '첨부 내용을 확인했어.', tokens: 1 };
        },
      },
      { now: () => now },
    ),
    media = new MediaService(
      s,
      {
        name: 'memory',
        put: async (k, b) => {
          blobs.set(k, b);
        },
        get: async (k) => blobs.get(k)!,
        remove: async (k) => {
          blobs.delete(k);
        },
      },
      () => now,
    ),
    links = new MediaLinks(media, 'https://synthetic.example', () => now),
    w = new InstagramWebhook(
      s,
      'synthetic',
      'verify',
      new Set(['bot']),
      () => true,
      () => now,
    );
  let generation: typeof fetch = async () => {
    paid++;
    return Response.json({ data: [{ b64_json: png.toString('base64') }] });
  };
  let transport: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    if (body.message.attachment) {
      issued = body.message.attachment.payload.url;
      const u = new URL(issued),
        parts = u.pathname.split('/');
      assert.equal((await links.read(parts.at(-2)!, parts.at(-1)!)).bytes.length, png.length);
      imageSent++;
    }
    return Response.json({ message_id: 'remote-' + imageSent });
  };
  const client = new InstagramClient('bot', 'synthetic', 'v99.0', (url, init) =>
      transport(url, init),
    ),
    a = new InstagramAdapter(
      e,
      w,
      new Map([['bot', client]]),
      async () => new Response('expired', { status: 403 }),
    );
  a.attachMedia(media, links, true);
  configureImages(
    e,
    media,
    (event) => a.canSendImages(event),
    {
      IMAGE_PROVIDER: 'openai',
      IMAGE_MODEL: 'synthetic',
      OPENAI_IMAGE_API_KEY: 'synthetic',
      IMAGE_ENABLED: 'true',
    },
    (url, init) => generation(url, init),
  );
  const event = (id: string) =>
    incomingSchema.parse({
      platform: 'instagram',
      accountId: 'bot',
      roomId: 'peer',
      senderId: 'peer',
      eventId: id,
      text: '풍경 그림 만들어줘',
      occurredAt: now,
      direct: true,
    });
  return {
    s,
    e,
    media,
    links,
    w,
    a,
    blobs,
    event,
    get now() {
      return now;
    },
    set now(v: number) {
      now = v;
    },
    get paid() {
      return paid;
    },
    get vision() {
      return vision;
    },
    get imageSent() {
      return imageSent;
    },
    get issued() {
      return issued;
    },
    set generation(f: typeof fetch) {
      generation = f;
    },
    set transport(f: typeof fetch) {
      transport = f;
    },
    close: async () => {
      await e.shutdown();
      s.close();
    },
  };
}
test('C173 missing account, unverified send permission, missing public URL and expired window cause zero paid generation in the real adapter path', async () => {
  const f = fixture();
  try {
    f.a.attachMedia(f.media, f.links, false);
    assert.equal(f.a.imageStatus(f.event('one')).reason, 'send_permission_unverified');
    await f.a.handle(f.event('one'));
    f.a.attachMedia(f.media, undefined, true);
    assert.equal(f.a.imageStatus(f.event('two')).reason, 'public_media_url_unconfigured');
    await f.a.handle(f.event('two'));
    f.a.attachMedia(f.media, f.links, true);
    await f.a.handle({ ...f.event('three'), accountId: 'unconfigured' }).catch(() => {});
    const stale = { ...f.event('four'), occurredAt: f.now - 86400001 };
    assert.equal(f.a.imageStatus(stale).reason, 'response_window_expired');
    await f.a.handle(stale).catch(() => {});
    assert.equal(f.paid, 0);
    assert.equal(f.imageSent, 0);
    assert.equal(f.blobs.size, 0);
  } finally {
    await f.close();
  }
});
test('C173 expired inbound image is an input failure distinct from send eligibility; successful URL delivery is scoped, expires and is not duplicated', async () => {
  const f = fixture();
  try {
    const input = { ...f.event('inbound'), text: '이 이미지를 확인해줘' };
    const failed = await f.a.handle(input, [
      { type: 'image', name: 'expired.png', url: 'https://scontent.cdninstagram.com/expired.png' },
    ]);
    assert.equal(f.vision, 0);
    assert.equal(f.paid, 0);
    assert.ok(failed?.text);
    assert.equal(f.a.imageStatus(input).send, 'configured');
    const event = f.event('generated'),
      turn = await f.a.handle(event);
    assert.equal(turn?.status, 'sent');
    assert.equal(f.paid, 1);
    assert.equal(f.imageSent, 1);
    await f.a.handle(event);
    await f.a.sendImages(event, turn!);
    assert.equal(f.imageSent, 1);
    assert.equal(f.e.progress.listenerCount, 0);
    const parts = new URL(f.issued).pathname.split('/');
    f.now += 60001;
    await assert.rejects(() => f.links.read(parts.at(-2)!, parts.at(-1)!));
  } finally {
    await f.close();
  }
});
test('C173 cancelling paid generation or losing destination support before completion never saves or sends the late image', async () => {
  for (const cancel of [true, false]) {
    const f = fixture();
    let entered = false,
      release!: () => void;
    f.generation = async () => {
      entered = true;
      await new Promise<void>((r) => (release = r));
      return Response.json({ data: [{ b64_json: png.toString('base64') }] });
    };
    try {
      const event = f.event('late'),
        work = f.a.handle(event);
      await wait(() => entered);
      const turn = f.s.list<Turn>('turns').find((t) => t.role === 'assistant')!;
      if (cancel) f.e.cancel(turn.id, actorFor(f.s, event));
      else f.a.attachMedia(f.media, f.links, false);
      release();
      await work;
      assert.equal(f.imageSent, 0);
      assert.equal(f.s.list('media').length, 0);
      assert.equal(f.blobs.size, 0);
    } finally {
      release?.();
      await f.close();
    }
  }
});
test('C173 cancellation aborts in-flight image HTTP and revokes its pending public link with no lingering progress listener', async () => {
  const f = fixture();
  let entered = false,
    aborted = false,
    url = '';
  f.transport = async (_input, init) => {
    const body = JSON.parse(String(init?.body));
    if (!body.message.attachment) return Response.json({ message_id: 'text' });
    entered = true;
    url = body.message.attachment.payload.url;
    return new Promise<Response>((resolve, reject) => {
      const signal = init!.signal!;
      if (signal.aborted) {
        aborted = true;
        reject(Error('cancelled'));
        return;
      }
      signal.addEventListener(
        'abort',
        () => {
          aborted = true;
          reject(Error('cancelled'));
        },
        { once: true },
      );
    });
  };
  try {
    const event = f.event('cancel-http'),
      work = f.a.handle(event);
    await wait(() => entered);
    const turn = f.s.list<Turn>('turns').find((t) => t.role === 'assistant')!;
    f.e.cancel(turn.id, actorFor(f.s, event));
    await work;
    assert.equal(aborted, true);
    const parts = new URL(url).pathname.split('/');
    await assert.rejects(() => f.links.read(parts.at(-2)!, parts.at(-1)!));
    assert.equal(f.e.progress.listenerCount, 0);
    assert.equal(f.imageSent, 0);
  } finally {
    await f.close();
  }
});
