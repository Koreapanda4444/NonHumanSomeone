import { z } from 'zod';
import { DeliveryRejected } from '../../../core/src/outbox.js';
export class InstagramClient {
  constructor(
    readonly accountId: string,
    private token: string,
    private version: string,
    private transport: typeof fetch = fetch,
  ) {
    if (!/^[-\w]+$/.test(accountId) || !token || !/^v\d+\.\d+$/.test(version))
      throw Error('Explicit Instagram account token and Graph version required');
  }
  async sendText(
    recipientId: string,
    text: string,
    lastInboundAt: number,
    now: number,
    signal?: AbortSignal,
  ) {
    if (now - lastInboundAt >= 86400000 || lastInboundAt > now || !text || text.length > 1000)
      throw new DeliveryRejected('Outside supported response window or text limit');
    const response = await this.transport(
      `https://graph.instagram.com/${this.version}/${this.accountId}/messages`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipient: { id: recipientId }, message: { text } }),
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(30000)])
          : AbortSignal.timeout(30000),
        redirect: 'error',
      },
    );
    if (!response.ok) {
      if (response.status >= 400 && response.status < 500)
        throw new DeliveryRejected('Instagram rejected delivery');
      throw Error('Instagram delivery unconfirmed');
    }
    return z.object({ message_id: z.string().min(1) }).parse(await response.json()).message_id;
  }
  async sendImage(
    recipientId: string,
    url: string,
    lastInboundAt: number,
    now: number,
    signal?: AbortSignal,
  ) {
    if (!url.startsWith('https://') || now - lastInboundAt >= 86400000 || lastInboundAt > now)
      throw new DeliveryRejected('Image delivery conditions unmet');
    const response = await this.transport(
      `https://graph.instagram.com/${this.version}/${this.accountId}/messages`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipient: { id: recipientId },
          message: { attachment: { type: 'image', payload: { url } } },
        }),
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(30000)])
          : AbortSignal.timeout(30000),
        redirect: 'error',
      },
    );
    if (!response.ok) {
      if (response.status < 500) throw new DeliveryRejected('Instagram image rejected');
      throw Error('Instagram image unconfirmed');
    }
    return z.object({ message_id: z.string() }).parse(await response.json()).message_id;
  }
}
