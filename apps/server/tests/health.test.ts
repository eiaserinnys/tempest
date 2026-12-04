import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';

describe('GET /health', () => {
  it('returns the service version', async () => {
    const app = buildApp({
      TEMPEST_DB_FILE: ':memory:',
      BASE_URL: 'https://tempest.example',
      GOOGLE_CLIENT_ID: 'client-id',
      GOOGLE_CLIENT_SECRET: 'client-secret',
      ALLOWED_EMAILS: 'director@example.com',
      SESSION_SECRET: 'test-session-secret',
      TEMPEST_BEARER_TOKEN: 'agent-token',
      TEMPEST_WORKER_TOKEN: 'runner-token',
    });
    const response = await app.inject({ method: 'GET', url: '/health' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true, version: '0.1.0' });
    await app.close();
  });
});
