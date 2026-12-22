import { describe, expect, it } from 'vitest'
import {
  buildSignedHeaders,
  computeHmacSha256Hex,
  maskSecret,
  sanitizeHeaders,
  verifyWebhookSignature,
} from '#/lib/signature'

describe('webhook signature verification', () => {
  const secret = 'whsec_super_secret_123456'
  const rawBody = JSON.stringify({ hello: 'dootask' })

  it('verifies GitHub X-Hub-Signature-256 HMAC-SHA256', () => {
    const hex = computeHmacSha256Hex(rawBody, secret)
    expect(
      verifyWebhookSignature({
        provider: 'github',
        secret,
        rawBody,
        headers: { 'X-Hub-Signature-256': `sha256=${hex}` },
      }).valid,
    ).toBe(true)

    expect(
      verifyWebhookSignature({
        provider: 'github',
        secret,
        rawBody,
        headers: { 'X-Hub-Signature-256': 'sha256=deadbeef' },
      }).valid,
    ).toBe(false)

    expect(
      verifyWebhookSignature({
        provider: 'github',
        secret,
        rawBody,
        headers: {},
      }).valid,
    ).toBe(false)
  })

  it('verifies GitLab X-Gitlab-Token', () => {
    expect(
      verifyWebhookSignature({
        provider: 'gitlab',
        secret,
        rawBody,
        headers: { 'X-Gitlab-Token': secret },
      }).valid,
    ).toBe(true)

    expect(
      verifyWebhookSignature({
        provider: 'gitlab',
        secret,
        rawBody,
        headers: { 'X-Gitlab-Token': 'wrong-token' },
      }).valid,
    ).toBe(false)
  })

  it('verifies Gitea X-Gitea-Signature', () => {
    const hex = computeHmacSha256Hex(rawBody, secret)
    expect(
      verifyWebhookSignature({
        provider: 'gitea',
        secret,
        rawBody,
        headers: { 'X-Gitea-Signature': hex },
      }).valid,
    ).toBe(true)

    expect(
      verifyWebhookSignature({
        provider: 'gitea',
        secret,
        rawBody,
        headers: { 'X-Gitea-Signature': '0000' },
      }).valid,
    ).toBe(false)
  })

  it('verifies Generic X-Webhook-Secret and X-Signature-256', () => {
    const hex = computeHmacSha256Hex(rawBody, secret)
    expect(
      verifyWebhookSignature({
        provider: 'generic',
        secret,
        rawBody,
        headers: { 'X-Webhook-Secret': secret },
      }).valid,
    ).toBe(true)

    expect(
      verifyWebhookSignature({
        provider: 'generic',
        secret,
        rawBody,
        headers: { 'X-Signature-256': `sha256=${hex}` },
      }).valid,
    ).toBe(true)

    expect(
      verifyWebhookSignature({
        provider: 'generic',
        secret,
        rawBody,
        headers: { 'X-Webhook-Secret': 'bad' },
      }).valid,
    ).toBe(false)
  })

  it('allows unsigned requests when connector has no secret', () => {
    expect(
      verifyWebhookSignature({
        provider: 'github',
        secret: '',
        rawBody,
        headers: {},
      }).valid,
    ).toBe(true)
  })

  it('generates valid signed headers via buildSignedHeaders for all providers', () => {
    const providers = [
      'github',
      'gitlab',
      'gitea',
      'sentry',
      'prometheus',
      'generic',
    ] as const
    for (const provider of providers) {
      const headers = buildSignedHeaders({ provider, secret, rawBody })
      expect(
        verifyWebhookSignature({ provider, secret, rawBody, headers }).valid,
      ).toBe(true)
    }
  })

  it('sanitizes sensitive headers and masks secrets', () => {
    const sanitized = sanitizeHeaders({
      Authorization: 'Bearer top-secret',
      'X-Gitlab-Token': 'my-token',
      'X-Webhook-Secret': 'my-secret',
      'X-GitHub-Event': 'push',
    })
    expect(sanitized.authorization).toBe('***REDACTED***')
    expect(sanitized['x-gitlab-token']).toBe('***REDACTED***')
    expect(sanitized['x-webhook-secret']).toBe('***REDACTED***')
    expect(sanitized['x-github-event']).toBe('push')
    expect(maskSecret(secret)).toBe('whse••••••••3456')
  })
})
