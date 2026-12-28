import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import registerGoal from './goal/index.ts';
import registerPlan from './plan/index.ts';
import registerBtw from './btw/index.ts';

export default function flow(pi: ExtensionAPI) {
  // Restore the destination Goal before Plan checks ownership on session_tree.
  const dashboard = registerGoal(pi);
  const planPhase = registerPlan(pi);
  registerBtw(pi);

  pi.registerCommand('flow', {
    description: 'Show plan, objective, execution limits and checklist status',
    handler: async (_, ctx) => {
      const content = [
        'Plan: ' + planPhase(),
        dashboard(),
        '/plan · /goal · /progress · /btw',
      ].join('\n');
      if (ctx.hasUI) ctx.ui.notify(content, 'info');
      else pi.sendMessage({ customType: 'pi-goal:status', display: true, content });
    },
  });
}
