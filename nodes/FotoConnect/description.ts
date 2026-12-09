import type { INodeProperties, INodePropertyOptions } from 'n8n-workflow';

import { EVENT_OPTIONS } from './events';
import { RESOURCES, type ListFilter, type ResourceSpec } from './resources';

export const authenticationProperty: INodeProperties = {
	displayName: 'Authentication',
	name: 'authentication',
	type: 'options',
	options: [
		{ name: 'Personal Access Token', value: 'accessToken' },
		{ name: 'OAuth2', value: 'oAuth2' },
	],
	default: 'accessToken',
};

// The writes the contract has, per resource.
const WRITES: Record<string, INodePropertyOptions[]> = {
	calendarBlock: [
		{ name: 'Create', value: 'create', description: 'Block whole days in the calendar', action: 'Block days in the calendar' },
	],
	message: [
		{ name: 'Send', value: 'send', description: 'Send a chat message to a client', action: 'Send a message to a client' },
	],
	quote: [
		{ name: 'Create Draft', value: 'create', description: 'Write a quote draft for a client; it is sent in FotoConnect', action: 'Create a quote draft' },
	],
	webhook: [
		{ name: 'Create', value: 'create', description: 'Subscribe a URL to events', action: 'Create a webhook subscription' },
		{ name: 'Delete', value: 'delete', description: 'Delete a webhook subscription', action: 'Delete a webhook subscription' },
	],
};

function operationOptions(resource: ResourceSpec): INodePropertyOptions[] {
	const options: INodePropertyOptions[] = [...(WRITES[resource.value] ?? [])];
	if (resource.get) {
		options.push({
			name: 'Get',
			value: 'get',
			description: resource.value === 'account' ? 'Get the account the credential acts for and its scopes' : `Get a ${resource.singular}`,
			action: resource.value === 'account' ? 'Get the connected account' : `Get a ${resource.singular}`,
		});
	}
	if (resource.getAll) {
		options.push({
			name: 'Get Many',
			value: 'getAll',
			description: `Get many ${resource.plural}`,
			action: `Get many ${resource.plural}`,
		});
	}
	return options.sort((a, b) => a.name.localeCompare(b.name));
}

const resourceProperty: INodeProperties = {
	displayName: 'Resource',
	name: 'resource',
	type: 'options',
	noDataExpression: true,
	options: RESOURCES.map(({ name, value }) => ({ name, value })),
	default: 'booking',
};

const operationProperties: INodeProperties[] = RESOURCES.map((resource) => {
	const options = operationOptions(resource);
	const defaultOperation = options.some((option) => option.value === 'getAll') ? 'getAll' : options[0].value;
	return {
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: [resource.value] } },
		options,
		default: defaultOperation,
	};
});

const idProperties: INodeProperties[] = RESOURCES.filter((resource) => resource.get && resource.value !== 'account').map(
	(resource) => ({
		displayName: `${resource.name} ID`,
		name: 'id',
		type: 'string',
		required: true,
		default: '',
		description: `The ID of the ${resource.singular} (a UUID)`,
		displayOptions: {
			show: {
				resource: [resource.value],
				operation: resource.value === 'webhook' ? ['get', 'delete'] : ['get'],
			},
		},
	}),
);

const listResources = RESOURCES.filter((resource) => resource.getAll && resource.value !== 'webhook').map(
	(resource) => resource.value,
);

const paginationProperties: INodeProperties[] = [
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		description: 'Whether to return all results or only up to a given limit',
		displayOptions: { show: { resource: listResources, operation: ['getAll'] } },
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		typeOptions: { minValue: 1 },
		default: 50,
		description: 'Max number of results to return',
		displayOptions: { show: { resource: listResources, operation: ['getAll'], returnAll: [false] } },
	},
];

const FILTER_FIELDS: Record<ListFilter, INodeProperties> = {
	updatedSince: {
		displayName: 'Updated Since',
		name: 'updatedSince',
		type: 'dateTime',
		default: '',
		description: 'Only items changed at or after this time',
	},
	bookedDate: {
		displayName: 'Booked Date',
		name: 'bookedDate',
		type: 'dateTime',
		default: '',
		description: 'Only bookings with a calendar entry on this day',
	},
	email: {
		displayName: 'Email',
		name: 'email',
		type: 'string',
		placeholder: 'name@email.com',
		default: '',
		description: 'The client with exactly this email address',
	},
	number: {
		displayName: 'Invoice Number',
		name: 'number',
		type: 'string',
		default: '',
		description: 'The invoice with this number',
	},
};

const filterProperties: INodeProperties[] = RESOURCES.filter((resource) => resource.filters.length > 0).map(
	(resource) => ({
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: { resource: [resource.value], operation: ['getAll'] } },
		options: resource.filters.map((filter) => FILTER_FIELDS[filter]),
	}),
);

const eventProperties: INodeProperties[] = [
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: { show: { resource: ['event'], operation: ['getAll'] } },
		options: [
			{
				displayName: 'After Sequence',
				name: 'after',
				type: 'number',
				typeOptions: { minValue: 0 },
				default: 0,
				description: 'Only events with a sequence number above this one; pass the last sequence seen to continue',
			},
			{
				displayName: 'Event Types',
				name: 'eventTypes',
				type: 'multiOptions',
				options: EVENT_OPTIONS,
				default: [],
				description: 'Only events of these types; none selected returns every type the credential can read',
			},
		],
	},
];

const idempotencyOption: INodeProperties = {
	displayName: 'Idempotency Key',
	name: 'idempotencyKey',
	type: 'string',
	default: '',
	description:
		'Sent as Idempotency-Key. Left empty, one key per execution and item is used, so a retry creates nothing twice.',
};

const calendarBlockProperties: INodeProperties[] = [
	{
		displayName: 'From Date',
		name: 'dateFrom',
		type: 'dateTime',
		required: true,
		default: '',
		description: 'First blocked day',
		displayOptions: { show: { resource: ['calendarBlock'], operation: ['create'] } },
	},
	{
		displayName: 'To Date',
		name: 'dateTo',
		type: 'dateTime',
		required: true,
		default: '',
		description: 'Last blocked day, included',
		displayOptions: { show: { resource: ['calendarBlock'], operation: ['create'] } },
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: { resource: ['calendarBlock'], operation: ['create'] } },
		options: [
			{ displayName: 'Reason', name: 'reason', type: 'string', default: '', description: 'Shown in the calendar' },
			idempotencyOption,
		],
	},
];

const clientIdField = (resource: string, operation: string): INodeProperties => ({
	displayName: 'Client ID',
	name: 'clientId',
	type: 'string',
	required: true,
	default: '',
	description: "The ID of one of the account's clients (a UUID)",
	displayOptions: { show: { resource: [resource], operation: [operation] } },
});

const projectIdOption: INodeProperties = {
	displayName: 'Project ID',
	name: 'projectId',
	type: 'string',
	default: '',
	description: 'The ID of a project of the client (a UUID)',
};

const messageProperties: INodeProperties[] = [
	clientIdField('message', 'send'),
	{
		displayName: 'Text',
		name: 'text',
		type: 'string',
		typeOptions: { rows: 4 },
		required: true,
		default: '',
		displayOptions: { show: { resource: ['message'], operation: ['send'] } },
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: { resource: ['message'], operation: ['send'] } },
		options: [
			{
				...projectIdOption,
				description:
					'Post into the chat of this project. Without it the message goes into the conversation with the client that was opened last.',
			},
			idempotencyOption,
		],
	},
];

const quoteProperties: INodeProperties[] = [
	clientIdField('quote', 'create'),
	{
		displayName: 'Lines',
		name: 'lines',
		type: 'fixedCollection',
		typeOptions: { multipleValues: true },
		required: true,
		placeholder: 'Add Line',
		default: {},
		displayOptions: { show: { resource: ['quote'], operation: ['create'] } },
		options: [
			{
				displayName: 'Line',
				name: 'line',
				values: [
					{ displayName: 'Description', name: 'description', type: 'string', default: '' },
					{ displayName: 'Quantity', name: 'quantity', type: 'number', typeOptions: { minValue: 0 }, default: 1 },
					{
						displayName: 'Unit Price',
						name: 'unitPrice',
						type: 'number',
						typeOptions: { numberPrecision: 2 },
						default: 0,
						description: 'Net price of one unit',
					},
				],
			},
		],
	},
	{
		displayName: 'Additional Fields',
		name: 'additionalFields',
		type: 'collection',
		placeholder: 'Add Field',
		default: {},
		displayOptions: { show: { resource: ['quote'], operation: ['create'] } },
		options: [
			{ displayName: 'Currency', name: 'currency', type: 'string', default: 'EUR' },
			projectIdOption,
			{
				displayName: 'Tax Rate',
				name: 'taxRate',
				type: 'number',
				default: 19,
				description:
					'In percent. Left out, the rate of the business settings applies; a small business always quotes 0.',
			},
			{ displayName: 'Valid Until', name: 'validUntil', type: 'dateTime', default: '' },
			idempotencyOption,
		],
	},
];

const webhookProperties: INodeProperties[] = [
	{
		displayName: 'Target URL',
		name: 'targetUrl',
		type: 'string',
		required: true,
		default: '',
		placeholder: 'https://example.com/hooks/fotoconnect',
		description: 'An https URL on port 443 of a public host',
		displayOptions: { show: { resource: ['webhook'], operation: ['create'] } },
	},
	{
		displayName: 'Events',
		name: 'events',
		type: 'multiOptions',
		options: EVENT_OPTIONS,
		required: true,
		default: [],
		displayOptions: { show: { resource: ['webhook'], operation: ['create'] } },
	},
];

export const actionProperties: INodeProperties[] = [
	authenticationProperty,
	resourceProperty,
	...operationProperties,
	...idProperties,
	...paginationProperties,
	...filterProperties,
	...eventProperties,
	...calendarBlockProperties,
	...messageProperties,
	...quoteProperties,
	...webhookProperties,
];
