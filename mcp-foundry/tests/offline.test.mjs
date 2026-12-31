import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeObjectSchema, safeParseAsync } from '@modelcontextprotocol/sdk/server/zod-compat.js';
import { toJsonSchemaCompat } from '@modelcontextprotocol/sdk/server/zod-json-schema-compat.js';
import { ipKeyGenerator } from 'express-rate-limit';
import { Address6 } from 'ip-address';
import { z } from 'zod';

test('SDK accepts synthetic Zod input and rejects invalid types', async () => {
  const schema = normalizeObjectSchema({
    eventName: z.string(),
    startDate: z.string(),
    endDate: z.string(),
    dimensions: z.array(z.string()).default([]),
  });
  assert.ok(schema);
  const input = {
    eventName: 'synthetic_event',
    startDate: '2026-12-01',
    endDate: '2026-12-02',
  };
  const valid = await safeParseAsync(schema, input);
  assert.equal(valid.success, true);
  assert.deepEqual(valid.data, { ...input, dimensions: [] });
  const withDimensions = { ...input, dimensions: ['synthetic_dimension'] };
  const explicit = await safeParseAsync(schema, withDimensions);
  assert.equal(explicit.success, true);
  assert.deepEqual(explicit.data, withDimensions);
  for (const invalid of [
    {},
    { ...input, eventName: 42 },
    { ...input, dimensions: 'invalid' },
    { ...input, dimensions: [42] },
  ])
    assert.equal((await safeParseAsync(schema, invalid)).success, false);
  const converted = toJsonSchemaCompat(schema, { target: 'jsonSchema7', pipeStrategy: 'input' });
  assert.equal(converted.type, 'object');
  assert.equal(converted.properties.eventName.type, 'string');
  assert.equal(converted.properties.dimensions.type, 'array');
  assert.equal(converted.properties.dimensions.items.type, 'string');
  assert.deepEqual([...converted.required].sort(), ['endDate', 'eventName', 'startDate']);
});

test('rate limiter keys preserve mapped IPv4 identities and IPv6 subnet grouping', () => {
  assert.equal(ipKeyGenerator('192.0.2.1'), '192.0.2.1');
  assert.equal(ipKeyGenerator('::ffff:192.0.2.1'), '192.0.2.1');
  assert.equal(ipKeyGenerator('::ffff:c000:201'), '192.0.2.1');
  assert.notEqual(ipKeyGenerator('::ffff:c000:202'), ipKeyGenerator('::ffff:c000:201'));
  assert.equal(ipKeyGenerator('2001:db8::1', 64), ipKeyGenerator('2001:db8::2', 64));
  assert.notEqual(ipKeyGenerator('2001:db8:0:1::1', 64), ipKeyGenerator('2001:db8::2', 64));
  assert.equal(ipKeyGenerator('2001:db8::192.0.2.1', 64), ipKeyGenerator('2001:db8::c000:201', 64));
  assert.notEqual(ipKeyGenerator('2001:db8::192.0.2.1', 64), ipKeyGenerator('192.0.2.1'));
  assert.equal(new Address6('::ffff:c000:201').isMapped4(), true);
  assert.equal(new Address6('2001:db8::192.0.2.1').isMapped4(), false);
});
