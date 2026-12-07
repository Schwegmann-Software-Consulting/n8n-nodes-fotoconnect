import { createHmac, timingSafeEqual } from 'crypto';

// The headers of a delivery (backend: services/public_api/webhooks.py).
export const TIMESTAMP_HEADER = 'x-fotoconnect-timestamp';
export const SIGNATURE_HEADER = 'x-fotoconnect-signature';
export const EVENT_HEADER = 'x-fotoconnect-event';
export const DELIVERY_HEADER = 'x-fotoconnect-delivery';

// The replay window the sender names for receivers.
export const SIGNATURE_MAX_AGE_SECONDS = 300;

export type SignatureCheck = 'valid' | 'missing' | 'expired' | 'mismatch';

/** `v1=<hex(hmac_sha256(secret, timestamp + "." + body))>` over the exact body bytes. */
export function sign(secret: string, timestamp: string, body: Buffer): string {
	const digest = createHmac('sha256', secret)
		.update(Buffer.concat([Buffer.from(`${timestamp}.`), body]))
		.digest('hex');
	return `v1=${digest}`;
}

export function verifySignature(
	secret: string,
	timestamp: string | undefined,
	signature: string | undefined,
	body: Buffer | undefined,
	nowSeconds: number,
): SignatureCheck {
	if (!timestamp || !signature || !body || !/^\d+$/.test(timestamp)) return 'missing';
	if (Math.abs(nowSeconds - Number(timestamp)) > SIGNATURE_MAX_AGE_SECONDS) return 'expired';
	const expected = Buffer.from(sign(secret, timestamp, body));
	const given = Buffer.from(signature.trim());
	if (expected.length !== given.length) return 'mismatch';
	return timingSafeEqual(expected, given) ? 'valid' : 'mismatch';
}
