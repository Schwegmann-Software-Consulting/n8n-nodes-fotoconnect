import { createHash } from 'crypto';
import type {
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';

export const DEFAULT_BASE_URL = 'https://api.foto-connect.com';

export type Authentication = 'accessToken' | 'oAuth2';

export function credentialTypeOf(authentication: Authentication): string {
	return authentication === 'oAuth2' ? 'fotoConnectOAuth2Api' : 'fotoConnectApi';
}

// The page size the API allows at most (queries.MAX_PAGE_SIZE) and the one
// of the event log (events.MAX_PAGE_SIZE).
export const MAX_PAGE_SIZE = 100;
export const MAX_EVENT_PAGE_SIZE = 500;

// What the API says about a refusal: `{"detail": "<code>"}`.
const ERROR_MESSAGES: Record<string, string> = {
	not_authenticated: 'The request carried no token',
	invalid_token: 'The token is unknown, expired or revoked',
	insufficient_scope: 'The token lacks the scope this operation needs',
	plan_upgrade_required: "The account's plan does not include the API",
	not_found: 'Not found, or not visible to this account',
	invalid_cursor: 'The cursor is not valid',
	invalid_request: 'A parameter or field does not fit the API',
	photographer_profile_required: 'The account has no photographer profile',
	idempotency_key_required: 'The request needs an Idempotency-Key',
	idempotency_key_reused: 'The Idempotency-Key was used before with other data',
	rate_limited: 'Rate limit reached (60 requests per minute, 10,000 per day)',
	webhook_url_invalid: 'The webhook URL must be https on port 443',
	webhook_target_not_public: 'The webhook URL does not resolve to a public address',
	webhook_target_not_allowed: 'The webhook URL points to FotoConnect itself',
	webhook_events_invalid: 'The list of events is empty or unknown',
	webhook_not_found: 'The webhook subscription does not exist',
	plan_limit_reached: "The plan's number of webhook subscriptions is reached",
};

type Context = IExecuteFunctions | IHookFunctions | ILoadOptionsFunctions;

export async function baseUrlOf(this: Context, authentication: Authentication): Promise<string> {
	if (authentication !== 'accessToken') return DEFAULT_BASE_URL;
	const credentials = await this.getCredentials(credentialTypeOf(authentication));
	const configured = typeof credentials.baseUrl === 'string' ? credentials.baseUrl.trim() : '';
	return (configured || DEFAULT_BASE_URL).replace(/\/+$/, '');
}

export interface RequestParts {
	qs?: IDataObject;
	body?: IDataObject;
	headers?: IDataObject;
	/** Extra text for the error message, given the API's error code. */
	hint?: (code: string | undefined) => string | undefined;
}

/** The stable error code of a refused request (`{"detail": "<code>"}`). */
export function refusalCode(error: unknown): string | undefined {
	const candidate = error as {
		response?: { data?: unknown; body?: unknown };
		cause?: { response?: { data?: unknown } };
	};
	const data = candidate.response?.data ?? candidate.cause?.response?.data ?? candidate.response?.body;
	if (data && typeof data === 'object' && typeof (data as IDataObject).detail === 'string') {
		return (data as IDataObject).detail as string;
	}
	return undefined;
}

/** The HTTP status of a refused request. */
export function refusalStatus(error: unknown): number | undefined {
	const candidate = error as {
		httpCode?: string;
		statusCode?: number;
		status?: number;
		response?: { status?: number };
	};
	const status =
		candidate.response?.status ?? candidate.statusCode ?? candidate.status ?? Number(candidate.httpCode);
	return Number.isFinite(status) ? Number(status) : undefined;
}

/** The refusal as an n8n error, with the API's stable code in its message. */
export function refusalError(
	context: Context,
	status: number | undefined,
	code: string | undefined,
	hint?: string,
): NodeApiError {
	const base = code
		? `${ERROR_MESSAGES[code] ?? 'FotoConnect refused the request'} (${code})`
		: `FotoConnect answered HTTP ${status ?? 'error'}`;
	const message = hint ? `${base}: ${hint}` : base;
	return new NodeApiError(
		context.getNode(),
		{ message, code: code ?? '', status: status ?? '' } as JsonObject,
		{ message, httpCode: status ? String(status) : undefined },
	);
}

async function send(
	context: Context,
	authentication: Authentication,
	method: IHttpRequestMethods,
	path: string,
	parts: RequestParts,
): Promise<{ data?: IDataObject; status?: number; code?: string }> {
	const options: IHttpRequestOptions = {
		method,
		url: `${await baseUrlOf.call(context, authentication)}${path}`,
		json: true,
		arrayFormat: 'repeat',
	};
	if (parts.qs && Object.keys(parts.qs).length > 0) options.qs = parts.qs;
	if (parts.body) options.body = parts.body;
	if (parts.headers) options.headers = parts.headers;
	try {
		const data = (await context.helpers.httpRequestWithAuthentication.call(
			context,
			credentialTypeOf(authentication),
			options,
		)) as IDataObject | undefined;
		return { data: data ?? {} };
	} catch (error) {
		return { status: refusalStatus(error), code: refusalCode(error) };
	}
}

/** One request to the FotoConnect API with the credential the node uses. */
export async function apiRequest(
	this: Context,
	authentication: Authentication,
	method: IHttpRequestMethods,
	path: string,
	parts: RequestParts = {},
): Promise<IDataObject> {
	const answer = await send(this, authentication, method, path, parts);
	if (answer.data) return answer.data;
	throw refusalError(this, answer.status, answer.code, parts.hint?.(answer.code));
}

/** Like `apiRequest`, but a 404 answers null instead of an error. */
export async function apiRequestOrNull(
	this: Context,
	authentication: Authentication,
	method: IHttpRequestMethods,
	path: string,
	parts: RequestParts = {},
): Promise<IDataObject | null> {
	const answer = await send(this, authentication, method, path, parts);
	if (answer.data) return answer.data;
	if (answer.status === 404) return null;
	throw refusalError(this, answer.status, answer.code, parts.hint?.(answer.code));
}

/**
 * The Idempotency-Key of a create. The same execution, node and item give
 * the same key, so a retry of the node inside one execution creates one row,
 * while a new execution creates a new one.
 */
export function idempotencyKey(executionId: string, nodeId: string, itemIndex: number): string {
	const digest = createHash('sha256').update(`${executionId}:${nodeId}:${itemIndex}`).digest('hex');
	return `n8n-${digest}`;
}

/** Every page of a cursor-paginated list, up to `limit` items when given. */
export async function listAll(
	this: Context,
	authentication: Authentication,
	path: string,
	qs: IDataObject,
	limit?: number,
): Promise<IDataObject[]> {
	const items: IDataObject[] = [];
	let cursor: string | undefined;
	do {
		const remaining = limit === undefined ? MAX_PAGE_SIZE : limit - items.length;
		const page = await apiRequest.call(this, authentication, 'GET', path, {
			qs: { ...qs, limit: Math.min(remaining, MAX_PAGE_SIZE), ...(cursor ? { cursor } : {}) },
		});
		items.push(...((page.items as IDataObject[] | undefined) ?? []));
		cursor = typeof page.next_cursor === 'string' && page.next_cursor ? page.next_cursor : undefined;
	} while (cursor && (limit === undefined || items.length < limit));
	return limit === undefined ? items : items.slice(0, limit);
}

/** Events after a sequence number, following `has_more`. */
export async function listEvents(
	this: Context,
	authentication: Authentication,
	after: number,
	eventTypes: string[],
	limit?: number,
): Promise<IDataObject[]> {
	const items: IDataObject[] = [];
	let position = after;
	let more = true;
	while (more && (limit === undefined || items.length < limit)) {
		const remaining = limit === undefined ? MAX_EVENT_PAGE_SIZE : limit - items.length;
		const qs: IDataObject = { after: position, limit: Math.min(remaining, MAX_EVENT_PAGE_SIZE) };
		if (eventTypes.length > 0) qs.event_types = eventTypes;
		const page = await apiRequest.call(this, authentication, 'GET', '/api/v1/events', { qs });
		const pageItems = (page.items as IDataObject[] | undefined) ?? [];
		items.push(...pageItems);
		more = page.has_more === true && pageItems.length > 0;
		position = typeof page.last_sequence === 'number' ? page.last_sequence : position;
	}
	return limit === undefined ? items : items.slice(0, limit);
}
