import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import test from 'node:test';
const src = fs.readFileSync('src/kairo/components/home/roi-calculator.astro', 'utf8');
const script = src.match(/<script is:inline>([\s\S]*?)<\/script>/)?.[1];
function setup(val = {}) {
  const nodes = Object.fromEntries(
    [
      'leads',
      'ticket',
      'leak',
      'leads-val',
      'ticket-val',
      'leak-val',
      'annual-out',
      'monthly-out',
      'jobs-out',
      'cta-btn',
    ].map((k) => [
      'roi-' + k,
      {
        value: '',
        textContent: '',
        dataset: {},
        listeners: {},
        addEventListener(k, f) {
          (this.listeners[k] ??= []).push(f);
        },
      },
    ])
  );
  Object.assign(nodes['roi-leads'], { value: val.leads ?? '80' });
  Object.assign(nodes['roi-ticket'], { value: val.ticket ?? '2500' });
  Object.assign(nodes['roi-leak'], { value: val.leak ?? '25' });
  const nav = {},
    events = [];
  nodes.audit = { scrollIntoView() {} };
  nodes.message = { value: 'Do not overwrite this' };
  nodes['sales-message'] = { value: '' };
  vm.runInNewContext(script, {
    document: { getElementById: (id) => nodes[id] ?? null, addEventListener: (type, f) => (nav[type] = f) },
    window: { dataLayer: events },
  });
  return { nodes, nav, events };
}
test('default books seven and computes $17,500 monthly / $210,000 annual', () => {
  const { nodes } = setup();
  assert.equal(nodes['roi-monthly-out'].textContent, '$17,500');
  assert.equal(nodes['roi-annual-out'].textContent, '$210,000');
  assert.match(nodes['roi-jobs-out'].textContent, /^7\b/);
});
test('zero delay yields zero dollars and no bookings', () => {
  const { nodes } = setup({ leak: '0' });
  assert.equal(nodes['roi-monthly-out'].textContent, '$0');
  assert.match(nodes['roi-jobs-out'].textContent, /^0\b/);
});
test('fractional jobs are not rounded before multiplying', () => {
  const { nodes } = setup({ leads: '20', ticket: '2500', leak: '10' });
  assert.equal(nodes['roi-monthly-out'].textContent, '$1,750');
  assert.equal(nodes['roi-annual-out'].textContent, '$21,000');
});
test('calculator does not overwrite an existing prospect note; CTA emits once', () => {
  const { nodes, nav, events } = setup();
  assert.equal(nodes.message.value, 'Do not overwrite this');
  assert.match(nodes['sales-message'].value, /^ROI Diagnostic:.*scenario/i);
  nav['astro:page-load']?.();
  for (const f of nodes['roi-cta-btn'].listeners.click) f();
  assert.equal(events.length, 1);
  assert.equal(events[0].event, 'roi_calculator_cta_click');
  assert.equal(events[0].leak_rate, 25);
});
test('preserves anchor and drops unproven claims', () => {
  assert.match(src, /href="#audit"/);
  assert.doesNotMatch(src, /Staff Time Saved|Industry avg|sub-60-second/i);
});
