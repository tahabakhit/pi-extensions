import { connect } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { lstatSync } from 'node:fs';

function dataDirectory() {
  if (process.platform === 'darwin') return join(homedir(), 'Library/Application Support/Pi/pis/default');
  if (process.platform === 'linux') return join(process.env.XDG_DATA_HOME || join(homedir(), '.local/share'), 'pi/pis/default');
  throw new Error('The Roam adapter needs a local Unix socket');
}

// Pi Roam 1.11 ServerCommands: one newline-delimited JSON request per connection.
// Never take the socket address from a model argument or project configuration.
export function call(args, signal, directory = dataDirectory()) {
  signal?.throwIfAborted();
  const dir = lstatSync(directory);
  if (!dir.isDirectory() || dir.uid !== process.getuid() || (dir.mode & 0o077)) {
    throw new Error('Roam data directory must be private and owned by the current user');
  }
  const path = join(directory, 'server.sock');
  const file = lstatSync(path);
  if (!file.isSocket() || file.uid !== dir.uid) throw new Error('Invalid Pi Roam socket');
  if (Buffer.byteLength(path) > (process.platform === 'darwin' ? 103 : 107)) throw new Error('Roam socket path too long');
  return new Promise((resolve, reject) => {
    let data = '';
    const socket = connect({ path, signal });
    const timeout = setTimeout(() => socket.destroy(new Error('Roam did not acknowledge within 75s')), 75000);
    socket.once('close', () => clearTimeout(timeout));
    socket.once('error', reject);
    socket.setEncoding('utf8');
    socket.once('connect', () => socket.write(JSON.stringify({ kind: 'command', name: 'cli-workers', args }) + '\n'));
    socket.on('data', chunk => {
      data += chunk;
      if (data.length > 512000) return socket.destroy(new Error('Oversized Roam reply'));
      if (!data.includes('\n')) return;
      socket.destroy();
      try {
        const reply = JSON.parse(data);
        if (reply.kind !== 'answer') throw new Error(reply.error || 'Check pi-roam status and the tahabakhit.workers plugin');
        resolve(reply.value);
      } catch (error) { reject(error); }
    });
    socket.once('end', () => { if (!data.includes('\n')) reject(new Error('Roam closed without an answer')); });
  });
}
