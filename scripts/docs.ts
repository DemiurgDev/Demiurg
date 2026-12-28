// Documentation checks (see scripts/lib/docs.ts): limits sections, relative links, deny list, licence.
//   npm run -s docs              check, one line per problem
//   npm run -s docs -- --write   first rewrite the limits sections of README.md and README.de.md
// Exit 0 ok, 1 problems found, 2 wrong usage.
import { docProblems, publishedFiles, writeLimits } from './lib/docs';

const args = process.argv.slice(2);
if (args.some((a) => a !== '--write')) {
  console.log('usage: docs.ts [--write]');
  process.exit(2);
}
if (args.includes('--write')) for (const f of writeLimits()) console.log(`wrote ${f}`);
const problems = docProblems();
for (const p of problems) console.log(p);
const files = publishedFiles();
console.log(problems.length ? `DOCS FAILED: ${problems.length} problems` : `DOCS OK: ${files ? `${files.length} files` : 'no git checkout, deny list skipped'}`);
process.exit(problems.length ? 1 : 0);
