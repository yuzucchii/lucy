// Stands in for the `mlc` command line. Started as `fake-cli.mts <log> <arguments of mlc...>`, it logs exactly the
// arguments and the names of the variables it got, then prints what the test cases need.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

const [log = '', ...args] = process.argv.slice(2);
appendFileSync(log, `${JSON.stringify({ args, env: Object.keys(process.env) })}\n`);

const command = args.join(' ');
if (command === '--help') {
  console.log('Malachite: a multi-agent coding harness\n\nCommands:\n  agent   Agents\n  send    Post a message');
} else if (command === 'agent status') {
  console.log('kid-1  working  fixing the login bug');
} else if (command === 'grep demo slow') {
  setInterval((): void => {}, 1_000);
} else if (command === 'grep demo long') {
  console.log(Array.from({ length: 200 }, (_: unknown, i: number): string => `line ${i} of the output`).join('\n'));
} else if (command === 'grep demo leak') {
  console.log('.env:1:DISCORD_API_KEY=abcdefgh12345678\nthe key is sk-proj-abcdefghijklmnop1234');
  console.error('and the gateway key is plain-gateway-value');
} else if (command === 'workflow --help') {
  console.log('Usage: mlc workflow [OPTIONS] <COMMAND>\n\nCommands:\n  ls    Workflows\n  show  One workflow');
} else if (command === 'help workflow status' || command === 'help nonsense') {
  console.error(`error: unrecognized subcommand '${args.at(-1)}'\n\nFor more information, try '--help'.`);
  process.exitCode = 2;
} else if (command === 'workflow show') {
  console.error('error: the following required arguments were not provided:\n  <ID>');
  process.exitCode = 2;
} else if (command === 'workflow ls') {
  console.log('selene-import  phase 2 of 3');
} else if (command === 'workflow show selene-import') {
  console.log('selene-import: waits for your decision');
} else if (command === 'status --nope') {
  console.error("error: unexpected argument '--nope' found");
  process.exitCode = 2;
} else if (command === '--json cat ls') {
  // Projects whose folder is FAKE_PROJECT_ROOT; `broken` is one that cannot be exported.
  const root = process.env['FAKE_PROJECT_ROOT'];
  console.log(JSON.stringify(['demo', 'broken'].map((name: string) => ({ id: name, name, root }))));
} else if (command === 'vcs export demo') {
  // As the real one: a branch of its own in the project's git repository, leaving HEAD alone.
  const root = process.env['FAKE_PROJECT_ROOT'] ?? '';
  execFileSync('git', ['-C', root, 'update-ref', 'refs/heads/malachite/main', 'HEAD']);
  console.log('exported main to refs/heads/malachite/main');
} else if (command === 'vcs export broken') {
  console.error('error: branch main has no changesets to export');
  process.exitCode = 1;
} else {
  console.log(`done: ${command}`);
}
