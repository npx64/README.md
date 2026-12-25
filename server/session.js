/**
 * Stateless sessions. The GitHub token lives only inside an AES-256-GCM sealed,
 * HttpOnly cookie, so page scripts can never read it and nothing is stored on disk.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export function createSealer(secret) {
  const key = createHash('sha256').update(secret).digest();
  return {
    seal(value, maxAgeSeconds) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const payload = JSON.stringify({ value, expires: Date.now() + maxAgeSeconds * 1000 });
      const body = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
    },
    open(sealed) {
      try {
        const bytes = Buffer.from(sealed, 'base64url');
        const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12), { authTagLength: 16 });
        decipher.setAuthTag(bytes.subarray(12, 28));
        const text = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
        const { value, expires } = JSON.parse(text);
        return expires > Date.now() ? value : null;
      } catch {
        return null; // Tampered, truncated, or sealed with another key.
      }
    },
  };
}

export function readCookie(request, name) {
  for (const part of (request.headers.cookie ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}
