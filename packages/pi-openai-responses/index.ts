import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import compact from './compact/index.ts';
import persistent from './persistent/src/index.js';
import output from './output.ts';

export default function responses(pi: ExtensionAPI) {
  compact(pi);
  persistent(pi);
  output(pi);
}
