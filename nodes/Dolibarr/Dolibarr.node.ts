import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeProperties,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import {
	collectPages,
	dolibarrRequest,
	isNotFound,
	type LineInput,
	toDolibarrLine,
	toId,
	toUnix,
} from './GenericFunctions';

const show = (resource: string, operation: string[]) => ({
	show: { resource: [resource], operation },
});

const getManyFields = (resource: string): INodeProperties[] => [
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		description: 'Whether to return all results or only up to a given limit',
		displayOptions: show(resource, ['getMany']),
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		typeOptions: { minValue: 1 },
		default: 50,
		description: 'Max number of results to return',
		displayOptions: { show: { resource: [resource], operation: ['getMany'], returnAll: [false] } },
	},
];

const sqlFilterOption: INodeProperties = {
	displayName: 'SQL Filter',
	name: 'sqlfilters',
	type: 'string',
	default: '',
	placeholder: "(t.town:=:'Granada')",
	description: 'Dolibarr "sqlfilters" syntax, e.g. (t.ref:like:\'FA%\') and (t.total_ttc:>:100)',
};

const idField = (resource: string, operations: string[], label: string): INodeProperties => ({
	displayName: `${label} ID`,
	name: 'id',
	type: 'number',
	default: 0,
	required: true,
	displayOptions: show(resource, operations),
});

const thirdPartyFields: INodeProperties[] = [
	{ displayName: 'Email', name: 'email', type: 'string', placeholder: 'name@email.com', default: '' },
	{ displayName: 'Phone', name: 'phone', type: 'string', default: '' },
	{ displayName: 'Address', name: 'address', type: 'string', default: '' },
	{ displayName: 'Zip', name: 'zip', type: 'string', default: '' },
	{ displayName: 'Town', name: 'town', type: 'string', default: '' },
	{ displayName: 'Alias', name: 'name_alias', type: 'string', default: '' },
	{ displayName: 'Professional ID 1 (e.g. Tax ID)', name: 'idprof1', type: 'string', default: '' },
	{ displayName: 'VAT Number', name: 'tva_intra', type: 'string', default: '' },
	{ displayName: 'Public Note', name: 'note_public', type: 'string', typeOptions: { rows: 3 }, default: '' },
];

export class Dolibarr implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Dolibarr',
		name: 'dolibarr',
		icon: 'file:dolibarr.svg',
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Work with third parties, invoices, products and tickets in Dolibarr ERP/CRM',
		defaults: { name: 'Dolibarr' },
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		usableAsTool: true,
		credentials: [{ name: 'dolibarrApi', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Invoice', value: 'invoice' },
					{ name: 'Product', value: 'product' },
					{ name: 'Third Party', value: 'thirdParty' },
					{ name: 'Ticket', value: 'ticket' },
				],
				default: 'thirdParty',
			},

			// ---------------- Third party ----------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['thirdParty'] } },
				options: [
					{ name: 'Create', value: 'create', action: 'Create a third party' },
					{ name: 'Get', value: 'get', action: 'Get a third party' },
					{ name: 'Get Many', value: 'getMany', action: 'Get many third parties' },
					{ name: 'Update', value: 'update', action: 'Update a third party' },
				],
				default: 'getMany',
			},
			{
				displayName: 'Name',
				name: 'name',
				type: 'string',
				default: '',
				required: true,
				displayOptions: show('thirdParty', ['create']),
			},
			{
				displayName: 'Type',
				name: 'thirdPartyType',
				type: 'options',
				options: [
					{ name: 'Customer', value: 'customer' },
					{ name: 'Prospect', value: 'prospect' },
					{ name: 'Supplier', value: 'supplier' },
				],
				default: 'customer',
				displayOptions: show('thirdParty', ['create']),
			},
			{
				displayName: 'Additional Fields',
				name: 'additionalFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: show('thirdParty', ['create']),
				options: thirdPartyFields,
			},
			idField('thirdParty', ['get', 'update'], 'Third Party'),
			{
				displayName: 'Update Fields',
				name: 'updateFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: show('thirdParty', ['update']),
				options: [{ displayName: 'Name', name: 'name', type: 'string', default: '' }, ...thirdPartyFields],
			},
			...getManyFields('thirdParty'),
			{
				displayName: 'Filters',
				name: 'filters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: show('thirdParty', ['getMany']),
				options: [
					{
						displayName: 'Type',
						name: 'mode',
						type: 'options',
						options: [
							{ name: 'Customers', value: 1 },
							{ name: 'Prospects', value: 2 },
							{ name: 'Neither Customer nor Supplier', value: 3 },
							{ name: 'Suppliers', value: 4 },
						],
						default: 1,
					},
					sqlFilterOption,
				],
			},

			// ---------------- Invoice ----------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['invoice'] } },
				options: [
					{ name: 'Create', value: 'create', action: 'Create a draft invoice' },
					{ name: 'Download PDF', value: 'getPdf', action: 'Download the PDF of an invoice' },
					{ name: 'Get', value: 'get', action: 'Get an invoice' },
					{ name: 'Get Many', value: 'getMany', action: 'Get many invoices' },
					{ name: 'Validate', value: 'validate', action: 'Validate a draft invoice' },
				],
				default: 'getMany',
			},
			{
				displayName: 'Customer ID',
				name: 'customerId',
				type: 'number',
				default: 0,
				required: true,
				description: 'ID of the third party to invoice',
				displayOptions: show('invoice', ['create']),
			},
			{
				displayName: 'Lines',
				name: 'lines',
				type: 'fixedCollection',
				typeOptions: { multipleValues: true },
				placeholder: 'Add Line',
				default: {},
				displayOptions: show('invoice', ['create']),
				options: [
					{
						displayName: 'Line',
						name: 'line',
						values: [
							{ displayName: 'Description', name: 'description', type: 'string', default: '' },
							{
								displayName: 'Product ID',
								name: 'productId',
								type: 'number',
								default: 0,
								description: 'Optional. Leave 0 for a free-text line.',
							},
							{ displayName: 'Quantity', name: 'quantity', type: 'number', default: 1 },
							{
								displayName: 'Unit Price (Excl. Tax)',
								name: 'unitPrice',
								type: 'number',
								typeOptions: { numberPrecision: 2 },
								default: 0,
							},
							{ displayName: 'VAT Rate (%)', name: 'vatRate', type: 'number', default: 21 },
							{ displayName: 'Discount (%)', name: 'discountPercent', type: 'number', default: 0 },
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
				displayOptions: show('invoice', ['create']),
				options: [
					{ displayName: 'Date', name: 'date', type: 'dateTime', default: '' },
					{ displayName: 'Customer Reference', name: 'ref_client', type: 'string', default: '' },
					{ displayName: 'Public Note', name: 'note_public', type: 'string', typeOptions: { rows: 3 }, default: '' },
					{
						displayName: 'Validate After Creating',
						name: 'validate',
						type: 'boolean',
						default: false,
						description: 'Whether to validate the invoice right away, which assigns its final number',
					},
				],
			},
			idField('invoice', ['get', 'validate', 'getPdf'], 'Invoice'),
			{
				displayName: 'Generate PDF',
				name: 'generate',
				type: 'boolean',
				default: false,
				description: 'Whether to build the PDF before downloading it. Enable it if the invoice has no PDF yet.',
				displayOptions: show('invoice', ['getPdf']),
			},
			{
				displayName: 'Put Output File in Field',
				name: 'binaryPropertyName',
				type: 'string',
				default: 'data',
				displayOptions: show('invoice', ['getPdf']),
			},
			...getManyFields('invoice'),
			{
				displayName: 'Filters',
				name: 'filters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: show('invoice', ['getMany']),
				options: [
					{
						displayName: 'Status',
						name: 'status',
						type: 'options',
						options: [
							{ name: 'Cancelled', value: 'cancelled' },
							{ name: 'Draft', value: 'draft' },
							{ name: 'Paid', value: 'paid' },
							{ name: 'Unpaid', value: 'unpaid' },
						],
						default: 'unpaid',
					},
					{ displayName: 'Customer ID', name: 'thirdparty_ids', type: 'number', default: 0 },
					sqlFilterOption,
				],
			},

			// ---------------- Product ----------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['product'] } },
				options: [
					{ name: 'Get', value: 'get', action: 'Get a product' },
					{ name: 'Get Many', value: 'getMany', action: 'Get many products' },
				],
				default: 'getMany',
			},
			idField('product', ['get'], 'Product'),
			...getManyFields('product'),
			{
				displayName: 'Filters',
				name: 'filters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: show('product', ['getMany']),
				options: [sqlFilterOption],
			},

			// ---------------- Ticket ----------------
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['ticket'] } },
				options: [
					{ name: 'Create', value: 'create', action: 'Create a ticket' },
					{ name: 'Get', value: 'get', action: 'Get a ticket' },
					{ name: 'Get Many', value: 'getMany', action: 'Get many tickets' },
				],
				default: 'getMany',
			},
			{
				displayName: 'Subject',
				name: 'subject',
				type: 'string',
				default: '',
				required: true,
				displayOptions: show('ticket', ['create']),
			},
			{
				displayName: 'Message',
				name: 'message',
				type: 'string',
				typeOptions: { rows: 4 },
				default: '',
				required: true,
				displayOptions: show('ticket', ['create']),
			},
			{
				displayName: 'Additional Fields',
				name: 'additionalFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: show('ticket', ['create']),
				options: [
					{ displayName: 'Third Party ID', name: 'fk_soc', type: 'number', default: 0 },
					{ displayName: 'Type Code', name: 'type_code', type: 'string', default: '', placeholder: 'ISSUE' },
					{ displayName: 'Severity Code', name: 'severity_code', type: 'string', default: '', placeholder: 'NORMAL' },
					{ displayName: 'Category Code', name: 'category_code', type: 'string', default: '' },
					{
						displayName: 'Notify Third Party',
						name: 'notify',
						type: 'boolean',
						default: false,
						description:
							'Whether Dolibarr should email the third party when the ticket is created. Off by default: the Dolibarr API sends that email unless told otherwise.',
					},
				],
			},
			idField('ticket', ['get'], 'Ticket'),
			...getManyFields('ticket'),
			{
				displayName: 'Filters',
				name: 'filters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: show('ticket', ['getMany']),
				options: [{ displayName: 'Third Party ID', name: 'socid', type: 'number', default: 0 }, sqlFilterOption],
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const out: INodeExecutionData[] = [];
		const resource = this.getNodeParameter('resource', 0) as string;
		const operation = this.getNodeParameter('operation', 0) as string;
		const endpoints: Record<string, string> = {
			thirdParty: '/thirdparties',
			invoice: '/invoices',
			product: '/products',
			ticket: '/tickets',
		};
		const base = endpoints[resource];

		for (let i = 0; i < items.length; i++) {
			try {
				let result: IDataObject | IDataObject[];

				if (operation === 'get') {
					const id = toId(this.getNodeParameter('id', i));
					result = await dolibarrRequest.call(this, 'GET', `${base}/${id}`);
				} else if (operation === 'getMany') {
					const returnAll = this.getNodeParameter('returnAll', i) as boolean;
					const max = returnAll ? Infinity : (this.getNodeParameter('limit', i) as number);
					const filters = this.getNodeParameter('filters', i, {}) as IDataObject;
					const qs: IDataObject = { sortfield: 't.rowid', sortorder: 'DESC' };
					for (const [key, value] of Object.entries(filters)) {
						if (value !== '' && value !== 0) qs[key] = value;
					}
					result = await collectPages(
						(page, size) => dolibarrRequest.call(this, 'GET', base, undefined, { ...qs, page, limit: size }),
						max,
					);
				} else if (resource === 'thirdParty' && operation === 'create') {
					const type = this.getNodeParameter('thirdPartyType', i) as string;
					const body: IDataObject = {
						name: this.getNodeParameter('name', i),
						...(this.getNodeParameter('additionalFields', i, {}) as IDataObject),
					};
					// Instances with a numbering module reject empty codes; "auto" asks for the next one.
					if (type === 'supplier') Object.assign(body, { fournisseur: 1, code_fournisseur: 'auto' });
					else Object.assign(body, { client: type === 'prospect' ? 2 : 1, code_client: 'auto' });
					const id = toId(await dolibarrRequest.call(this, 'POST', base, body));
					result = await dolibarrRequest.call(this, 'GET', `${base}/${id}`);
				} else if (resource === 'thirdParty' && operation === 'update') {
					const id = toId(this.getNodeParameter('id', i));
					const body = this.getNodeParameter('updateFields', i, {}) as IDataObject;
					result = await dolibarrRequest.call(this, 'PUT', `${base}/${id}`, body);
				} else if (resource === 'invoice' && operation === 'create') {
					const lines = (this.getNodeParameter('lines.line', i, []) as LineInput[]).map(toDolibarrLine);
					if (lines.length === 0) throw new NodeOperationError(this.getNode(), 'Add at least one line', { itemIndex: i });
					const { validate, date, ...extra } = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
					const body: IDataObject = {
						socid: this.getNodeParameter('customerId', i),
						type: 0,
						date: toUnix((date as string) || new Date().toISOString()),
						lines,
						...extra,
					};
					const id = toId(await dolibarrRequest.call(this, 'POST', base, body));
					if (validate) await dolibarrRequest.call(this, 'POST', `${base}/${id}/validate`, { notrigger: 0 });
					result = await dolibarrRequest.call(this, 'GET', `${base}/${id}`);
				} else if (resource === 'invoice' && operation === 'validate') {
					const id = toId(this.getNodeParameter('id', i));
					await dolibarrRequest.call(this, 'POST', `${base}/${id}/validate`, { notrigger: 0 });
					result = await dolibarrRequest.call(this, 'GET', `${base}/${id}`);
				} else if (resource === 'invoice' && operation === 'getPdf') {
					const id = toId(this.getNodeParameter('id', i));
					const invoice = await dolibarrRequest.call(this, 'GET', `${base}/${id}`);
					const file = `${invoice.ref}/${invoice.ref}.pdf`;
					let doc: IDataObject;
					if (this.getNodeParameter('generate', i) as boolean) {
						doc = await dolibarrRequest.call(this, 'PUT', '/documents/builddoc', {
							modulepart: 'invoice',
							original_file: file,
							doctemplate: invoice.model_pdf || 'crabe',
						});
					} else {
						try {
							doc = await dolibarrRequest.call(this, 'GET', '/documents/download', undefined, {
								modulepart: 'facture',
								original_file: file,
							});
						} catch (error) {
							if (!isNotFound(error)) throw error;
							throw new NodeOperationError(
								this.getNode(),
								`Invoice ${invoice.ref} has no PDF yet. Enable "Generate PDF".`,
								{ itemIndex: i },
							);
						}
					}
					const property = this.getNodeParameter('binaryPropertyName', i) as string;
					const binary = await this.helpers.prepareBinaryData(
						Buffer.from(doc.content as string, 'base64'),
						doc.filename as string,
						'application/pdf',
					);
					out.push({ json: { id, ref: invoice.ref, filename: doc.filename }, binary: { [property]: binary }, pairedItem: { item: i } });
					continue;
				} else if (resource === 'ticket' && operation === 'create') {
					const { notify, ...extra } = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
					const body: IDataObject = {
						subject: this.getNodeParameter('subject', i),
						message: this.getNodeParameter('message', i),
						notify_tiers_at_create: notify ? 1 : 0,
						...extra,
					};
					const id = toId(await dolibarrRequest.call(this, 'POST', base, body));
					result = await dolibarrRequest.call(this, 'GET', `${base}/${id}`);
				} else {
					throw new NodeOperationError(this.getNode(), `Unsupported operation "${operation}" for "${resource}"`);
				}

				const results = Array.isArray(result) ? result : [result];
				out.push(...results.map((json) => ({ json, pairedItem: { item: i } })));
			} catch (error) {
				if (this.continueOnFail()) {
					out.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				throw error;
			}
		}
		return [out];
	}
}
