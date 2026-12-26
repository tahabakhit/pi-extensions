import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { Thread } from './src/thread.ts';

export default function btw(pi: ExtensionAPI) {
  const threads: Thread[] = [];
  let active: AbortController | undefined;

  pi.on('session_shutdown', () => {
    active?.abort();
    active = undefined;
    threads.length = 0;
  });

  pi.registerCommand('btw', {
    description: 'Ask a side question, resume a thread or configure BTW',
    async handler(args, ctx) {
      if (ctx.mode !== 'tui' || !ctx.hasUI) {
        ctx.ui.notify('/btw requires the interactive Pi terminal.', 'error');
        return;
      }
      if (active) {
        ctx.ui.notify('Close the current BTW window first.', 'warning');
        return;
      }
      const flow = active = new AbortController();
      // Release Pi's submission loop only once a nonmodal window has mounted.
      // Keep ownership of the flow until that window closes or the session ends.
      await new Promise<void>(release => {
        void import('./src/workspace.ts').then(async ({open}) => {
          if (!flow.signal.aborted) await open(ctx, args.trim(), threads, flow, release);
        }).catch(() => {
          if (!flow.signal.aborted) ctx.ui.notify('BTW unavailable. Check your model and retry.', 'error');
        }).finally(() => {
          flow.abort();
          if (active === flow) active = undefined;
          release();
        });
      });
    },
  });
}
