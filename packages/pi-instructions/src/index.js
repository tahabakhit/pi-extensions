import { installModes } from './modes.js';
import { getAgentDir, getSettingsListTheme } from '@earendil-works/pi-coding-agent';
import { SettingsList, truncateToWidth } from '@earendil-works/pi-tui';
import { fileURLToPath } from 'node:url';
import { installSnippets } from './extension.js';

export default function (pi) {
  installModes(pi, getAgentDir());
  installSnippets(pi, {
    bundledDir: fileURLToPath(new URL('../snippets/', import.meta.url)),
    agentDir: getAgentDir(),
    SettingsList,
    truncateToWidth,
    getSettingsListTheme,
  });
}
