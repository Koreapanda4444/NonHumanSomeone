import ts from 'typescript';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
export function registrations(text, file) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true),
    printer = ts.createPrinter({ removeComments: true }),
    items = [],
    disabled = [];
  const walk = (node) => {
    if (ts.isCallExpression(node)) {
      const expression = node.expression,
        method = ts.isIdentifier(expression)
          ? expression.text
          : ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression)
            ? expression.expression.text
            : undefined;
      if (['test', 'check'].includes(method) && node.arguments[0]) {
        const mode = ts.isPropertyAccessExpression(expression) ? expression.name.text : undefined;
        const options = node.arguments[1];
        const flagged =
          options &&
          ts.isObjectLiteralExpression(options) &&
          options.properties.some(
            (p) =>
              ts.isPropertyAssignment(p) &&
              ['skip', 'todo', 'only'].includes(p.name.getText(source).replace(/['"]/g, '')) &&
              p.initializer.kind !== ts.SyntaxKind.FalseKeyword,
          );
        if (['skip', 'todo', 'only'].includes(mode) || flagged)
          disabled.push({ file, line: source.getLineAndCharacterOfPosition(node.pos).line + 1 });
        items.push({
          file,
          register: method,
          name: printer.printNode(ts.EmitHint.Expression, node.arguments[0], source),
        });
      }
    }
    ts.forEachChild(node, walk);
  };
  walk(source);
  return { items, disabled };
}
function files(directory, prefix = 'tests') {
  return readdirSync(directory, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? files(join(directory, e.name), prefix + '/' + e.name)
      : e.name.endsWith('.test.ts')
        ? [prefix + '/' + e.name]
        : [],
  );
}
export function audit(root, baseline) {
  const collected = files(join(root, 'tests')).flatMap((file) => {
      const result = registrations(readFileSync(join(root, file), 'utf8'), file);
      return [{ file, ...result }];
    }),
    all = collected.flatMap((x) => x.items),
    disabled = collected.flatMap((x) => x.disabled),
    key = (item) => JSON.stringify([item.file, item.register, item.name]),
    current = new Set(all.map(key)),
    old = new Set(baseline.registrations.map(key)),
    missing = baseline.registrations.filter((item) => !current.has(key(item)));
  return {
    baselineVersion: baseline.version,
    baselineCommit: baseline.commit,
    baselineRuntimeTests: baseline.runtimeTests,
    baselineRegistrations: baseline.registrations.length,
    retained: baseline.registrations.length - missing.length,
    additionalRegistrations: all.filter((item) => !old.has(key(item))).length,
    missing,
    disabled,
  };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(process.argv.find((a) => a.startsWith('--root='))?.slice(7) ?? '.'),
    baseline = JSON.parse(
      readFileSync(
        process.argv.find((a) => a.startsWith('--baseline='))?.slice(11) ??
          join(root, 'tests/baseline-v010.json'),
        'utf8',
      ),
    );
  const result = audit(root, baseline);
  console.log(JSON.stringify(result, null, 2));
  if (result.missing.length || result.disabled.length) process.exitCode = 1;
}
