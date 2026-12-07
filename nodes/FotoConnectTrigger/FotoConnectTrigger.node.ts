import type {
	IDataObject,
	IHookFunctions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';

import { authenticationProperty } from '../FotoConnect/description';
import { EVENTS, EVENT_OPTIONS } from '../FotoConnect/events';
import { apiRequest, apiRequestOrNull, type Authentication } from '../FotoConnect/transport';
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verifySignature } from './signature';

const WEBHOOKS_PATH = '/api/v1/webhooks';

interface SubscriptionData {
	webhookId?: string;
	secret?: string;
}

function sameEvents(a: unknown, b: string[]): boolean {
	if (!Array.isArray(a) || a.length !== b.length) return false;
	const wanted = new Set(b);
	return a.every((event) => typeof event === 'string' && wanted.has(event));
}

function selectedEvents(context: IHookFunctions | IWebhookFunctions): string[] {
	return context.getNodeParameter('events') as string[];
}

/** The scopes a credential needs to subscribe to `events`. */
export function neededScopes(events: string[]): string[] {
	const needed = new Set(['webhooks:manage']);
	for (const event of EVENTS) if (events.includes(event.value)) needed.add(event.scope);
	return [...needed];
}

/** The JSON object in the signed bytes, or null. */
export function parseDelivery(raw: Buffer): IDataObject | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw.toString('utf8'));
	} catch {
		return null;
	}
	return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as IDataObject) : null;
}

function forget(data: SubscriptionData): void {
	delete data.webhookId;
	delete data.secret;
}

export class FotoConnectTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'FotoConnect Trigger',
		name: 'fotoConnectTrigger',
		icon: { light: 'file:../../icons/fotoconnect.svg', dark: 'file:../../icons/fotoconnect.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["events"].join(", ")}}',
		description: 'Starts the workflow when something happens in a FotoConnect account',
		defaults: { name: 'FotoConnect Trigger' },
		inputs: [],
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
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
			},
		],
		properties: [
			authenticationProperty,
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				options: EVENT_OPTIONS,
				required: true,
				default: [],
				description:
					'The events that start the workflow. The credential needs webhooks:manage and the read scope of each event.',
			},
			{
				displayName:
					'FotoConnect delivers only to https URLs on port 443 of a public host. Set WEBHOOK_URL of this n8n instance accordingly.',
				name: 'notice',
				type: 'notice',
				default: '',
			},
		],
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node') as SubscriptionData;
				if (!data.webhookId || !data.secret) return false;
				const authentication = this.getNodeParameter('authentication') as Authentication;
				const subscription = await apiRequestOrNull.call(
					this,
					authentication,
					'GET',
					`${WEBHOOKS_PATH}/${encodeURIComponent(data.webhookId)}`,
				);
				if (subscription === null) {
					forget(data);
					return false;
				}
				const matches =
					subscription.status === 'active' &&
					subscription.target_url === this.getNodeWebhookUrl('default') &&
					sameEvents(subscription.events, selectedEvents(this));
				if (matches) return true;
				// A subscription that was switched off by the sender or no longer
				// fits the node is replaced, never kept next to a new one.
				await deleteSubscription.call(this, authentication, data);
				return false;
			},

			async create(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node') as SubscriptionData;
				const authentication = this.getNodeParameter('authentication') as Authentication;
				const events = selectedEvents(this);
				const created = await apiRequest.call(this, authentication, 'POST', WEBHOOKS_PATH, {
					body: { target_url: this.getNodeWebhookUrl('default'), events },
					hint: (code) => (code === 'insufficient_scope' ? `the credential needs ${neededScopes(events).join(', ')}` : undefined),
				});
				if (typeof created.id !== 'string' || typeof created.secret !== 'string') return false;
				data.webhookId = created.id;
				data.secret = created.secret;
				return true;
			},

			async delete(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node') as SubscriptionData;
				const authentication = this.getNodeParameter('authentication') as Authentication;
				return await deleteSubscription.call(this, authentication, data);
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const data = this.getWorkflowStaticData('node') as SubscriptionData;
		const request = this.getRequestObject();
		const headers = this.getHeaderData() as IDataObject;
		const rawBody = (request as unknown as { rawBody?: Buffer }).rawBody;
		const check = data.secret
			? verifySignature(
					data.secret,
					headers[TIMESTAMP_HEADER] as string | undefined,
					headers[SIGNATURE_HEADER] as string | undefined,
					rawBody,
					Math.floor(Date.now() / 1000),
				)
			: 'missing';
		if (check !== 'valid') {
			this.getResponseObject().status(401).json({ error: `signature_${check}` });
			return { noWebhookResponse: true };
		}
		// The delivery is parsed from exactly the bytes the signature covers;
		// n8n's own parse of the request (getBodyData) is never used.
		const delivery = parseDelivery(rawBody as Buffer);
		if (delivery === null) {
			this.getResponseObject().status(400).json({ error: 'delivery_not_json' });
			return { noWebhookResponse: true };
		}
		if (typeof delivery.event !== 'string' || !selectedEvents(this).includes(delivery.event)) {
			return {};
		}
		return { workflowData: [this.helpers.returnJsonArray(delivery)] };
	}
}

async function deleteSubscription(
	this: IHookFunctions,
	authentication: Authentication,
	data: SubscriptionData,
): Promise<boolean> {
	if (data.webhookId) {
		// A 404 means the subscription is gone already, which is the goal.
		await apiRequestOrNull.call(
			this,
			authentication,
			'DELETE',
			`${WEBHOOKS_PATH}/${encodeURIComponent(data.webhookId)}`,
		);
	}
	forget(data);
	return true;
}
