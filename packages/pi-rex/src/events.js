import { spawn } from 'node:child_process';

// A scoped stream, not a poll: an entire turn can fit between two CLI calls.
// Wait for the subscription's own connection event before allocating a pane.
export function subscribe(info, signal, receive, lost, launch = spawn) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error('cancelled'));
    const child = launch('rex', ['--autostart=false', '-S', info.endpoint, 'events', '-s', info.session_id, '--json'],
      { stdio: ['ignore', 'pipe', 'ignore'] });
    let ready = false;
    let stopped = false;
    let pending = '';
    const timer = setTimeout(stop, 3000);
    function stop() {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      child.stdout.destroy();
      child.kill();
      if (!ready) reject(new Error('Rex event subscription failed.'));
      else if (!signal.aborted) lost();
    }
    signal.addEventListener('abort', stop, { once: true });
    child.once('error', stop);
    child.once('exit', stop);
    child.stdout.once('error', stop);
    child.stdout.once('end', stop);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      pending += chunk;
      if (pending.length > 1024 * 1024) return stop();
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) {
        if (stopped) break;
        try {
          const message = JSON.parse(line);
          if (message.type !== 'session_event' || message.payload?.session_id !== info.session_id) continue;
          const { event } = message.payload;
          if (!ready) {
            if (event.type !== 'client_connected') continue;
            ready = true;
            clearTimeout(timer);
            resolve();
          } else if (event.payload?.block_id) receive(event);
        } catch {
          stop();
        }
      }
    });
  });
}
