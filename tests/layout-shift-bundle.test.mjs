import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const assetDirectory = new URL('../dist/client/_astro/', import.meta.url);

function* layoutShiftManagers(bundle, filename) {
  const source = ts.createSourceFile(filename, bundle, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);

  function* visit(node) {
    if (ts.isClassExpression(node) || ts.isClassDeclaration(node)) {
      const handler = node.members.find((member) => {
        if (!ts.isMethodDeclaration(member) || !ts.isIdentifier(member.name) || !member.body) return false;
        const body = member.body.getText(source);
        return body.includes('.hadRecentInput') && body.includes('.startTime');
      });

      if (handler) {
        yield {
          classSource: node.getText(source).replace(/^export\s+(?:default\s+)?/, ''),
          handler: handler.name.text,
        };
      }
    }

    for (const child of node.getChildren(source)) {
      yield* visit(child);
    }
  }

  yield* visit(source);
}

test('the built layout-shift telemetry accumulates CLS without Array.prototype.at', async (t) => {
  let managersFound = 0;

  for (const filename of readdirSync(assetDirectory)) {
    if (!filename.endsWith('.js')) continue;
    const bundle = readFileSync(new URL(filename, assetDirectory), 'utf8');
    if (!bundle.includes('hadRecentInput')) continue;

    for (const { classSource, handler } of layoutShiftManagers(bundle, filename)) {
      managersFound++;
      await t.test(`${filename} layout-shift manager ${managersFound}`, () => {
        const Manager = runInNewContext(`delete Array.prototype.at; (${classSource})`, {}, { filename });
        const manager = new Manager();

        // Discover the session fields from their initial values because the bundler renames them.
        const fields = Object.keys(manager);
        const scoreField = fields.find((field) => manager[field] === 0);
        const entriesField = fields.find((field) => Array.isArray(manager[field]));
        assert.ok(scoreField && entriesField, 'Expected a CLS score and session entries');
        assert.equal(manager[entriesField].length, 0);

        function record(startTime, value, hadRecentInput = false) {
          manager[handler]({ startTime, value, hadRecentInput });
        }

        record(100, 0.125);
        record(500, 0.25);
        record(550, 0.5, true);
        assert.equal(manager[scoreField], 0.375);
        assert.deepEqual(
          Array.from(manager[entriesField], (entry) => entry.startTime),
          [100, 500]
        );

        record(1500, 0.0625);
        assert.equal(manager[scoreField], 0.0625);
        assert.deepEqual(
          Array.from(manager[entriesField], (entry) => entry.startTime),
          [1500]
        );
      });
    }
  }

  assert.ok(managersFound > 0, 'No layout-shift manager found in the built client assets');
});
