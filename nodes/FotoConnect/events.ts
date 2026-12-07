import type { INodePropertyOptions } from 'n8n-workflow';

// The event types of the API (WebhookIn.events in the contract) and the
// scope a token needs to subscribe to each.
export const EVENTS: Array<INodePropertyOptions & { value: string; scope: string }> = [
	{ name: 'Booking Cancelled', value: 'booking.cancelled', scope: 'bookings:read', description: 'Either side cancelled a booking' },
	{ name: 'Booking Confirmed', value: 'booking.confirmed', scope: 'bookings:read', description: 'A booking was confirmed or an instant booking paid' },
	{ name: 'Booking Requested', value: 'booking.requested', scope: 'bookings:read', description: 'A request or instant booking reached the provider' },
	{ name: 'Client Created', value: 'client.created', scope: 'clients:read', description: 'A new client relation exists' },
	{ name: 'Gallery Delivered', value: 'gallery.delivered', scope: 'galleries:read', description: 'A gallery was sent to the client' },
	{ name: 'Invoice Issued', value: 'invoice.issued', scope: 'invoices:read', description: 'An invoice became final' },
	{ name: 'Invoice Paid', value: 'invoice.paid', scope: 'invoices:read', description: 'A payment was recorded for an invoice' },
	{ name: 'Message Received', value: 'message.received', scope: 'messages:read', description: 'A new chat message reached the provider (without its text)' },
	{ name: 'Quote Accepted', value: 'quote.accepted', scope: 'quotes:read', description: 'The client accepted a quote' },
	{ name: 'Quote Declined', value: 'quote.declined', scope: 'quotes:read', description: 'The client declined a quote' },
	{ name: 'Quote Sent', value: 'quote.sent', scope: 'quotes:read', description: 'A quote was sent to the client' },
	{ name: 'Review Received', value: 'review.received', scope: 'reviews:read', description: 'A review was published' },
];

export const EVENT_OPTIONS: INodePropertyOptions[] = EVENTS.map(({ name, value, description }) => ({
	name,
	value,
	description,
}));
