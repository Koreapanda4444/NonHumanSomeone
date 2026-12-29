import express, { type Express } from 'express';
import type { AppDependencies } from './app.js';
export function registerInstagram(app: Express, deps: AppDependencies) {
  app.get('/webhooks/instagram', (req, res) => {
    const webhook = deps.instagram;
    if (!webhook?.enabled()) {
      res.sendStatus(503);
      return;
    }
    const challenge = req.query['hub.challenge'];
    if (
      req.query['hub.mode'] !== 'subscribe' ||
      typeof challenge !== 'string' ||
      challenge.length > 200 ||
      !webhook.verifyTokenMatches(String(req.query['hub.verify_token'] ?? ''))
    ) {
      res.sendStatus(403);
      return;
    }
    res.type('text/plain').send(challenge);
  });
  app.post(
    '/webhooks/instagram',
    express.raw({ type: 'application/json', limit: '1mb' }),
    (req, res) => {
      const webhook = deps.instagram;
      if (!webhook?.enabled()) {
        res.sendStatus(503);
        return;
      }
      if (
        !Buffer.isBuffer(req.body) ||
        !webhook.signature(req.body, req.get('X-Hub-Signature-256'))
      ) {
        res.sendStatus(403);
        return;
      }
      try {
        const stored = webhook.accept(req.body);
        res.status(200).json({ accepted: stored.length });
      } catch {
        res.status(400).json({ error: 'Invalid webhook payload' });
      }
    },
  );
}
