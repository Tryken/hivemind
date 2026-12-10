import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { toCss } from '../src/css';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const tokens = JSON.parse(readFileSync(`${root}design/tokens.json`, 'utf8'));
writeFileSync(fileURLToPath(new URL('../src/tokens.css', import.meta.url)), toCss(tokens));
console.log('packages/ui/src/tokens.css written');
