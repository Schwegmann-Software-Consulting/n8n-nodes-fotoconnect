import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { actionProperties } from './description';
import { resourceSpec } from './resources';
import { apiRequest, type Authentication, idempotencyKey, listAll, listEvents } from './transport';

/** `YYYY-MM-DD` of a date or date-time parameter. */
export function toDate(value: unknown): string | undefined {
	if (typeof value !== 'string' || value.trim() === '') return undefined;
	const match = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
	return match ? match[1] : undefined;
}

/** An ISO 8601 date-time of a date-time parameter. */
export function toDateTime(value: unknown): string | undefined {
	if (typeof value !== 'string' || value.trim() === '') return undefined;
	const parsed = new Date(value);
	return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
}

export class FotoConnect implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'FotoConnect',
		name: 'fotoConnect',
		icon: { light: 'file:../../icons/fotoconnect.svg', dark: 'file:../../icons/fotoconnect.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Read and write bookings, clients, quotes, invoices and the calendar of a FotoConnect account',
		defaults: { name: 'FotoConnect' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'fotoConnectApi',
				required: true,
				displayOptions: { show: { authentication: ['accessToken'] } },
			},
			{
				name: 'fotoConnectOAuth2Api',
				required: true,
				displayOptions: { show: { authentication: ['oAuth2'] } },
			},
		],
		properties: actionProperties,
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const results = await runOperation.call(this, i);
				for (const json of results) returnData.push({ json, pairedItem: { item: i } });
			} catch (error) {
				const failure =
					error instanceof NodeApiError || error instanceof NodeOperationError
						? error
						: new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
				if (this.continueOnFail()) {
					returnData.push({ json: { error: failure.message }, pairedItem: { item: i } });
					continue;
				}
				throw failure;
			}
		}

		return [returnData];
	}
}

function keyFor(this: IExecuteFunctions, given: unknown, itemIndex: number): string {
	if (typeof given === 'string' && given.trim() !== '') return given.trim();
	return idempotencyKey(this.getExecutionId(), this.getNode().id, itemIndex);
}

async function runOperation(this: IExecuteFunctions, i: number): Promise<IDataObject[]> {
	const authentication = this.getNodeParameter('authentication', i) as Authentication;
	const resource = this.getNodeParameter('resource', i) as string;
	const operation = this.getNodeParameter('operation', i) as string;
	const spec = resourceSpec(resource);
	if (!spec) {
		throw new NodeOperationError(this.getNode(), `Unknown resource "${resource}"`, { itemIndex: i });
	}

	if (operation === 'get') {
		if (resource === 'account') return [await apiRequest.call(this, authentication, 'GET', spec.path)];
		const id = encodeURIComponent((this.getNodeParameter('id', i) as string).trim());
		return [await apiRequest.call(this, authentication, 'GET', `${spec.path}/${id}`)];
	}

	if (operation === 'getAll') {
		if (resource === 'webhook') {
			const list = await apiRequest.call(this, authentication, 'GET', spec.path);
			return (list.items as IDataObject[] | undefined) ?? [];
		}
		const returnAll = this.getNodeParameter('returnAll', i) as boolean;
		const limit = returnAll ? undefined : (this.getNodeParameter('limit', i) as number);
		if (resource === 'event') {
			const filters = this.getNodeParameter('filters', i, {}) as IDataObject;
			const after = typeof filters.after === 'number' ? filters.after : 0;
			const eventTypes = Array.isArray(filters.eventTypes) ? (filters.eventTypes as string[]) : [];
			return await listEvents.call(this, authentication, after, eventTypes, limit);
		}
		const qs: IDataObject = {};
		if (spec.filters.length > 0) {
			const filters = this.getNodeParameter('filters', i) as IDataObject;
			const updatedSince = toDateTime(filters.updatedSince);
			if (updatedSince) qs.updated_since = updatedSince;
			const bookedDate = toDate(filters.bookedDate);
			if (bookedDate) qs.booked_date = bookedDate;
			if (typeof filters.email === 'string' && filters.email.trim()) qs.email = filters.email.trim();
			if (typeof filters.number === 'string' && filters.number.trim()) qs.number = filters.number.trim();
		}
		return await listAll.call(this, authentication, spec.path, qs, limit);
	}

	if (resource === 'webhook' && operation === 'delete') {
		const id = encodeURIComponent((this.getNodeParameter('id', i) as string).trim());
		await apiRequest.call(this, authentication, 'DELETE', `${spec.path}/${id}`);
		return [{ deleted: true, id: decodeURIComponent(id) }];
	}

	if (resource === 'webhook' && operation === 'create') {
		const body = {
			target_url: (this.getNodeParameter('targetUrl', i) as string).trim(),
			events: this.getNodeParameter('events', i) as string[],
		};
		return [await apiRequest.call(this, authentication, 'POST', spec.path, { body })];
	}

	if (resource === 'calendarBlock' && operation === 'create') {
		const additional = this.getNodeParameter('additionalFields', i) as IDataObject;
		const dateFrom = toDate(this.getNodeParameter('dateFrom', i));
		const dateTo = toDate(this.getNodeParameter('dateTo', i));
		if (!dateFrom || !dateTo) {
			throw new NodeOperationError(this.getNode(), 'From Date and To Date must be dates', { itemIndex: i });
		}
		const body: IDataObject = { date_from: dateFrom, date_to: dateTo };
		if (typeof additional.reason === 'string' && additional.reason.trim()) body.reason = additional.reason.trim();
		return [
			await apiRequest.call(this, authentication, 'POST', spec.path, {
				body,
				headers: { 'Idempotency-Key': keyFor.call(this, additional.idempotencyKey, i) },
			}),
		];
	}

	if (resource === 'message' && operation === 'send') {
		const additional = this.getNodeParameter('additionalFields', i) as IDataObject;
		const body: IDataObject = {
			client_id: (this.getNodeParameter('clientId', i) as string).trim(),
			text: this.getNodeParameter('text', i) as string,
		};
		if (typeof additional.projectId === 'string' && additional.projectId.trim()) {
			body.project_id = additional.projectId.trim();
		}
		return [
			await apiRequest.call(this, authentication, 'POST', spec.path, {
				body,
				headers: { 'Idempotency-Key': keyFor.call(this, additional.idempotencyKey, i) },
			}),
		];
	}

	if (resource === 'quote' && operation === 'create') {
		const additional = this.getNodeParameter('additionalFields', i) as IDataObject;
		const lines = (this.getNodeParameter('lines', i) as { line?: IDataObject[] }).line ?? [];
		if (lines.length === 0) {
			throw new NodeOperationError(this.getNode(), 'A quote needs at least one line', { itemIndex: i });
		}
		const body: IDataObject = {
			client_id: (this.getNodeParameter('clientId', i) as string).trim(),
			lines: lines.map((line) => ({
				description: line.description,
				quantity: line.quantity,
				unit_price: line.unitPrice,
			})),
		};
		if (typeof additional.projectId === 'string' && additional.projectId.trim()) {
			body.project_id = additional.projectId.trim();
		}
		if (typeof additional.currency === 'string' && additional.currency.trim()) {
			body.currency = additional.currency.trim().toUpperCase();
		}
		if (typeof additional.taxRate === 'number') body.tax_rate = additional.taxRate;
		const validUntil = toDateTime(additional.validUntil);
		if (validUntil) body.valid_until = validUntil;
		return [
			await apiRequest.call(this, authentication, 'POST', spec.path, {
				body,
				headers: { 'Idempotency-Key': keyFor.call(this, additional.idempotencyKey, i) },
			}),
		];
	}

	throw new NodeOperationError(this.getNode(), `The operation "${operation}" is not supported for "${resource}"`, {
		itemIndex: i,
	});
}
