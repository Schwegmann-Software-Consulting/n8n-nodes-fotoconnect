import type { Icon, ICredentialType, INodeProperties } from 'n8n-workflow';

// Every scope an operation of the two nodes needs. The OAuth client must be
// registered with at least these scopes, or the authorization request is
// refused with invalid_scope.
const scopes = [
	'bookings:read',
	'bookings:write',
	'clients:read',
	'quotes:read',
	'quotes:write',
	'invoices:read',
	'payments:read',
	'galleries:read',
	'reviews:read',
	'messages:read',
	'calendar:read',
	'calendar:write',
	'webhooks:manage',
];

export class FotoConnectOAuth2Api implements ICredentialType {
	name = 'fotoConnectOAuth2Api';

	extends = ['oAuth2Api'];

	displayName = 'FotoConnect OAuth2 API';

	icon: Icon = { light: 'file:../icons/fotoconnect.svg', dark: 'file:../icons/fotoconnect.dark.svg' };

	documentationUrl = 'https://api.foto-connect.com/api/v1/openapi.json';

	properties: INodeProperties[] = [
		{
			displayName: 'Grant Type',
			name: 'grantType',
			type: 'hidden',
			default: 'pkce',
		},
		{
			displayName: 'Authorization URL',
			name: 'authUrl',
			type: 'hidden',
			default: 'https://auth.foto-connect.com/oauth/authorize',
		},
		{
			displayName: 'Access Token URL',
			name: 'accessTokenUrl',
			type: 'hidden',
			default: 'https://api.foto-connect.com/api/oauth/token',
		},
		{
			displayName: 'Scope',
			name: 'scope',
			type: 'hidden',
			default: scopes.join(' '),
		},
		{
			displayName: 'Auth URI Query Parameters',
			name: 'authQueryParameters',
			type: 'hidden',
			default: '',
		},
		{
			displayName: 'Authentication',
			name: 'authentication',
			type: 'hidden',
			default: 'header',
		},
	];
}
