import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const home = mkdtempSync(join(tmpdir(), 'pi-btw-test-'));
process.env.HOME = home;
process.env.PI_CODING_AGENT_DIR = home;
test.after(() => rmSync(home, {recursive:true, force:true}));
const { discoverAndLoadExtensions, ExtensionRunner, SessionManager, ModelRuntime, ModelRegistry, initTheme } =
  await import('@earendil-works/pi-coding-agent');
const { fauxProvider, fauxAssistantMessage: reply, InMemoryModelsStore } = await import('@earendil-works/pi-ai');
const { TuiMainScreen, getKeybindings, visibleWidth, stripTerminalSequences } = await import('@earendil-works/pi-tui');
initTheme('dark');
const pkg = fileURLToPath(new URL('../', import.meta.url));
const settings = join(home, 'pi-btw.json');
const down = '\x1b[B', enter = '\r', cancel = '\x03', escape = '\x1b';
const until = async (check, explain) => {
  for (let n = 0; n < 150; n++) {
    if (check()) return;
    await delay(5);
  }
  assert.fail(explain());
};

async function host(t, path = pkg) {
  const loaded = await discoverAndLoadExtensions([path], home, home);
  assert.deepEqual(loaded.errors, []);
  const sessions = SessionManager.inMemory(home);
  sessions.appendMessage({role:'user', content:'parent question', timestamp:1});
  const runtime = await ModelRuntime.create({modelsStore:new InMemoryModelsStore(), modelsPath:null,
    authPath:join(home, 'auth.json'), refreshOnCreate:false, allowModelNetwork:false});
  const registry = new ModelRegistry(runtime);
  const faux = fauxProvider({models:[{id:'unit', reasoning:true}]});
  registry.registerProvider(faux.provider);
  await runtime.refresh({allowNetwork:false});
  const runner = new ExtensionRunner(loaded.extensions, loaded.runtime, home, sessions, registry);
  const model = faux.getModel();
  runner.bindCore({getThinkingLevel:() => 'low'}, {getModel:() => model, getScopedModels:() => []});
  const tui = new TuiMainScreen({columns:88,rows:24,hideCursor(){},showCursor(){},write(){}});
  tui.requestRender = () => {};
  const notices = [];
  let view, listener, draft = 'main draft';
  const ui = {
    onTerminalInput(fn) { listener = fn; return () => { listener = undefined; }; },
    notify: text => notices.push(text),
    getEditorText: () => draft,
    setEditorText: text => { draft = text; },
    custom(factory, options) {
      assert.equal(options.overlay, true);
      return new Promise(resolve => {
        let handle;
        view = factory(tui, {fg: (_,text) => text, bg: (_,text) => text, bold:s=>s, italic:s=>s, dim:s=>s}, getKeybindings(), value => {
          handle?.hide();
          view?.dispose();
          view = undefined;
          resolve(value);
        });
        const opts = typeof options.overlayOptions === 'function' ? options.overlayOptions() : options.overlayOptions;
        handle = tui.showOverlay(view, opts);
        options.onHandle?.(handle);
      });
    },
  };
  runner.setUIContext(ui, 'tui');
  const run = args => runner.getCommand('btw').handler(args, runner.createCommandContext());
  const frame = () => view?.render(88).map(stripTerminalSequences).join('\n') ?? '';
  const wait = value => until(() => frame().includes(value), () => JSON.stringify({value,frame:frame(),notices}));
  const send = (...keys) => { for (const k of keys) { assert.ok(view); view.handleInput(k); } };
  t.after(() => { if (view) send(cancel); });
  return {runner,run,notices,ui,model,sessions,faux,frame,wait,send,tui,get listener(){return listener;},get view(){return view;}};
}

test('Pi package loader, real registry and editor: isolated follow-ups and opt-in append', async t => {
  const h = await host(t);
  const calls = [];
  h.faux.setResponses(['first answer','second answer'].map(text => (context, options, _, model) => {
    calls.push({context, options, model});
    return reply(text);
  }));
  const before = structuredClone(h.sessions.getEntries());
  const task = h.run('settings');
  await h.wait('first answer');
  await h.run('duplicate');
  assert.match(h.notices.at(-1), /Close/);
  h.send('follow up', enter);
  await h.wait('second answer');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.reasoning, 'low');
  assert.equal(calls[0].model.id, 'unit');
  assert.notEqual(calls[0].options.sessionId, h.sessions.getSessionId());
  assert.equal(calls[0].options.sessionId, calls[1].options.sessionId);
  const request = JSON.stringify(calls[1].context);
  for (const word of ['settings','parent question','first answer','follow up']) assert.ok(request.includes(word), request);
  assert.doesNotMatch(request, /main draft/);
  assert.equal(h.ui.getEditorText(), 'main draft');
  for (const width of [1,3,12,53,80]) assert.ok(h.view.render(width).every(l => visibleWidth(l) <= width));
  h.send('\x12');
  await h.wait('Latest');
  h.send(enter);
  await h.wait('Load into');
  h.send(enter);
  await h.wait('Append');
  h.send(enter);
  await task;
  assert.match(h.ui.getEditorText(), /^main draft[\s\S]*second answer/);
  assert.doesNotMatch(h.ui.getEditorText(), /first answer/);
  assert.deepEqual(h.sessions.getEntries(),before);
  assert.ok(!existsSync(settings));
});

test('manager, search, follow-up queue, errors, cancellation and resume', async t => {
  const h = await host(t);
  const slow = Promise.withResolvers();
  const pending = Promise.withResolvers();
  const calls = [];
  h.faux.setResponses([() => slow.promise,
    () => reply('secret failure detail', {stopReason:'error',errorMessage:'private-token'}),
    c => { calls.push(JSON.stringify(c)); return reply('done safely'); },
    (_, opts) => { calls.push(opts.signal); return pending.promise; }]);
  const task = h.run('');
  await h.wait('Start from');
  h.send(enter);
  await h.wait('Ask a side');
  h.send('first',enter,'failed',enter,'last',enter);
  await h.wait('Steering next');
  slow.resolve(reply('first success'));
  await h.wait('done safely');
  assert.match(h.frame(),/Side request failed/);
  assert.doesNotMatch(h.frame()+calls[0],/private-token|secret failure detail/);
  assert.doesNotMatch(calls[0],/failed/);
  h.send('\x06','safely');
  assert.doesNotMatch(h.frame(),/first success/);
  h.send(escape,'cancel me',enter,'never run',enter);
  await until(() => calls.length === 2, h.frame);
  h.send(cancel);
  await task;
  assert.equal(calls[1].aborted,true);
  pending.resolve(reply('late'));
  const resume = h.run('');
  await h.wait('Resume');
  h.send(down,down,enter);
  await h.wait('(3) first');
  h.send(enter);
  await h.wait('done safely');
  assert.doesNotMatch(h.frame(),/late|cancel me|never run/);
  assert.equal(h.ui.getEditorText(), 'main draft');
  h.send(cancel);
  await resume;
});

test('manual import is previewed, side draft survives, editor races fail closed', async t => {
  const h = await host(t);
  const calls = [];
  h.faux.setResponses(['one','two','three'].map(answer => c => { calls.push(JSON.stringify(c)); return reply(answer); }));
  const task = h.run('initial');
  await h.wait('A: one');
  h.sessions.appendMessage({role:'user',content:'later progress',timestamp:2});
  h.send('question two',enter);
  await h.wait('A: two');
  assert.doesNotMatch(calls[1],/later progress/);
  h.send('draft three','\x1b[20~');
  await h.wait('Import');
  h.sessions.appendMessage({role:'user',content:'after preview',timestamp:3});
  h.send(enter);
  await h.wait('draft three');
  h.send(enter);
  await h.wait('A: three');
  assert.match(calls[2],/later progress/);
  assert.doesNotMatch(calls[2],/after preview/);
  h.send('\x12');
  await h.wait('Latest');
  h.send(down,down,down,enter);
  await h.wait('Load into');
  assert.match(h.frame(), /A: one/);
  assert.doesNotMatch(h.frame(), /later progress/);
  h.send(enter);
  await h.wait('Append');
  h.send(down,enter);
  await h.wait('Discard');
  h.ui.setEditorText('changed while reviewing');
  h.send(down,enter);
  await h.wait('A: three');
  assert.match(h.notices.at(-1),/Draft changed/);
  assert.equal(h.ui.getEditorText(),'changed while reviewing');
  h.send(cancel);
  await task;
});

test('settings follow model availability, preserve unknown fields and reject malformed writes', async t => {
  const h = await host(t);
  t.after(() => rmSync(settings,{force:true}));
  writeFileSync(settings, JSON.stringify({model:'missing/model',other:4}));
  let task = h.run('');
  await h.wait('Settings');
  h.send(down,down,down,enter);
  await h.wait('Remember fixed');
  h.send(down,down,enter);
  await h.wait('changes: false');
  h.send(cancel);
  await task;
  assert.deepEqual(JSON.parse(readFileSync(settings)),{model:'missing/model',other:4,rememberThinkingLevelChanges:false});
  h.faux.setResponses([reply('ok')]);
  task = h.run('q');
  await h.wait('A: ok');
  assert.match(h.notices.at(-1),/unavailable/);
  h.send(cancel);
  await task;
  writeFileSync(settings,'{');
  task = h.run('');
  await h.wait('Settings');
  h.send(down,down,down,enter);
  await h.wait('Remember fixed');
  h.send(down,down,enter);
  await h.wait('changes: true');
  assert.equal(readFileSync(settings,'utf8'),'{');
  h.send(cancel);
  await task;
});

test('session shutdown cancels an in-flight request without touching the parent', async t => {
  const h = await host(t);
  const pending = Promise.withResolvers();
  let signal;
  h.faux.setResponses([(_,opts) => { signal = opts.signal; return pending.promise; }]);
  const task = h.run('question');
  await until(() => signal,h.frame);
  await h.runner.emit({type:'session_shutdown',reason:'reload'});
  await task;
  assert.equal(signal.aborted,true);
  pending.resolve(reply('stale'));
  assert.equal(h.ui.getEditorText(),'main draft');
  assert.equal(h.sessions.getEntries().length,1);
});

test('compatibility workload: non-TUI and no available model leave parent unchanged', async t => {
  const h = await host(t, process.env.BTW_COMPARISON_PACKAGE);
  const before = structuredClone(h.sessions.getEntries());
  h.runner.setUIContext(h.ui, 'rpc');
  await h.run('question');
  assert.match(h.notices.at(-1),/interactive/);
  h.runner.setUIContext(h.ui, 'tui');
  h.runner.bindCore({getThinkingLevel:() => 'low'}, {getModel:() => undefined, getScopedModels:() => []});
  await h.run('question');
  assert.match(h.notices.at(-1),/available.*model/i);
  assert.deepEqual(h.sessions.getEntries(),before);
  assert.equal(h.ui.getEditorText(),'main draft');
  assert.equal(h.faux.state.callCount,0);
});

test('branch endpoint and bounded snapshots omit hidden blocks and incomplete tool batches', async () => {
  const {start,updates} = await import('../src/thread.ts');
  const {fauxToolCall,fauxThinking,fauxText} = await import('@earendil-works/pi-ai');
  const m = SessionManager.inMemory(home);
  const id = m.appendMessage({role:'user',content:'oldest'+'w'.repeat(41000)+'tail',timestamp:1});
  m.appendMessage(reply([fauxThinking('no private reasoning'),fauxText('answer')]));
  const branch = start(m,'off',id);
  assert.match(branch.background,/Earlier context omitted/);
  assert.match(branch.background,/tail$/);
  assert.doesNotMatch(branch.background,/oldest|answer/);
  const current = start(m,'off');
  assert.notEqual(current.route,branch.route);
  assert.doesNotMatch(current.background,/private reasoning/);
  m.appendMessage(reply([fauxToolCall('read',{}, {id:'a'}),fauxToolCall('read',{}, {id:'b'})],{stopReason:'toolUse'}));
  const result = toolCallId => m.appendMessage({role:'toolResult',toolName:'read',toolCallId,
    content:[fauxText('block'+toolCallId+'x'.repeat(8100))],isError:false,timestamp:3});
  result('b');
  assert.match(updates(m,current),/No completed/);
  result('a');
  const snapshot = updates(m,current);
  assert.match(snapshot.text,/Tool call: read/);
  assert.match(snapshot.text,/blockb[\s\S]*blocka/);
  assert.match(snapshot.text,/block truncated/);
  m.appendCompaction('summary',id,20);
  assert.match(updates(m,current),/Main context changed/);
  m.branch(id);
  assert.match(updates(m,current),/Branch changed/);
});

test('pane divider persistence and floating move, resize, maximize and minimize', async t => {
  const {geometry} = await import('../src/layout.ts');
  const {readSettings} = await import('../src/settings.ts');
  const terminal = {columns:100,rows:30};
  const ctx = {ui:{notify:assert.fail}};
  t.after(() => rmSync(settings,{force:true}));
  const pane = geometry(ctx,{layout:'right-pane'},terminal);
  pane.mouse({type:'press',button:'left',x:0});
  pane.mouse({type:'drag',screenX:10});
  pane.mouse({type:'release'});
  assert.equal(pane.options.width,80);
  assert.equal(readSettings().sidePaneRatio,.8);
  terminal.columns = 70;
  assert.equal(pane.options.width,70);
  const window = geometry(ctx,{layout:'floating',keybindings:{moveResizeWindow:'f6',minimizeWindow:'f4'}},terminal);
  window.input('\x1b[17~');
  assert.ok(window.adjusting);
  window.input('\x1b[C');
  window.input('\x1b[1;2C');
  assert.equal(window.options.width,57);
  window.input('\x1b[15~');
  assert.equal(window.options.width,70);
  window.input('\x1bOS');
  assert.equal(window.height,1);
  window.finish();
  assert.deepEqual(readSettings().floatingWindowPosition,{col:8,row:3});
});

test('fresh side routing, empty/error responses and model output sanitization', async t => {
  const h = await host(t);
  const routes = [];
  h.faux.setResponses([reply(''),reply('private failure',{stopReason:'error',errorMessage:'credential'}),
    reply('safe\x1b]0;unsafe\x07 answer')].map(r => (c,o) => {routes.push(o.sessionId);return r;}));
  for (const expected of ['No text','Side request failed','safe answer']) {
    const run = h.run('question');
    await h.wait(expected);
    assert.doesNotMatch(h.frame(),/private failure|credential|unsafe/);
    h.send(escape);
    await run;
  }
  assert.equal(new Set(routes).size,3);
});

test('compatibility workload: floating direct question uses current model without editing or steering', async t => {
  const h = await host(t,process.env.BTW_COMPARISON_PACKAGE);
  writeFileSync(settings, JSON.stringify({layout:'floating'}));
  t.after(() => rmSync(settings,{force:true}));
  const before = structuredClone(h.sessions.getEntries());
  let request;
  h.faux.setResponses([(context,opts,_,model) => {
    request = {context,opts,model};
    return reply('offline answer');
  }]);
  const task = h.run('literal question');
  await h.wait('offline answer');
  assert.equal(request.model.id,'unit');
  assert.equal(request.opts.reasoning,'low');
  assert.notEqual(request.opts.sessionId,h.sessions.getSessionId());
  assert.match(JSON.stringify(request.context),/parent question/);
  assert.match(JSON.stringify(request.context),/literal question/);
  assert.doesNotMatch(JSON.stringify(request.context),/main draft/);
  h.send(cancel);
  await task;
  await until(() => !h.view,h.frame);
  assert.equal(h.ui.getEditorText(),'main draft');
  assert.deepEqual(h.sessions.getEntries(),before);
});

test('selection is cell-based and manual copy keeps highlighted text until viewport changes', async () => {
  const {selection,wrapTranscript} = await import('../src/selection.ts');
  const copied = [];
  const sel = selection(s => copied.push(s));
  const rows = wrapTranscript('A界B\nCD', 10);
  sel.render(rows,s=>s);
  sel.mouse({type:'press',button:'left',x:1,y:1},0);
  sel.mouse({type:'drag',x:0,y:2},0);
  sel.mouse({type:'release'},0);
  assert.deepEqual(copied,['界B\nC']);
  assert.deepEqual(sel.render(rows,s=>'['+s+']'),['A[界B]','[C]D']);
  sel.render(wrapTranscript('new', 10),s=>s);
  assert.equal(sel.text(),'');
});

test('disabling an override preserves other settings and bracketed paste never activates bring', async t => {
  const h = await host(t);
  t.after(() => rmSync(settings,{force:true}));
  const {save} = await import('../src/settings.ts');
  writeFileSync(settings,JSON.stringify({keybindings:{bringToMain:'f3',exit:'f1'}}));
  save({ui:h.ui},{keybindings:{bringToMain:undefined}});
  assert.deepEqual(JSON.parse(readFileSync(settings)),{keybindings:{exit:'f1'}});
  h.faux.setResponses([reply('fine')]);
  const task = h.run('question');
  await h.wait('A: fine');
  h.send('\x1b[200~','\x12','\x1b[201~');
  assert.match(h.frame(),/A: fine/);
  h.send(cancel);
  await task;
});

test('split focus follows width changes and does not steal a paste', async t => {
  const h = await host(t);
  writeFileSync(settings, JSON.stringify({layout:'right-pane',keybindings:{switchPane:'ctrl+y'}}));
  t.after(() => rmSync(settings,{force:true}));
  const main = {render:()=>[], invalidate(){}};
  h.tui.setFocus(main);
  h.tui.terminal.columns = 79;
  h.faux.setResponses([reply('width fixture')]);
  const task = h.run('question');
  await h.wait('width fixture');
  h.tui.terminal.columns = 100;
  h.frame();
  await task;
  const toggle = '\x19';
  h.send(toggle);
  assert.equal(h.tui.getFocusedComponent(),main);
  h.listener('\x1b[200~');
  assert.equal(h.listener(toggle),undefined);
  h.listener('\x1b[201~');
  assert.equal(h.listener(toggle).consume,true);
  assert.equal(h.tui.getFocusedComponent(),h.view);
  h.send(toggle);
  h.tui.terminal.columns = 79;
  h.frame();
  assert.equal(h.tui.getFocusedComponent(),h.view);
  h.send(cancel);
  await until(()=>!h.view,h.frame);
  assert.equal(h.listener,undefined);
});

test('selection preserves real breaks and omitted spaces, including reverse wide-cell drags', async () => {
  const {selection, wrapTranscript} = await import('../src/selection.ts');
  const copied = [];
  const sel = selection(text => copied.push(text));
  const body = 'A界B  wordlong\n\n  fin';
  const rows = wrapTranscript(body, 4);
  sel.render(rows, s => s);
  const drag = (a,b) => {
    sel.mouse({type:'press',button:'left', ...a},0);
    sel.mouse({type:'drag', ...b},0);
    sel.mouse({type:'release'},0);
  };
  drag({x:3,y:rows.length}, {x:2,y:1});
  assert.equal(copied[0],body.slice(1));
  drag({x:0,y:1}, {x:1,y:1});
  assert.equal(copied[1],'A界');
  assert.equal(sel.render(rows, s => '[' + s + ']')[0], '[A界]B');
  sel.mouse({type:'press',button:'left',x:0,y:1},0);
  sel.mouse({type:'drag',x:2,y:1},0);
  sel.render(wrapTranscript(body, 5), s => s);
  sel.mouse({type:'release'},0);
  assert.equal(copied.length, 2);
});

test('search jumps between literal matching rows, wraps and never submits a question', async t => {
  const h = await host(t);
  h.faux.setResponses([reply('first [A.*]\n' + 'middle\n'.repeat(50) + 'last [a.*]')]);
  const task = h.run('search fixture');
  await h.wait('last [a.*]');
  h.send('\x06','[a.*]');
  assert.match(h.frame(), /1\/2 · ↑↓ matches/);
  assert.match(h.frame(), /first \[A\.\*\]/);
  assert.doesNotMatch(h.frame(), /last \[a/);
  h.send(down);
  assert.match(h.frame(), /2\/2/);
  assert.match(h.frame(), /last \[a/);
  h.send(enter);
  assert.match(h.frame(), /first \[A/);
  h.send('\x1b[A');
  assert.match(h.frame(), /last \[a/);
  h.send('x');
  assert.match(h.frame(), /No matches/);
  h.send(escape);
  assert.match(h.frame(), /last \[a/);
  assert.equal(h.ui.getEditorText(), 'main draft');
  h.send(cancel);
  await task;
});

test('reading older rows survives a queued response, then jump returns to latest', async t => {
  const h = await host(t);
  const next = Promise.withResolvers();
  h.faux.setResponses([reply(Array.from({length:80}, (_,i) => 'line ' + i).join('\n')), () => next.promise]);
  const task = h.run('initial');
  await h.wait('line 79');
  h.send('second',enter);
  await h.wait('Waiting for response');
  h.send('\x1b[5~');
  const before = h.frame().split('\n')[1];
  assert.match(before, /line \d+/);
  next.resolve(reply('new answer\n'.repeat(35)));
  await until(() => !h.frame().includes('Working…'), h.frame);
  assert.equal(h.frame().split('\n')[1], before);
  h.send('\x1b[6~','\x1b[6~','\x1b[6~','\x1b[6~');
  assert.match(h.frame(),/new answer/);
  h.send(cancel);
  await task;
});
