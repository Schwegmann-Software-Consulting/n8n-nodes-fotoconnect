import type { IDataObject, IExecuteFunctions, INode } from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';

import { FotoConnect, toDate, toDateTime } from '../nodes/FotoConnect/FotoConnect.node';
import { idempotencyKey } from '../nodes/FotoConnect/transport';
import { contract, contractPath, fakeApi } from './fakeApi';

const node: INode = {
	id: 'node-1',
	name: 'FotoConnect',
	type: 'n8n-nodes-fotoconnect.fotoConnect',
	typeVersion: 1,
	position: [0, 0],
	parameters: {},
};

function context(
	parameters: IDataObject,
	api: ReturnType<typeof fakeApi>,
	options: { items?: number; continueOnFail?: boolean; credentials?: IDataObject } = {},
): IExecuteFunctions {
	const fake = {
		getInputData: () => Array.from({ length: options.items ?? 1 }, () => ({ json: {} })),
		getNodeParameter: (name: string, _index: number, fallback?: unknown) =>
			name in parameters ? parameters[name] : fallback,
		getNode: () => node,
		getExecutionId: () => 'execution-7',
		continueOnFail: () => options.continueOnFail ?? false,
		getCredentials: async () =>
			options.credentials ?? { accessToken: 'fc_pat_fixture', baseUrl: 'https://api.foto-connect.com' },
		helpers: { httpRequestWithAuthentication: api.request },
	};
	return fake as unknown as IExecuteFunctions;
}

async function run(parameters: IDataObject, api: ReturnType<typeof fakeApi>, options = {}) {
	const [output] = await new FotoConnect().execute.call(context(parameters, api, options));
	return output;
}

describe('the operations', () => {
	it('offer no busy-block replacement, which only a calendar connection may call', () => {
		const { properties } = new FotoConnect().description;
		const resource = properties.find((property) => property.name === 'resource');
		const values = (resource?.options ?? []).map((option) => (option as { value: string }).value);
		expect(values).not.toContain('busyBlock');
		expect(contract.paths['/api/v1/busy-blocks']).toBeDefined();
	});

	it('get a booking by its id with the personal token credential', async () => {
		const api = fakeApi([() => ({ body: { id: 'b-1', status: 'confirmed' } })]);
		const output = await run(
			{ authentication: 'accessToken', resource: 'booking', operation: 'get', id: ' b-1 ' },
			api,
		);
		expect(output).toEqual([{ json: { id: 'b-1', status: 'confirmed' }, pairedItem: { item: 0 } }]);
		expect(api.requests[0]).toMatchObject({
			credentialType: 'fotoConnectApi',
			method: 'GET',
			url: 'https://api.foto-connect.com/api/v1/bookings/b-1',
		});
	});

	it('use the OAuth2 credential and the production host with OAuth2', async () => {
		const api = fakeApi([() => ({ body: { id: 'a-1', scopes: ['bookings:read'] } })]);
		await run({ authentication: 'oAuth2', resource: 'account', operation: 'get' }, api);
		expect(api.requests[0]).toMatchObject({
			credentialType: 'fotoConnectOAuth2Api',
			url: 'https://api.foto-connect.com/api/v1/me',
		});
	});

	it('take the base URL of the token credential, without a trailing slash', async () => {
		const api = fakeApi([() => ({ body: { id: 'a-1', scopes: [] } })]);
		await run({ authentication: 'accessToken', resource: 'account', operation: 'get' }, api, {
			credentials: { accessToken: 'fc_pat_fixture', baseUrl: 'https://api.staging.example/' },
		});
		expect(api.requests[0].url).toBe('https://api.staging.example/api/v1/me');
	});

	it('follow the cursor until the limit is reached', async () => {
		const api = fakeApi([
			() => ({ body: { items: [{ id: 'c-1' }, { id: 'c-2' }], next_cursor: 'next-1' } }),
			() => ({ body: { items: [{ id: 'c-3' }, { id: 'c-4' }], next_cursor: 'next-2' } }),
		]);
		const output = await run(
			{
				authentication: 'accessToken',
				resource: 'client',
				operation: 'getAll',
				returnAll: false,
				limit: 3,
				filters: { email: ' kunde@example.com ' },
			},
			api,
		);
		expect(output.map((item) => item.json.id)).toEqual(['c-1', 'c-2', 'c-3']);
		expect(api.requests[0].qs).toEqual({ email: 'kunde@example.com', limit: 3 });
		expect(api.requests[1].qs).toEqual({ email: 'kunde@example.com', limit: 1, cursor: 'next-1' });
	});

	it('read every page with Return All and pass the filters in the API format', async () => {
		const api = fakeApi([
			() => ({ body: { items: [{ id: 'b-1' }], next_cursor: 'n' } }),
			() => ({ body: { items: [{ id: 'b-2' }], next_cursor: null } }),
		]);
		const output = await run(
			{
				authentication: 'accessToken',
				resource: 'booking',
				operation: 'getAll',
				returnAll: true,
				filters: { updatedSince: '2027-03-01T10:00:00.000Z', bookedDate: '2027-03-15T00:00:00' },
			},
			api,
		);
		expect(output).toHaveLength(2);
		expect(api.requests[0].qs).toEqual({
			updated_since: '2027-03-01T10:00:00.000Z',
			booked_date: '2027-03-15',
			limit: 100,
		});
	});

	it('find an invoice by its number', async () => {
		const api = fakeApi([() => ({ body: { items: [{ number: 'RE-2027-0042' }] } })]);
		await run(
			{
				authentication: 'accessToken',
				resource: 'invoice',
				operation: 'getAll',
				returnAll: false,
				limit: 1,
				filters: { number: 'RE-2027-0042' },
			},
			api,
		);
		expect(api.requests[0].qs).toEqual({ number: 'RE-2027-0042', limit: 1 });
	});

	it('read the event log after a sequence number while has_more is set', async () => {
		const api = fakeApi([
			() => ({ body: { items: [{ sequence: 5 }, { sequence: 6 }], last_sequence: 6, has_more: true } }),
			() => ({ body: { items: [{ sequence: 7 }], last_sequence: 7, has_more: false } }),
		]);
		const output = await run(
			{
				authentication: 'accessToken',
				resource: 'event',
				operation: 'getAll',
				returnAll: true,
				filters: { after: 4, eventTypes: ['booking.confirmed', 'invoice.paid'] },
			},
			api,
		);
		expect(output.map((item) => item.json.sequence)).toEqual([5, 6, 7]);
		expect(api.requests[0].qs).toEqual({
			after: 4,
			limit: 500,
			event_types: ['booking.confirmed', 'invoice.paid'],
		});
		expect(api.requests[1].qs).toMatchObject({ after: 6 });
	});

	it('create a quote draft with an idempotency key per execution, node and item', async () => {
		const api = fakeApi([
			() => ({ status: 201, body: { id: 'q-1', status: 'draft' } }),
			() => ({ status: 201, body: { id: 'q-2', status: 'draft' } }),
		]);
		await run(
			{
				authentication: 'accessToken',
				resource: 'quote',
				operation: 'create',
				clientId: 'c-1',
				lines: { line: [{ description: 'Reportage', quantity: 4, unitPrice: 150 }] },
				additionalFields: { taxRate: 19, currency: 'eur', validUntil: '2027-03-31T00:00:00.000Z' },
			},
			api,
			{ items: 2 },
		);
		expect(api.requests[0].body).toEqual({
			client_id: 'c-1',
			lines: [{ description: 'Reportage', quantity: 4, unit_price: 150 }],
			tax_rate: 19,
			currency: 'EUR',
			valid_until: '2027-03-31T00:00:00.000Z',
		});
		const keys = api.requests.map((request) => request.headers?.['Idempotency-Key']);
		expect(keys).toEqual([idempotencyKey('execution-7', 'node-1', 0), idempotencyKey('execution-7', 'node-1', 1)]);
		expect(keys[0]).not.toEqual(keys[1]);
		expect(String(keys[0]).length).toBeLessThanOrEqual(255);
	});

	it('send a message with the given idempotency key and project', async () => {
		const api = fakeApi([() => ({ status: 201, body: { id: 'm-1' } })]);
		await run(
			{
				authentication: 'accessToken',
				resource: 'message',
				operation: 'send',
				clientId: 'c-1',
				text: 'Danke für die Buchung!',
				additionalFields: { projectId: 'p-1', idempotencyKey: 'form-entry-42' },
			},
			api,
		);
		expect(api.requests[0]).toMatchObject({
			method: 'POST',
			path: '/api/v1/messages',
			body: { client_id: 'c-1', text: 'Danke für die Buchung!', project_id: 'p-1' },
			headers: { 'Idempotency-Key': 'form-entry-42' },
		});
	});

	it('block whole days and send dates, not times', async () => {
		const api = fakeApi([() => ({ status: 201, body: { id: 'cb-1' } })]);
		await run(
			{
				authentication: 'accessToken',
				resource: 'calendarBlock',
				operation: 'create',
				dateFrom: '2027-04-01T00:00:00',
				dateTo: '2027-04-03T00:00:00',
				additionalFields: { reason: 'Urlaub' },
			},
			api,
		);
		expect(api.requests[0].body).toEqual({ date_from: '2027-04-01', date_to: '2027-04-03', reason: 'Urlaub' });
	});

	it('turn a refusal into a NodeApiError that names the stable code', async () => {
		const api = fakeApi([() => ({ status: 403, body: { detail: 'insufficient_scope' } })]);
		const failure = run({ authentication: 'accessToken', resource: 'quote', operation: 'get', id: 'q-1' }, api);
		await expect(failure).rejects.toBeInstanceOf(NodeApiError);
		await expect(failure).rejects.toThrow(/insufficient_scope/);
	});

	it('keep going with continueOnFail and report the error on the item', async () => {
		const api = fakeApi([() => ({ status: 404, body: { detail: 'not_found' } })]);
		const output = await run(
			{ authentication: 'accessToken', resource: 'review', operation: 'get', id: 'r-1' },
			api,
			{ continueOnFail: true },
		);
		expect(output[0].json.error).toMatch(/not_found/);
		expect(output[0].pairedItem).toEqual({ item: 0 });
	});
});

describe('every request path the node can build', () => {
	it('exists in the contract', () => {
		const used = [
			['GET', '/api/v1/me'],
			['GET', '/api/v1/events'],
			['GET', '/api/v1/webhooks'],
			['POST', '/api/v1/webhooks'],
			['GET', '/api/v1/webhooks/x'],
			['DELETE', '/api/v1/webhooks/x'],
			['POST', '/api/v1/quotes'],
			['POST', '/api/v1/messages'],
			['POST', '/api/v1/calendar-blocks'],
		];
		for (const resource of ['bookings', 'calendar-blocks', 'clients', 'galleries', 'invoices', 'messages', 'payments', 'projects', 'quotes', 'reviews']) {
			used.push(['GET', `/api/v1/${resource}`], ['GET', `/api/v1/${resource}/x`]);
		}
		for (const [method, path] of used) expect(contractPath(method, path), `${method} ${path}`).toBeDefined();
	});
});

describe('date parameters', () => {
	it('keep the day of a date-time and refuse what is no date', () => {
		expect(toDate('2027-03-15T23:30:00')).toBe('2027-03-15');
		expect(toDate('15.03.2027')).toBeUndefined();
		expect(toDate('')).toBeUndefined();
		expect(toDateTime('2027-03-15T10:00:00Z')).toBe('2027-03-15T10:00:00.000Z');
		expect(toDateTime('morgen')).toBeUndefined();
	});
});
