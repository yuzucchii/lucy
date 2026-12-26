/**
 * The tools that run without asking. Each only reads what Malachite holds about the bot's own project, and sends
 * nothing anywhere. Every tool not named here, known or not, needs the owner's confirmation.
 *
 * Left out although they look like reading: `read_file` opens any path on the machine, not just the project;
 * `web_search` and `web_fetch` send what the model writes to the internet; `code_*` run the project's build tools.
 */
export const READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  'grep',
  'list_channels',
  'list_children',
  'memory_get',
  'memory_search',
  'merge_conflicts',
  'outline',
  'read_channel',
  'repo_map',
  'search_symbols',
  'show_version',
  'skill_list',
  'vcs_diff',
  'vcs_status',
  'workflow_status',
]);

/**
 * Says whether a tool may run without the owner's confirmation.
 *
 * @param tool The tool's name, as the server lists it.
 * @returns Whether it may.
 */
export function isReadOnly(tool: string): boolean {
  return READ_ONLY_TOOLS.has(tool);
}
