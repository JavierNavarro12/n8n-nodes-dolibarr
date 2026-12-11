import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';

import {
	apiBaseUrl,
	cleanErrorMessage,
	collectPages,
	errorFromBody,
	toDolibarrLine,
	toId,
	toUnix,
} from '../nodes/Dolibarr/GenericFunctions';

test('apiBaseUrl is idempotent and always ends in /api/index.php', () => {
	const host = fc.webUrl({ withQueryParameters: false, withFragments: false });
	fc.assert(
		fc.property(host, fc.nat(3), (url, slashes) => {
			const once = apiBaseUrl(url + '/'.repeat(slashes));
			assert.equal(apiBaseUrl(once), once);
			assert.ok(once.endsWith('/api/index.php'));
			assert.ok(!once.includes('//api'));
		}),
	);
});

test('cleanErrorMessage drops the Restler status prefix and keeps the rest', () => {
	assert.equal(cleanErrorMessage('Forbidden: Not allowed'), 'Not allowed');
	assert.equal(cleanErrorMessage('Internal Server Error: Error creating thirdparty: x'), 'Error creating thirdparty: x');
	assert.equal(cleanErrorMessage('Not Found'), 'Not Found');
	fc.assert(
		fc.property(fc.constantFrom('Forbidden', 'Not Found', 'Unauthorized', 'Bad Request'), fc.string(), (status, msg) => {
			assert.equal(cleanErrorMessage(`${status}: ${msg}`), msg);
		}),
	);
});

test('errorFromBody reads Dolibarr error bodies and ignores anything else', () => {
	assert.deepEqual(errorFromBody({ error: { code: 403, message: 'Forbidden: nope' } }), { code: 403, message: 'nope' });
	fc.assert(
		fc.property(fc.anything(), (body) => {
			const r = errorFromBody(body);
			assert.ok(r.message === undefined || typeof r.message === 'string');
		}),
	);
});

test('collectPages returns the same items as a naive slice, for any page size and limit', async () => {
	await fc.assert(
		fc.asyncProperty(
			fc.array(fc.nat(), { maxLength: 300, size: 'max' }),
			fc.integer({ min: 1, max: 400 }),
			fc.integer({ min: 1, max: 30 }),
			fc.boolean(),
			async (data, max, pageSize, emptyPageIs404) => {
				// Simulates Dolibarr: offset = page * limit, and an empty page is a 404 on some endpoints.
				const fetchPage = async (page: number, size: number) => {
					const slice = data.slice(page * size, page * size + size).map((n) => ({ n }));
					if (slice.length === 0 && emptyPageIs404) throw Object.assign(new Error('Not found'), { httpCode: '404' });
					return slice;
				};
				const got = await collectPages(fetchPage, max, pageSize);
				assert.deepEqual(got, data.slice(0, max).map((n) => ({ n })));
			},
		),
	);
});

test('collectPages rethrows errors that are not 404', async () => {
	await assert.rejects(
		collectPages(async () => {
			throw Object.assign(new Error('boom'), { httpCode: '500' });
		}, 10),
		/boom/,
	);
});

test('toDolibarrLine maps every field and only sets fk_product for real products', () => {
	fc.assert(
		fc.property(
			fc.record({
				description: fc.option(fc.string(), { nil: undefined }),
				productId: fc.option(fc.nat(), { nil: undefined }),
				quantity: fc.double({ noNaN: true }),
				unitPrice: fc.double({ noNaN: true }),
				vatRate: fc.option(fc.double({ noNaN: true }), { nil: undefined }),
				discountPercent: fc.option(fc.double({ noNaN: true }), { nil: undefined }),
			}),
			(line) => {
				const out = toDolibarrLine(line);
				assert.equal(out.qty, line.quantity);
				assert.equal(out.subprice, line.unitPrice);
				assert.equal(out.tva_tx, line.vatRate ?? 0);
				assert.equal('fk_product' in out, Boolean(line.productId));
			},
		),
	);
});

test('toUnix round-trips ISO dates to whole seconds', () => {
	fc.assert(
		fc.property(fc.date({ min: new Date('1990-01-01'), max: new Date('2100-01-01'), noInvalidDate: true }), (d) => {
			assert.equal(toUnix(d.toISOString()), Math.floor(d.getTime() / 1000));
		}),
	);
	assert.throws(() => toUnix('not a date'));
});

test('toId accepts positive integers only, so nothing else reaches the URL path', () => {
	fc.assert(fc.property(fc.integer({ min: 1 }), (n) => {
		assert.equal(toId(n), n);
		assert.equal(toId(String(n)), n);
	}));
	fc.assert(fc.property(fc.string(), (s) => {
		if (/^\s*\d+\s*$/.test(s) && Number(s) > 0 && Number.isSafeInteger(Number(s))) return;
		assert.throws(() => toId(s));
	}));
	for (const bad of [0, -1, 1.5, NaN, '1/../users', '12?x=1', null, undefined]) assert.throws(() => toId(bad));
});
