import { readStoredCredential } from '@earendil-works/pi-coding-agent';
import { truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';
import { chartMarkdown } from './charts.js';
import { installFooter } from './footer.js';
import { installTimestamps } from './timestamps.js';
import { compactTools } from './tools.js';

// Keep labels in the display layer. A separate block preserves leading lists,
// headings and fenced code, including while the assistant is streaming.
function transcript(markdown, context) {
  if (!markdown.trim()) return markdown;
  if (context.messageType === 'user') return `## › You\n\n${markdown}`;
  return `**\`◆ Pi\`**\n\n${chartMarkdown(markdown, context)}`;
}

export default function ui(pi) {
  const host = { truncateToWidth, visibleWidth, readStoredCredential };
  installFooter(pi, host);
  installTimestamps(pi, host);
  pi.registerToolRenderer(compactTools);
  pi.registerMarkdownTransformer(transcript, { messageTypes: ['user', 'assistant'] });
}
