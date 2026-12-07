// The resources of the API v1 the action node offers, with their paths and
// the list filters the contract declares for each (docs:
// contract/public-api-v1.json). The busy-block replacement is left out on
// purpose: only a calendar connection of FotoConnect itself may call it.

export type ListFilter = 'updatedSince' | 'bookedDate' | 'email' | 'number';

export interface ResourceSpec {
	value: string;
	name: string;
	path: string;
	singular: string;
	plural: string;
	get: boolean;
	getAll: boolean;
	filters: ListFilter[];
}

export const RESOURCES: ResourceSpec[] = [
	{ value: 'account', name: 'Account', path: '/api/v1/me', singular: 'account', plural: 'accounts', get: true, getAll: false, filters: [] },
	{ value: 'booking', name: 'Booking', path: '/api/v1/bookings', singular: 'booking', plural: 'bookings', get: true, getAll: true, filters: ['updatedSince', 'bookedDate'] },
	{ value: 'calendarBlock', name: 'Calendar Block', path: '/api/v1/calendar-blocks', singular: 'calendar block', plural: 'calendar blocks', get: true, getAll: true, filters: [] },
	{ value: 'client', name: 'Client', path: '/api/v1/clients', singular: 'client', plural: 'clients', get: true, getAll: true, filters: ['email'] },
	{ value: 'event', name: 'Event', path: '/api/v1/events', singular: 'event', plural: 'events', get: false, getAll: true, filters: [] },
	{ value: 'gallery', name: 'Gallery', path: '/api/v1/galleries', singular: 'gallery', plural: 'galleries', get: true, getAll: true, filters: ['updatedSince'] },
	{ value: 'invoice', name: 'Invoice', path: '/api/v1/invoices', singular: 'invoice', plural: 'invoices', get: true, getAll: true, filters: ['updatedSince', 'number'] },
	{ value: 'message', name: 'Message', path: '/api/v1/messages', singular: 'message', plural: 'messages', get: true, getAll: true, filters: ['updatedSince'] },
	{ value: 'payment', name: 'Payment', path: '/api/v1/payments', singular: 'payment', plural: 'payments', get: true, getAll: true, filters: ['updatedSince'] },
	{ value: 'project', name: 'Project', path: '/api/v1/projects', singular: 'project', plural: 'projects', get: true, getAll: true, filters: ['updatedSince'] },
	{ value: 'quote', name: 'Quote', path: '/api/v1/quotes', singular: 'quote', plural: 'quotes', get: true, getAll: true, filters: ['updatedSince'] },
	{ value: 'review', name: 'Review', path: '/api/v1/reviews', singular: 'review', plural: 'reviews', get: true, getAll: true, filters: ['updatedSince'] },
	{ value: 'webhook', name: 'Webhook', path: '/api/v1/webhooks', singular: 'webhook subscription', plural: 'webhook subscriptions', get: true, getAll: true, filters: [] },
];

export function resourceSpec(value: string): ResourceSpec | undefined {
	return RESOURCES.find((resource) => resource.value === value);
}
