import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';

export function apiBaseUrl(baseUrl: string): string {
	return `${baseUrl.trim().replace(/\/+$/, '').replace(/\/api\/index\.php$/, '')}/api/index.php`;
}

/**
 * Dolibarr (Restler) prefixes error messages with the HTTP status text:
 * "Forbidden: Not allowed". Keep only the part written by Dolibarr.
 */
export function cleanErrorMessage(message: string): string {
	return message.replace(/^[A-Z][A-Za-z ]+: /, '');
}

export function errorFromBody(body: unknown): { code?: number; message?: string } {
	if (!body || typeof body !== 'object') return {};
	const error = (body as { error?: unknown }).error;
	if (!error || typeof error !== 'object') return {};
	const { code, message } = error as { code?: unknown; message?: unknown };
	return {
		code: typeof code === 'number' ? code : undefined,
		message: typeof message === 'string' ? cleanErrorMessage(message) : undefined,
	};
}

export async function dolibarrRequest(
	this: IExecuteFunctions,
	method: IHttpRequestMethods,
	endpoint: string,
	body?: IDataObject,
	qs?: IDataObject,
): Promise<any> {
	const credentials = await this.getCredentials('dolibarrApi');
	const options: IHttpRequestOptions = {
		method,
		url: `${apiBaseUrl(credentials.baseUrl as string)}${endpoint}`,
		qs,
		body,
		json: true,
	};
	if (!body || method === 'GET') delete options.body;
	try {
		return await this.helpers.httpRequestWithAuthentication.call(this, 'dolibarrApi', options);
	} catch (error) {
		// n8n already wraps HTTP errors in a NodeApiError titled after the status code;
		// replace its description with Dolibarr's own text, without the Restler prefix.
		const e = error as { cause?: { response?: { data?: unknown } }; description?: unknown };
		const text =
			errorFromBody(e.cause?.response?.data).message ??
			(typeof e.description === 'string' ? cleanErrorMessage(e.description) : undefined);
		if (error instanceof Error && 'httpCode' in error && 'node' in error) {
			if (text) (error as NodeApiError).description = text;
			throw error;
		}
		throw new NodeApiError(this.getNode(), error as JsonObject, text ? { description: text } : undefined);
	}
}

/**
 * Fetches pages of `pageSize` until a short page arrives or `max` items are collected.
 * Dolibarr list endpoints answer 404 when a page is empty, so 404 ends the loop.
 */
export async function collectPages(
	fetchPage: (page: number, size: number) => Promise<IDataObject[]>,
	max: number,
	pageSize = 100,
): Promise<IDataObject[]> {
	const items: IDataObject[] = [];
	// The page size must stay fixed: Dolibarr computes the offset as page * limit.
	for (let page = 0; items.length < max; page++) {
		let batch: IDataObject[];
		try {
			batch = await fetchPage(page, pageSize);
		} catch (error) {
			if (isNotFound(error)) break;
			throw error;
		}
		items.push(...batch.slice(0, max - items.length));
		if (batch.length < pageSize) break;
	}
	return items;
}

export function isNotFound(error: unknown): boolean {
	const e = error as { httpCode?: string; response?: { status?: number }; context?: unknown };
	return e?.httpCode === '404' || e?.response?.status === 404;
}

export interface LineInput {
	description?: string;
	productId?: number;
	quantity: number;
	unitPrice: number;
	vatRate?: number;
	discountPercent?: number;
}

export function toDolibarrLine(line: LineInput): IDataObject {
	const out: IDataObject = {
		desc: line.description ?? '',
		qty: line.quantity,
		subprice: line.unitPrice,
		tva_tx: line.vatRate ?? 0,
		remise_percent: line.discountPercent ?? 0,
		product_type: 0,
	};
	if (line.productId) out.fk_product = line.productId;
	return out;
}

/** Dolibarr stores dates as Unix timestamps (seconds). */
export function toUnix(date: string): number {
	const ms = Date.parse(date);
	if (Number.isNaN(ms)) throw new Error(`Invalid date: ${date}`);
	return Math.floor(ms / 1000);
}

/** IDs go into the URL path, so only positive integers are accepted. */
export function toId(value: unknown): number {
	const id = typeof value === 'string' && /^\s*\d+\s*$/.test(value) ? Number(value) : value;
	if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) {
		throw new Error(`Invalid ID: ${JSON.stringify(value)}. Use a positive whole number.`);
	}
	return id;
}
