import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { sanityPostPath } from '../../src/lib/sanity-post-path.mjs';

const slug = 'marketing-automation-for-phoenix-smbs-connecting-leads-crm-and-client-intake';
const title = 'Marketing Automation for Phoenix SMBs: Connecting Leads, CRM, and Client Intake';
const fixture = {
  version: 1,
  candidate: { slug, title },
  posts: ['draft', 'published'].map((version) => ({ slug, title, version })),
};

function fields(value, names) {
  assert(value && Object.getPrototypeOf(value) === Object.prototype);
  assert.deepEqual(Object.keys(value).sort(), names.split(' ').sort());
}
function validateArticle(article) {
  assert(
    typeof article.slug === 'string' && article.slug.length <= 200 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(article.slug)
  );
  assert(typeof article.title === 'string' && article.title.trim() && article.title.length <= 300);
}
const normalize = (value) => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

// No connector, writer, mail or CMS mutation capability is available here.
export function preflight(receipt) {
  fields(receipt, 'version candidate posts');
  assert.equal(receipt.version, 1);
  fields(receipt.candidate, 'slug title');
  validateArticle(receipt.candidate);
  assert(Array.isArray(receipt.posts) && receipt.posts.length <= 500);
  const matches = new Map();
  for (const post of receipt.posts) {
    fields(post, 'slug title version');
    validateArticle(post);
    assert(['draft', 'published'].includes(post.version));
    if (post.slug === receipt.candidate.slug || normalize(post.title) === normalize(receipt.candidate.title)) {
      const versions = matches.get(post.slug) ?? new Set();
      versions.add(post.version);
      matches.set(post.slug, versions);
    }
  }
  if (matches.size !== 1)
    return { decision: 'needs_information', flag: matches.size ? 'ambiguous_target' : 'check_existing_intent' };
  const [[existing, versions]] = matches;
  return {
    decision: 'update_existing',
    flag: 'duplicate_intent',
    path: sanityPostPath(existing),
    versions: [...versions].sort(),
  };
}

async function main(args) {
  if (!args.length) return { input: 'synthetic', ...preflight(fixture) };
  assert.deepEqual(args, ['--receipt-stdin']);
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    assert(bytes <= 262144);
    chunks.push(chunk);
  }
  return { input: 'supplied', ...preflight(JSON.parse(Buffer.concat(chunks).toString('utf8'))) };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(await main(process.argv.slice(2))));
  } catch {
    console.error('Preflight blocked: invalid receipt or arguments.');
    process.exitCode = 1;
  }
}
