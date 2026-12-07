import type { IDataObject, IHttpRequestOptions } from 'n8n-workflow';

import contractDocument from '../contract/public-api-v1.json';
import sampleDeliveries from '../contract/webhook-samples.json';

export const contract = contractDocument as unknown as { paths: Record<string, Record<string, unknown>> };

export const samples = sampleDeliveries as unknown as Record<string, IDataObject>;

/** The contract's path template a concrete path matches, or undefined. */
export function contractPath(method: string, path: string): string | undefined {
	return Object.keys(contract.paths).find((template) => {
		const pattern = new RegExp(`^${template.replace(/\{[^}]+\}/g, '[^/]+')}$`);
		return pattern.test(path) && method.toLowerCase() in contract.paths[template];
	});
}

export interface Recorded {
	credentialType: string;
	method: string;
	url: string;
	path: string;
	qs?: IDataObject;
	body?: IDataObject;
	headers?: IDataObject;
}

type Handler = (request: Recorded) => { status?: number; body?: unknown };

/**
 * A stand-in for `helpers.httpRequestWithAuthentication`: answers from the
 * handlers in order, records every request, and fails a test that calls a
 * path or method the contract does not have. A refusal is thrown the way
 * n8n throws it: a NodeApiError-like object whose cause is the HTTP error.
 */
export function fakeApi(handlers: Handler[]) {
	const requests: Recorded[] = [];
	const queue = [...handlers];
	const request = async (credentialType: string, options: IHttpRequestOptions) => {
		const url = new URL(options.url);
		const recorded: Recorded = {
			credentialType,
			method: options.method ?? 'GET',
			url: options.url,
			path: url.pathname,
			qs: options.qs as IDataObject | undefined,
			body: options.body as IDataObject | undefined,
			headers: options.headers as IDataObject | undefined,
		};
		requests.push(recorded);
		if (!contractPath(recorded.method, recorded.path)) {
			throw new Error(`Not in the contract: ${recorded.method} ${recorded.path}`);
		}
		const handler = queue.shift();
		if (!handler) throw new Error(`Unexpected request: ${recorded.method} ${recorded.path}`);
		const answer = handler(recorded);
		const status = answer.status ?? 200;
		if (status >= 400) {
			throw Object.assign(new Error(`Request failed with status code ${status}`), {
				httpCode: String(status),
				cause: { response: { status, data: answer.body } },
			});
		}
		return answer.body;
	};
	return { requests, request, pending: () => queue.length };
}
