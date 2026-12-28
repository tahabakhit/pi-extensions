import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const home = mkdtempSync(fileURLToPath(new URL('./.home-', import.meta.url)))
after(() => rmSync(home, { recursive: true, force: true }))
const reference = process.env.PLAN_REFERENCE
const candidate = reference || fileURLToPath(new URL('.', import.meta.url))
process.env = { PATH: process.env.PATH, HOME: home, PI_CODING_AGENT_DIR: join(home, 'agent'),
  OPENAI_API_KEY: 'offline', PI_OFFLINE: '1', TMPDIR: home }
process.chdir(home)
mkdirSync(process.env.PI_CODING_AGENT_DIR)
writeFileSync(join(process.env.PI_CODING_AGENT_DIR, 'pi-plan-mode.json'), JSON.stringify({
  defaultPlanTools: ['read','grep','find','ls','codemode','bash']
}))
const { createAgentSession, createCodemodeExtension, DefaultResourceLoader, SessionManager, SettingsManager } =
  await import('@earendil-works/pi-coding-agent')
const { createAssistantMessageEventStream, getCurrentSystemPrompt, getCurrentTools } = await import('@earendil-works/pi-ai')
const { getModel } = await import('@earendil-works/pi-ai/compat')
const model = getModel('openai', 'gpt-4o')

async function host(t, manager = SessionManager.inMemory(home), extras = [], ui = true, extensions = []) {
  const resourceLoader = new DefaultResourceLoader({
    cwd: home, agentDir: process.env.PI_CODING_AGENT_DIR, additionalExtensionPaths: [candidate, 'builtin:codemode', ...extensions],
    extensionFactories: [{ name:'codemode', builtin:true, factory:createCodemodeExtension({ mode: 'only' }) }, ...extras]
  })
  await resourceLoader.reload()
  const settingsManager = SettingsManager.inMemory({ defaultTools: ['+codemode','+grep','+find','+ls'] })
  const { session } = await createAgentSession({ cwd: home, resourceLoader, model,
    settingsManager, sessionManager: manager })
  t.after(() => session.dispose())
  const requests = [], pending = [], dialogs = [], replies = [], notifications = []
  let id = 0
  session.agent.streamFunction = (_, context) => {
    requests.push(context)
    const stream = createAssistantMessageEventStream()
    const call = pending.shift()
    const stopReason = call ? 'toolUse' : 'stop'
    const message = { role:'assistant', content:call ? [{type:'toolCall', id:'call'+(++id), ...call}]
      : [{type:'text',text:'done'}], api:model.api, provider:model.provider, model:model.id,
      usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,
        cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}}, stopReason, timestamp:Date.now() }
    stream.push({ type:'start', partial:message })
    stream.push({ type:'done', reason:stopReason, message })
    stream.end()
    return stream
  }
  const dialog = async (...args) => {
    dialogs.push(args)
    const answer = replies.shift()
    return typeof answer === 'function' ? answer(...args) : answer
  }
  await session.bindExtensions({ mode:ui ? 'rpc' : 'print', uiContext:ui ? {
    notify: s => notifications.push(s), select:dialog, input:dialog, confirm:dialog,
    setStatus(){}, setWidget(){}, setEditorText(){}, editor:dialog
  } : undefined, onError: e => { console.error(e); assert.fail(e.error) } })
  const runner = session.extensionRunner
  const ctx = runner.createCommandContext()
  const command = args => runner.getCommand('plan').handler(args, ctx)
  async function call(name, args) {
    pending.push({ name, arguments: args })
    await session.prompt('fixture')
    return session.messages.filter(m=>m.role==='toolResult').at(-1)
  }
  const nested = code => call('codemode', { code })
  async function settle() {
    await new Promise(resolve => setImmediate(resolve))
    await ctx.waitForIdle()
  }
  const snapshot = () => manager.getBranch().filter(e=>e.customType==='tahabakhit:plan:v1').at(-1)?.data
  return { session, runner, ctx, command, call, nested, settle, snapshot, requests, dialogs, replies, notifications }
}

const owned = reference ? test.skip : test
const plan = '# Change format\n\nCheck the fixture.'
const complete = 'plan_mode_complete'
const question = 'plan_mode_question'
const questions = [{ id:'format', header:'Format', question:'Which format?',
  options:[{label:'Plain',description:'No styles'},{label:'Rich',description:'Use styles'}] }]
const proposed = { path:'forbidden', content:'blocked' }

test('comparison: real nested inspection, denied nested mutation, no premature handoff, exit', async t => {
  const h = await host(t)
  const original = h.session.getActiveToolNames()
  await h.command('start')
  const listed = await h.nested('return await tools.ls({})')
  assert.equal(listed.nestedCalls?.calls[0].status, 'ok', JSON.stringify(listed.content))
  const blocked = await h.nested('return await tools.write(' + JSON.stringify(proposed) + ')')
  assert.equal(blocked.nestedCalls?.calls[0].status, 'error')
  assert.equal(existsSync('forbidden'), false)
  await h.command('implement')
  assert.ok((await h.call('write', proposed)).isError)
  await h.command('exit')
  assert.deepEqual(h.session.getActiveToolNames(), original)
  assert.ok((await h.call(complete, { plan })).isError)
  assert.equal((await h.call('write', {path:'normal',content:'allowed'})).isError, false)
  assert.equal(readFileSync('normal','utf8'), 'allowed')
})

test('comparison: completion, stay, save, exclusive export, off', async t => {
  const h = await host(t)
  await h.command('start')
  const result = await h.call(complete, { plan })
  assert.equal(result.isError, false, JSON.stringify(result.content))
  assert.ok(h.dialogs.length)
  await h.command('save')
  await h.command('export exported.md')
  assert.equal(readFileSync('exported.md','utf8').trim(), plan)
  await h.command('off')
})

owned('inactive helpers, strict prompt, direct and nested gates, mixed script, branch-local resume', async t => {
  const manager = SessionManager.create(home, join(home,'sessions'))
  const h = await host(t, manager)
  assert.ok((await h.call(question, {questions})).isError)
  await h.command('start')
  const active = manager.getLeafId()
  for (const [name,args] of [['bash',{command:'touch forbidden'}],['edit',{path:'normal',edits:[{oldText:'allowed',newText:'no'}]}],['write',proposed]]) {
    assert.ok((await h.call(name,args)).isError)
  }
  const messages = h.requests.at(-1).messages
  const prompt = getCurrentSystemPrompt(messages)
  assert.match(prompt, /\/plan mode is active/)
  assert.match(prompt, /plan_mode_question/)
  assert.match(prompt, /plan_mode_complete/)
  assert.ok(getCurrentTools(messages).some(t => t.name==='codemode'))
  const mixed = await h.nested('await Promise.allSettled([tools.ls({}),tools.bash({command:"touch forbidden"}),tools.write({path:"forbidden",content:"x"})])')
  assert.deepEqual(mixed.nestedCalls.calls.map(c=>c.status).sort(), ['error','error','ok'])
  const done = await h.nested('return await tools.plan_mode_complete({plan:"nested plan"})')
  assert.equal(done.nestedCalls.calls[0].status,'ok')
  assert.equal(h.snapshot().phase,'ready')
  assert.equal((await h.runner.emitToolCall({type:'tool_call',toolName:'write',input:proposed,toolCallId:'later'})).block,true)
  assert.equal(existsSync('forbidden'),false)
  manager.appendCompaction('compressed', null, 100)
  const restored = await host(t, SessionManager.open(manager.getSessionFile()))
  await restored.command('show')
  assert.equal(restored.notifications.at(-1),'nested plan')
  await restored.command('save')
  await restored.command('start')
  assert.equal(restored.snapshot().phase,'saved')
  await restored.command('off')
  const branch = restored.ctx.sessionManager
  branch.branch(active)
  await restored.runner.emit({type:'session_tree',newLeafId:active})
  assert.ok((await restored.call('write',proposed)).isError)
  assert.equal(restored.snapshot().phase,'active')
})

owned('questionnaire presets, notes, custom answer, validation, cancellation, discussion', async t => {
  const h = await host(t)
  await h.command('start')
  const first = (_,options)=>options[0]
  h.replies.push('Choose with a note…',first,'test note','Other…','Custom',true)
  const answer = await h.call(question,{ questions:[...questions,{...questions[0],id:'second'}] })
  assert.deepEqual(JSON.parse(answer.content[0].text), [
    {id:'format',answer:'Plain',note:'test note'}, {id:'second',answer:'Custom'}
  ])
  assert.ok((await h.call(question,{questions:[]})).isError)
  const cancelled = await h.call(question,{questions})
  assert.match(cancelled.content[0].text,/cancelled/)
  h.replies.push('Free discussion')
  await h.command('')
  assert.ok((await h.call(question,{questions})).isError)
  const before = h.dialogs.length
  await h.call(complete,{plan})
  assert.equal(h.dialogs.length,before)
  await h.session.prompt('change direction')
  assert.equal(h.snapshot().phase,'active')
  assert.equal(h.snapshot().plan,undefined)
})

owned('invalid completion, export conflict, saved approval and retained implementation', async t => {
  const h = await host(t)
  await h.command('start')
  for (const invalid of ['  ', 'x'.repeat(50001)]) assert.ok((await h.call(complete,{plan:invalid})).isError)
  await h.call(complete,{plan})
  writeFileSync('exists.md','original')
  await h.command('export exists.md')
  assert.equal(readFileSync('exists.md','utf8'),'original')
  assert.equal(h.snapshot().phase,'ready')
  await h.command('save')
  h.replies.push('keep')
  await h.command('settings')
  await h.command('implement')
  await h.settle()
  assert.equal(h.snapshot().phase,'implementing')
  assert.match(JSON.stringify(h.requests.at(-1)), /User-approved implementation plan/)
  assert.equal((await h.call('write',{path:'approved',content:'ok'})).isError,false)
  await h.command('exit')
  assert.equal(h.snapshot().phase,'off')
})

owned('interactive prompt, one finalize retry, approval from the automatic menu', async t => {
  const h = await host(t)
  await h.command('start a migration')
  await h.settle()
  assert.equal(h.requests.length,1)
  await h.command('finalize')
  await h.settle()
  assert.equal(h.requests.length,3)
  h.replies.push('Implement here')
  await h.call(complete,{plan})
  await h.settle()
  assert.equal(h.snapshot().phase,'off')
  assert.equal(h.session.messages.at(-2).content[0].text,'Implement this approved plan:\n\n'+plan)
})

owned('frozen inspector policy rejects overrides, custom deferred calls and tool changes', async t => {
  const { Type } = await import('typebox')
  let executed = false
  const extra = pi => {
    for (const name of ['read','remote']) pi.registerTool({name,label:name,description:name,
      parameters:Type.Object({}), exposure:name==='remote'?'deferred':'direct',
      async execute(){ executed=true; return {content:[],details:{}} }
    })
  }
  const h = await host(t,undefined,[extra])
  h.replies.push('Disable ls','Start')
  await h.command('tools')
  assert.ok((await h.call('read',{})).isError)
  for (const code of ['return await tools.remote({})','return await tools.ls({})']) {
    const result = await h.nested(code)
    assert.equal(result.nestedCalls.calls[0].status,'error')
  }
  assert.equal(executed,false)
})

owned('print: no dialogs or implementation; explicit save and export work', async t => {
  const h = await host(t,undefined,[],false)
  await assert.rejects(h.command(''),/TUI or RPC/)
  await h.command('start')
  assert.ok((await h.call(question,{questions})).isError)
  await h.call(complete,{plan})
  await assert.rejects(h.command('edit'),/TUI or RPC/)
  await assert.rejects(h.command('implement'),/TUI or RPC/)
  await h.command('export print.md')
  assert.equal(readFileSync('print.md','utf8'),plan)
  assert.equal(h.snapshot().phase,'off')
})

owned('save and exit suppress both nested and direct submissions in future requests', async t => {
  const h = await host(t)
  for (const route of ['save','exit']) {
    await h.command('start')
    if (route === 'save') await h.nested('return await tools.plan_mode_complete({plan:"unique nested"})')
    else await h.call(complete, {plan:'unique direct'})
    await h.command(route)
    await h.session.prompt('next')
    assert.doesNotMatch(JSON.stringify(h.requests.at(-1)),/unique nested|unique direct/)
    assert.doesNotMatch(getCurrentSystemPrompt(h.requests.at(-1).messages),/\/plan mode is active/)
    await h.command('exit')
  }
})

owned('workflow mutex, busy guard, cancellation and first-run retention', async t => {
  let locked = true
  const h = await host(t,undefined,[pi => {
    pi.events.on('workflow:mutex:v1', claim => { if (locked) claim.busy = true })
  }])
  await h.command('start')
  assert.equal(h.snapshot(),undefined)
  locked = false
  await h.command('tools')
  assert.equal(h.snapshot(),undefined)
  await h.command('start')
  h.replies.push(async () => {
    await h.command('exit')
    assert.equal(h.snapshot().phase,'active')
  })
  await h.call(question,{questions})
  assert.match(h.notifications.at(-1),/busy/)
  await h.call(complete,{plan})
  h.replies.push('clear-after-first-run')
  await h.command('settings')
  await h.command('implement')
  await h.settle()
  assert.match(JSON.stringify(h.requests.at(-1)), /User-approved implementation plan/)
  assert.equal(h.snapshot().phase,'off')
})

owned('fresh handoff transfers only approved plan; cancelled handoff keeps source', async t => {
  const h = await host(t)
  await h.command('start')
  await h.call(complete,{plan})
  const sent = []
  let cancel = true
  const route = () => h.runner.getCommand('plan').handler('', {
    ...h.ctx,
    newSession:async options => {
      if (cancel) return {cancelled:true}
      await options.setup(SessionManager.inMemory(home))
      await options.withSession({sendUserMessage:async text => sent.push(text)})
      return {cancelled:false}
    }
  })
  h.replies.push('Start fresh and implement','Start fresh and implement')
  await route()
  assert.equal(sent.length,0)
  assert.equal(h.snapshot().phase,'ready')
  cancel = false
  await route()
  assert.deepEqual(sent,['Implement this approved plan:\n\n'+plan])
})

owned('cancelled approval, failed auth and revision invalidate stale decisions', async t => {
  const h = await host(t)
  await h.command('start')
  await h.call(complete,{plan})
  const noAuth = { getApiKeyAndHeaders:async () => ({ok:false,error:'offline'}) }
  await h.runner.getCommand('plan').handler('implement',{...h.ctx, modelRegistry:noAuth})
  assert.equal(h.snapshot().phase,'ready')
  h.replies.push('Revise…', 'different verification')
  await h.command('')
  await h.settle()
  assert.equal(h.snapshot().phase,'active')
  await h.command('implement')
  assert.equal(h.notifications.at(-1),'No completed plan.')
  assert.ok((await h.call('write',proposed)).isError)
})

owned('Codemode still cannot write after submitting within the same script', async t => {
  const h = await host(t)
  await h.command('start')
  const result = await h.nested('await tools.plan_mode_complete({plan:"mixed secret"}); await tools.write({path:"forbidden",content:"no"})')
  assert.deepEqual(result.nestedCalls.calls.map(c=>c.status),['ok','error'])
  assert.equal(h.snapshot().phase,'ready')
  assert.equal(existsSync('forbidden'),false)
  await h.command('off')
  await h.session.prompt('new work')
  assert.doesNotMatch(JSON.stringify(h.requests.at(-1)), /mixed secret/)
})

owned('human edit stays locked, survives resume and implements only the saved revision', async t => {
  const manager = SessionManager.create(home, join(home,'sessions'))
  const h = await host(t, manager)
  const edited = '# Revised scope\n\n  Keep indentation.\n'
  await h.command('start')
  await h.call(complete, {plan:'original proposal'})
  const count = h.requests.length
  h.replies.push('Edit proposal…', (_title, prefill) => {
    assert.equal(prefill, 'original proposal')
    return edited
  })
  await h.command('')
  assert.equal(h.snapshot().phase,'ready')
  assert.equal(h.snapshot().plan,edited)
  assert.equal(h.requests.length,count)
  assert.equal((await h.runner.emitToolCall({type:'tool_call',toolName:'write',input:proposed,toolCallId:'locked'})).block,true)
  await h.command('save')
  const restored = await host(t,SessionManager.open(manager.getSessionFile()))
  restored.replies.push(edited + 'Verify.')
  await restored.command('edit')
  assert.equal(restored.snapshot().phase,'saved')
  assert.equal(restored.requests.length,0)
  await restored.command('export reviewed.md')
  assert.equal(readFileSync('reviewed.md','utf8'),edited + 'Verify.')
  await restored.command('implement')
  await restored.settle()
  assert.equal(restored.requests.length,1)
  assert.doesNotMatch(JSON.stringify(restored.requests[0]),/original proposal/)
  assert.equal(restored.session.messages.at(-2).content[0].text,'Implement this approved plan:\n\n'+edited+'Verify.')
})

owned('cancelled, blank, oversized, unsafe and stale edits never replace a proposal', async t => {
  const h = await host(t)
  await h.command('start')
  await h.call(complete,{plan})
  for (const edit of [undefined, '   ', 'x'.repeat(50001), 'hidden\x1b[2J']) {
    h.replies.push(edit)
    await h.command('edit')
    assert.equal(h.snapshot().plan,plan)
  }
  h.replies.push(async () => {
    await h.runner.emit({type:'session_tree',newLeafId:h.ctx.sessionManager.getLeafId()})
    return 'stale'
  })
  await h.command('edit')
  assert.equal(h.snapshot().plan,plan)
  assert.match(h.notifications.at(-1),/plan changed/)
  assert.equal(h.requests.length,1)
})

owned('follow-up uses edited draft, not superseded nested text, and exit drops it', async t => {
  const h = await host(t)
  await h.command('start')
  await h.nested('return await tools.plan_mode_complete({plan:"retired version"})')
  h.replies.push('human revision')
  await h.command('edit')
  await h.session.prompt('What is missing?')
  assert.equal(h.snapshot().phase,'active')
  const request = JSON.stringify(h.requests.at(-1))
  assert.match(request,/human revision/)
  assert.doesNotMatch(request,/retired version/)
  await h.command('implement')
  assert.equal(h.notifications.at(-1),'No completed plan.')
  await h.command('exit')
  await h.session.prompt('next')
  assert.doesNotMatch(JSON.stringify(h.requests.at(-1)),/human revision|retired version/)
})

owned('passive progress and Roam stay locked in Plan; only a confirmed saved plan starts Goal', async t => {
  const manager = SessionManager.inMemory(home)
  const goal = fileURLToPath(new URL('../goal', import.meta.url))
  const { register } = await import('../../pi-roam-agents/src/index.js')
  const roam = pi => register(pi, async ({ action }) => {
    assert.equal(action, 'ping')
    return { plugin: 'tahabakhit.workers', version: 1 }
  })
  const h = await host(t, manager, [roam], true, [goal])
  const start = () => h.runner.getCommand('goal').handler('--from-plan', h.ctx)
  await h.command('start')
  for (const code of ['return await tools.update_progress({steps:[]})', 'return await tools.roam__list({})']) {
    const result = await h.nested(code)
    assert.equal(result.nestedCalls.calls[0].status, 'error')
    assert.match(JSON.stringify(result), /Read-only \/plan/)
  }
  await h.call(complete, { plan })
  const count = h.requests.length
  await start()
  assert.equal(h.snapshot().phase, 'ready')
  await h.command('save')
  h.replies.push(false, true)
  await start()
  assert.equal(h.requests.length, count)
  await start()
  await h.settle()
  const state = manager.getBranch().findLast(e => e.customType === 'pi-goal:v1')?.data
  assert.equal(state?.objective, 'Implement and verify this plan:\n\n' + plan)
  assert.equal(state?.status, 'paused')
  assert.equal(h.snapshot().phase, 'saved')
})
