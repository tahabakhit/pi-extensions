export default function rex(pi) {
  let context = '';

  pi.on('session_start', async (_event, ctx) => {
    context = '';
    if (!process.env.REX_BLOCK && !process.env.REX_SESSION) return;

    // Rex defaults to prompting the agent to rename the session unless explicitly disabled.
    const args = ['__internal', 'session-start', '--agent', 'pi', '--feature-session-naming=false'];
    try {
      const result = await pi.exec('rex', args, { cwd: ctx.cwd, timeout: 2000, maxBuffer: 65536 });
      if (result.code === 0 && !result.killed && !result.truncated) {
        context = result.stdout.trim();
        return;
      }
    } catch {
      // Rex can be missing from PATH even when the shell inherited its environment.
    }
    if (ctx.hasUI) ctx.ui.notify('Rex context unavailable. Check the Rex CLI and run /reload.', 'warning');
  });

  pi.on('before_agent_start', ({ systemPromptOptions }) => {
    if (context) systemPromptOptions.sections.rex = context;
  });
}
