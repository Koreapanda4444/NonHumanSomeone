import { readdirSync, readFileSync } from 'node:fs';
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`],
  );
}
for (const file of walk('packages/core/src')) {
  const text = readFileSync(file, 'utf8');
  if (/from ['"](?:node:sqlite|express|discord.js|.*storage)/.test(text))
    throw Error(`Engine port violation: ${file}`);
}
console.log('Engine boundaries checked');
