const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function makeCode() {
  return Array.from(crypto.getRandomValues(new Uint8Array(5)), (byte) => alphabet[byte & 31]).join('');
}

export function makeToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function fingerprint(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
