import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class FotoConnectApi implements ICredentialType {
	name = 'fotoConnectApi';

	displayName = 'FotoConnect API';

	icon: Icon = { light: 'file:../icons/fotoconnect.svg', dark: 'file:../icons/fotoconnect.dark.svg' };

	documentationUrl = 'https://api.foto-connect.com/api/v1/openapi.json';

	properties: INodeProperties[] = [
		{
			displayName: 'Personal Access Token',
			name: 'accessToken',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description:
				'A token that starts with fc_pat_, created in FotoConnect under Integrations, API access. Give it the scopes the workflow needs; the trigger also needs webhooks:manage.',
		},
		{
			displayName: 'API Base URL',
			name: 'baseUrl',
			type: 'string',
			default: 'https://api.foto-connect.com',
			description: 'Change only to reach a staging system of FotoConnect',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.accessToken}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl.replace(/\\/+$/, "")}}',
			url: '/api/v1/me',
			method: 'GET',
		},
	};
}
