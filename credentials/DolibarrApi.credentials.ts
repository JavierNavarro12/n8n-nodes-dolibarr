import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class DolibarrApi implements ICredentialType {
	name = 'dolibarrApi';

	displayName = 'Dolibarr API';

	documentationUrl = 'https://wiki.dolibarr.org/index.php/Module_Web_Services_API_REST_(developer)';

	properties: INodeProperties[] = [
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			default: '',
			placeholder: 'https://erp.example.com',
			description: 'URL of the Dolibarr instance, without /api/index.php',
			required: true,
		},
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			description: 'API key of the Dolibarr user (user card, "API key" field). The node acts with that user\'s permissions.',
			required: true,
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: { DOLAPIKEY: '={{$credentials.apiKey}}' },
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl.replace(/\\/+$/, "")}}/api/index.php',
			url: '/users/info',
		},
	};
}
