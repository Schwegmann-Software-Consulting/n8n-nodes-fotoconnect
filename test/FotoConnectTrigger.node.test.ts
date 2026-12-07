import type { IDataObject, IHookFunctions, INode, IWebhookFunctions } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';

import { FotoConnectTrigger, neededScopes } from '../nodes/FotoConnectTrigger/FotoConnectTrigger.node';
import { sign, verifySignature } from '../nodes/FotoConnectTrigger/signature';
import { fakeApi, samples } from './fakeApi';

const node: INode = {
	id: 'trigger-1',
	name: 'FotoConnect Trigger',
	type: 'n8n-nodes-fotoconnect.fotoConnectTrigger',
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
};

const WEBHOOK_URL = 'https://n8n.example.com/webhook/0b5c/webhook';
// Not a credential: the fixed input of the signature test vector below.
const VECTOR_SIGNING_INPUT = 'whsec_test-vector-secret';

function hookContext(staticData: IDataObject, api: ReturnType<typeof fakeApi>, events: string[]): IHookFunctions {
	const fake = {
		getWorkflowStaticData: () => staticData,
		getNodeParameter: (name: string) => ({ authentication: 'accessToken', events })[name],
		getNodeWebhookUrl: () => WEBHOOK_URL,
		getNode: () => node,
		getCredentials: async () => ({ accessToken: 'fc_pat_fixture', baseUrl: 'https://api.foto-connect.com' }),
		helpers: { httpRequestWithAuthentication: api.request },
	};
	return fake as unknown as IHookFunctions;
}

const methods = new FotoConnectTrigger().webhookMethods.default;

describe('switching the workflow on and off', () => {
	it('creates exactly one subscription and keeps its id and secret', async () => {
		const staticData: IDataObject = {};
		const api = fakeApi([
			() => ({
				status: 201,
				body: {
					id: 'wh-1',
					target_url: WEBHOOK_URL,
					events: ['booking.confirmed'],
					status: 'active',
					created_at: '2027-03-01T09:30:00Z',
					secret: 'whsec_from_create',
				},
			}),
			() => ({ body: { id: 'wh-1', target_url: WEBHOOK_URL, events: ['booking.confirmed'], status: 'active' } }),
		]);
		const ctx = hookContext(staticData, api, ['booking.confirmed']);

		expect(await methods.checkExists.call(ctx)).toBe(false);
		expect(api.requests).toHaveLength(0);
		expect(await methods.create.call(ctx)).toBe(true);
		expect(staticData).toEqual({ webhookId: 'wh-1', secret: 'whsec_from_create' });
		expect(api.requests[0]).toMatchObject({
			method: 'POST',
			path: '/api/v1/webhooks',
			body: { target_url: WEBHOOK_URL, events: ['booking.confirmed'] },
		});

		// n8n asks again on the next activation: the subscription is kept.
		expect(await methods.checkExists.call(ctx)).toBe(true);
		expect(api.requests.filter((request) => request.method === 'POST')).toHaveLength(1);
	});

	it('deletes the subscription on deactivation and forgets it', async () => {
		const staticData: IDataObject = { webhookId: 'wh-1', secret: 'whsec_x' };
		const api = fakeApi([() => ({ status: 204 })]);
		expect(await methods.delete.call(hookContext(staticData, api, ['booking.confirmed']))).toBe(true);
		expect(api.requests[0]).toMatchObject({ method: 'DELETE', path: '/api/v1/webhooks/wh-1' });
		expect(staticData).toEqual({});
	});

	it('treats a subscription that is gone already as deleted', async () => {
		const staticData: IDataObject = { webhookId: 'wh-1', secret: 'whsec_x' };
		const api = fakeApi([() => ({ status: 404, body: { detail: 'webhook_not_found' } })]);
		expect(await methods.delete.call(hookContext(staticData, api, ['booking.confirmed']))).toBe(true);
		expect(staticData).toEqual({});
	});

	it('replaces a subscription the sender switched off (410 or failures)', async () => {
		const staticData: IDataObject = { webhookId: 'wh-1', secret: 'whsec_x' };
		const api = fakeApi([
			() => ({ body: { id: 'wh-1', target_url: WEBHOOK_URL, events: ['booking.confirmed'], status: 'disabled' } }),
			() => ({ status: 204 }),
		]);
		expect(await methods.checkExists.call(hookContext(staticData, api, ['booking.confirmed']))).toBe(false);
		expect(api.requests.map((request) => request.method)).toEqual(['GET', 'DELETE']);
		expect(staticData).toEqual({});
	});

	it('replaces a subscription whose events no longer match the node', async () => {
		const staticData: IDataObject = { webhookId: 'wh-1', secret: 'whsec_x' };
		const api = fakeApi([
			() => ({ body: { id: 'wh-1', target_url: WEBHOOK_URL, events: ['booking.confirmed'], status: 'active' } }),
			() => ({ status: 204 }),
		]);
		const ctx = hookContext(staticData, api, ['booking.confirmed', 'invoice.paid']);
		expect(await methods.checkExists.call(ctx)).toBe(false);
	});

	it('forgets a subscription that no longer exists', async () => {
		const staticData: IDataObject = { webhookId: 'wh-1', secret: 'whsec_x' };
		const api = fakeApi([() => ({ status: 404, body: { detail: 'webhook_not_found' } })]);
		expect(await methods.checkExists.call(hookContext(staticData, api, ['booking.confirmed']))).toBe(false);
		expect(staticData).toEqual({});
	});

	it('names the scopes a refused subscription needs', async () => {
		const api = fakeApi([() => ({ status: 403, body: { detail: 'insufficient_scope' } })]);
		const ctx = hookContext({}, api, ['invoice.paid', 'booking.confirmed']);
		await expect(methods.create.call(ctx)).rejects.toThrow(/webhooks:manage, bookings:read, invoices:read/);
		expect(neededScopes(['client.created'])).toEqual(['webhooks:manage', 'clients:read']);
	});
});

describe('a delivery', () => {
	const body = Buffer.from(JSON.stringify(samples['booking.confirmed']));

	function webhookContext(
		headers: IDataObject,
		raw: Buffer | undefined,
		events = ['booking.confirmed'],
		parsedBody?: IDataObject,
	) {
		const response = { statusCode: 200, payload: undefined as unknown };
		const fake = {
			getWorkflowStaticData: () => ({ webhookId: 'wh-1', secret: VECTOR_SIGNING_INPUT }),
			getRequestObject: () => ({ rawBody: raw }),
			getHeaderData: () => headers,
			getBodyData: () => parsedBody ?? JSON.parse(raw ? raw.toString() : '{}'),
			getNodeParameter: (name: string) => ({ events })[name],
			getResponseObject: () => ({
				status(code: number) {
					response.statusCode = code;
					return this;
				},
				json(payload: unknown) {
					response.payload = payload;
				},
			}),
			helpers: { returnJsonArray: (data: IDataObject) => [{ json: data }] },
		};
		return { ctx: fake as unknown as IWebhookFunctions, response };
	}

	const now = () => String(Math.floor(Date.now() / 1000));

	it('starts the workflow with the event when the signature is right', async () => {
		const timestamp = now();
		const { ctx } = webhookContext(
			{ 'x-fotoconnect-timestamp': timestamp, 'x-fotoconnect-signature': sign(VECTOR_SIGNING_INPUT, timestamp, body) },
			body,
		);
		const result = await new FotoConnectTrigger().webhook.call(ctx);
		expect(result.workflowData?.[0][0].json).toEqual(samples['booking.confirmed']);
	});

	it('emits only the signed bytes, never a differing parsed body', async () => {
		const timestamp = now();
		const confirmed = samples['booking.confirmed'] as IDataObject & { data: IDataObject };
		const forged = { ...confirmed, data: { ...confirmed.data, price_total: 1 } };
		const { ctx } = webhookContext(
			{ 'x-fotoconnect-timestamp': timestamp, 'x-fotoconnect-signature': sign(VECTOR_SIGNING_INPUT, timestamp, body) },
			body,
			['booking.confirmed'],
			forged,
		);
		const result = await new FotoConnectTrigger().webhook.call(ctx);
		expect(result.workflowData?.[0][0].json).toEqual(samples['booking.confirmed']);
		expect((result.workflowData?.[0][0].json.data as IDataObject).price_total).toBe(720);
	});

	it('refuses a replay outside the 300 second window', async () => {
		const timestamp = String(Math.floor(Date.now() / 1000) - 301);
		const { ctx, response } = webhookContext(
			{ 'x-fotoconnect-timestamp': timestamp, 'x-fotoconnect-signature': sign(VECTOR_SIGNING_INPUT, timestamp, body) },
			body,
		);
		expect(await new FotoConnectTrigger().webhook.call(ctx)).toEqual({ noWebhookResponse: true });
		expect(response).toEqual({ statusCode: 401, payload: { error: 'signature_expired' } });
	});

	it('refuses signed bytes that are not a JSON object', async () => {
		const timestamp = now();
		const notJson = Buffer.from('not json');
		const { ctx, response } = webhookContext(
			{ 'x-fotoconnect-timestamp': timestamp, 'x-fotoconnect-signature': sign(VECTOR_SIGNING_INPUT, timestamp, notJson) },
			notJson,
		);
		await new FotoConnectTrigger().webhook.call(ctx);
		expect(response).toEqual({ statusCode: 400, payload: { error: 'delivery_not_json' } });
	});

	it('refuses a wrong signature with 401 and starts nothing', async () => {
		const timestamp = now();
		const { ctx, response } = webhookContext(
			{ 'x-fotoconnect-timestamp': timestamp, 'x-fotoconnect-signature': sign('whsec_other', timestamp, body) },
			body,
		);
		const result = await new FotoConnectTrigger().webhook.call(ctx);
		expect(result).toEqual({ noWebhookResponse: true });
		expect(response).toEqual({ statusCode: 401, payload: { error: 'signature_mismatch' } });
	});

	it('refuses a delivery without the raw body or the headers', async () => {
		const { ctx, response } = webhookContext({}, body);
		await new FotoConnectTrigger().webhook.call(ctx);
		expect(response.statusCode).toBe(401);
		const timestamp = now();
		const second = webhookContext(
			{ 'x-fotoconnect-timestamp': timestamp, 'x-fotoconnect-signature': sign(VECTOR_SIGNING_INPUT, timestamp, body) },
			undefined,
		);
		await new FotoConnectTrigger().webhook.call(second.ctx);
		expect(second.response.statusCode).toBe(401);
	});

	it('acknowledges an event the node does not listen to without starting the workflow', async () => {
		const timestamp = now();
		const { ctx } = webhookContext(
			{ 'x-fotoconnect-timestamp': timestamp, 'x-fotoconnect-signature': sign(VECTOR_SIGNING_INPUT, timestamp, body) },
			body,
			['invoice.paid'],
		);
		expect(await new FotoConnectTrigger().webhook.call(ctx)).toEqual({});
	});
});

describe('the signature', () => {
	// Computed with Python's hmac module, the way the sender computes it.
	const vectorBody = Buffer.from(
		'{"id":"01939a00-0000-7000-8000-000000000101","event":"booking.confirmed","sequence":2}',
	);
	const vectorSignature = 'v1=95d58e7fa4e148ab8e32ce6565d6b7c723469635432cfac138f9ab2afd42ad87';

	it('matches the sender for the same secret, timestamp and bytes', () => {
		expect(sign(VECTOR_SIGNING_INPUT, '1800000000', vectorBody)).toBe(vectorSignature);
		expect(verifySignature(VECTOR_SIGNING_INPUT, '1800000000', vectorSignature, vectorBody, 1800000100)).toBe('valid');
	});

	it('is refused outside the 300 second window and for other bytes', () => {
		expect(verifySignature(VECTOR_SIGNING_INPUT, '1800000000', vectorSignature, vectorBody, 1800000301)).toBe('expired');
		expect(
			verifySignature(VECTOR_SIGNING_INPUT, '1800000000', vectorSignature, Buffer.from(`${vectorBody} `), 1800000000),
		).toBe('mismatch');
		expect(verifySignature(VECTOR_SIGNING_INPUT, 'soon', vectorSignature, vectorBody, 1800000000)).toBe('missing');
	});
});
