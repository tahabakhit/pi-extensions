import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { getAgentDir, type ExtensionAPI, type ExtensionCommandContext, type ExtensionContext } from '@earendil-works/pi-coding-agent'
import { Type } from 'typebox'
import { ask, display, questionnaire } from './questions.ts'

const key = 'tahabakhit:plan:v1'
const question = 'plan_mode_question'
const complete = 'plan_mode_complete'
const submission = Type.Object({ plan: Type.String({ minLength: 1, maxLength: 50000, pattern: '\\S' }) })
const inspection = ['read', 'grep', 'find', 'ls', 'codemode']
const finalize = 'Finish the plan now with plan_mode_complete, or ask one remaining material question.'
const mutex = 'workflow:mutex:v1'
const group = 'agent-workflow'

type Level = ReturnType<ExtensionAPI['getThinkingLevel']>
type Retention = 'clear-on-start' | 'clear-after-first-run' | 'keep'
type State = {
  phase: 'off' | 'active' | 'ready' | 'saved' | 'implementing'
  plan?: string
  draft?: string
  submissionId?: string
  discussion?: boolean
  tools?: string[]
  previous?: Level
  level?: Level
  retention?: Retention
}
const planning = (s: State) => s.phase === 'active' || s.phase === 'ready'
const off: State = { phase: 'off' }
const validPlan = (s: unknown): s is string => typeof s === 'string' && !!s.trim() && s.length <= 50000

function settings(ctx: ExtensionContext) {
  const defaults = { tools: inspection, discussion: false, level: undefined as Level | undefined,
    path: 'PLAN.md', retention: 'clear-on-start' as Retention }
  try {
    const raw = JSON.parse(readFileSync(join(getAgentDir(), 'pi-plan-mode.json'), 'utf8'))
    if (Array.isArray(raw.defaultPlanTools)) {
      defaults.tools = inspection.filter(name => raw.defaultPlanTools.includes(name))
    }
    if (['off', 'minimal', 'low', 'medium', 'high', 'xhigh'].includes(raw.thinkingLevel)) {
      defaults.level = raw.thinkingLevel
    }
    if (['keep', 'clear-after-first-run'].includes(raw.implementationPlanRetention)) {
      defaults.retention = raw.implementationPlanRetention
    }
    defaults.discussion = raw.rememberInteractionMode !== false && raw.lastInteractionMode === 'discussion'
    if (typeof raw.defaultPlanExportPath === 'string' && raw.defaultPlanExportPath.trim()) {
      defaults.path = raw.defaultPlanExportPath
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') ctx.ui.notify('Cannot read Plan settings; using defaults.', 'warning')
  }
  return defaults
}

export default function plan(pi: ExtensionAPI) {
  let state = off
  let session: object | undefined
  let conflict = false
  let review = false
  let retry = false
  let asking: AbortController | undefined
  let dialog = false
  let preferences: ReturnType<typeof settings>

  function status(ctx: ExtensionContext) {
    const label = conflict ? 'locked' : state.phase === 'active' && state.discussion ? 'discussion' : state.phase
    ctx.ui.setStatus('plan', state.phase === 'off' ? undefined : 'plan ' + label)
    if (ctx.mode === 'tui') ctx.ui.setWidget('plan', planning(state)
      ? ['Read-only plan · ' + (state.discussion ? 'Discussion' : 'Questions') + ' · Ctrl+Shift+S · /plan']
      : undefined)
  }

  // All transitions replace the snapshot. Dialogs check object identity before committing.
  function change(ctx: ExtensionContext, next: State, persist = true) {
    if (persist) pi.appendEntry(key, next)
    const before = state
    state = next
    review = retry = false
    if (!planning(next)) conflict = false
    if (planning(before) && !planning(next) && before.previous) pi.setThinkingLevel(before.previous)
    if (planning(next) && next.level && (!planning(before) || !persist)) pi.setThinkingLevel(next.level)
    status(ctx)
  }

  // A retained implementation still supplies instructions, even though it
  // no longer restricts tools. It must not overlap another objective.
  const owner = Symbol('plan')
  pi.events.on(mutex, payload => {
    const claim = payload as { session?: object, group?: string, busy?: boolean, owner?: symbol }
    if (session && claim?.session === session && claim.group === group && claim.owner !== owner && (planning(state) || state.phase === 'implementing')) claim.busy = true
  })

  function occupied(ctx: ExtensionContext) {
    const claim = { session: ctx.sessionManager, group, owner, busy: false }
    pi.events.emit(mutex, claim)
    return claim.busy
  }

  function restore(ctx: ExtensionContext) {
    asking?.abort()
    session = undefined
    const entry = ctx.sessionManager.getBranch().reverse().find(e => e.type === 'custom' && e.customType === key)
    let next = entry?.type === 'custom' ? entry.data as State : off
    if (!next || !['off','active','ready','saved','implementing'].includes(next.phase) ||
        (next.phase !== 'off' && next.phase !== 'active' && !validPlan(next.plan)) ||
        (next.draft !== undefined && (next.phase !== 'active' || !validPlan(next.draft))) ||
        (planning(next) && !Array.isArray(next.tools))) {
      next = { phase:'active', tools:[] }
      ctx.ui.notify('Invalid Plan snapshot. Inspection disabled; use /plan exit.', 'warning')
    }
    conflict = planning(next) && occupied(ctx)
    session = ctx.sessionManager
    change(ctx, { ...next }, false)
    if (conflict) ctx.ui.notify('Workflow conflict. Tools locked until /plan exit or reload.', 'warning')
  }

  pi.on('session_start', (_, ctx) => {
    preferences = settings(ctx)
    restore(ctx)
  })
  pi.on('session_tree', (_, ctx) => restore(ctx))
  pi.on('session_shutdown', () => {
    session = undefined
    asking?.abort()
    state = off
    retry = review = false
  })

  // Check effective registrations, not just active names: nested calls can reach
  // deferred/inactive tools and extensions can replace a built-in by name.
  function available(name: string) {
    const tool = pi.getAllTools().find(t => t.name === name)
    if (!tool || !['direct','model-only','codemode','deferred'].includes(tool.exposure)) return false
    if (!pi.getActiveTools().includes(name) && !['codemode', 'deferred'].includes(tool.exposure)) return false
    if (name === question) return tool.parameters === questionnaire
    if (name === complete) return tool.parameters === submission
    return inspection.includes(name) && tool.sourceInfo.path === 'builtin:' + name
  }

  pi.on('tool_call', event => {
    const name = event.toolName
    const helper = name === question || name === complete
    if (!planning(state) && !helper) return
    if (state.phase !== 'active' || conflict) {
      return { block:true, reason:'Not collecting a plan. Use /plan to review or start.', terminate:planning(state) }
    }
    if (helper && name === question && state.discussion) return { block:true, reason:'Ask in plain text.' }
    if ((helper || state.tools?.includes(name)) && available(name)) return
    return { block:true, reason:'Read-only /plan: ' + name + ' is not allowed. Use native inspection tools.' }
  })
  pi.on('user_bash', () => {
    if (planning(state)) return { result:{ output:'Read-only /plan: shell disabled.', exitCode:1, cancelled:false, truncated:false } }
  })

  // Completion results and their paired assistant calls can carry the entire
  // proposal (including as code). Keep the transcript on disk, but don't replay
  // abandoned/saved proposals as instructions after leaving the workflow.
  pi.on('context', event => {
    const removed = new Set<string>()
    for (const m of event.messages) {
      if (m.role !== 'toolResult') continue
      if (planning(state) && m.toolCallId === state.submissionId) continue
      if ((m.toolName === complete && !m.isError) || m.nestedCalls?.calls.some(c => c.name === complete && c.status === 'ok')) {
        removed.add(m.toolCallId)
      }
    }
    // An edited proposal has no matching tool result. Project it only while
    // revising, before the user's follow-up, never as implementation authority.
    const draft = state.phase === 'active' ? state.draft : undefined
    if (!removed.size && !draft) return
    for (const m of event.messages) {
      if (m.role === 'assistant') {
        for (const call of m.content) {
          if (call.type === 'toolCall' && removed.has(call.id)) {
            call.arguments = call.name === 'codemode' ? { code:'return' } : { plan:'[closed]' }
          }
        }
      } else if (m.role === 'toolResult' && removed.has(m.toolCallId)) {
        m.content = [{type:'text',text:'Planning workflow closed.'}]
        delete m.details
        delete m.nestedCalls
      }
    }
    if (draft) {
      const messages = [...event.messages]
      const lastUser = messages.findLastIndex(m => m.role === 'user')
      messages.splice(lastUser < 0 ? messages.length : lastUser, 0, {
        role:'custom', customType:'pi-plan:draft', display:false, timestamp:Date.now(),
        content:'Unapproved proposal for revision only:\n\n' + draft
      })
      return { messages }
    }
    return { messages:event.messages }
  })

  function revise(ctx: ExtensionContext) {
    const draft = state.submissionId ? undefined : state.plan
    change(ctx, { ...state, phase:'active', plan:undefined, draft })
  }

  pi.on('before_agent_start', (event, ctx) => {
    if (state.phase === 'ready' && event.messageType === 'user' && !conflict) {
      revise(ctx)
    }
    const sections = event.systemPromptOptions.sections
    if (state.phase === 'ready' || conflict) {
      sections.pi_plan = 'Read-only /plan is paused. Wait for user review. Do not use tools or implement.'
    } else if (planning(state)) {
      sections.pi_plan = [
        '/plan mode is active. Read-only: inspect, do not implement, delegate or modify files.',
        'Permitted inspection: ' + (state.tools?.join(', ') || 'none') + '. Nested calls have the same limits.',
        state.discussion ? 'Ask material questions in plain text.' : 'Resolve material decisions with plan_mode_question.',
        'When ready call plan_mode_complete alone with the entire Markdown plan: goal, changes, verification, risks and assumptions.',
        'Stop for human review. Only the user can approve via /plan.'
      ].join('\n')
    } else if (state.phase === 'implementing') {
      sections.pi_plan = 'User-approved implementation plan:\n' + state.plan
    }
  })

  function checkActive() {
    if (state.phase !== 'active' || conflict || asking) throw new Error('Plan is not awaiting a submission.')
  }

  pi.registerTool({
    name:question, label:'Plan questions', parameters:questionnaire, executionMode:'sequential',
    description:'Only during active /plan questionnaires. Ask 1–3 material decisions with distinct IDs and 2–4 options each.',
    async execute(_, args, signal, _update, ctx) {
      checkActive()
      if (state.discussion) throw new Error('Ask in plain text.')
      const prior = state
      asking = new AbortController()
      const cancel = signal ? AbortSignal.any([signal, asking.signal]) : asking.signal
      retry = false
      try {
        cancel.throwIfAborted()
        const answers = await ask(ctx, args, cancel)
        if (!answers || cancel.aborted || prior !== state) {
          return { content:[{type:'text', text:'Questions cancelled. Wait for user input.'}], details:{}, terminate:true }
        }
        return { content:[{type:'text', text:JSON.stringify(answers)}], details:{answers} }
      } finally { asking = undefined }
    }
  })
  pi.registerTool({
    name:complete, label:'Submit plan', parameters:submission, executionMode:'sequential',
    description:'Only during active /plan. Submit the complete Markdown plan alone for human review, not implementation.',
    async execute(id, { plan }, signal, _update, ctx) {
      checkActive()
      signal?.throwIfAborted()
      if (!validPlan(plan)) throw new Error('Supply a nonblank plan of at most 50,000 characters.')
      // Pi identifies nested calls as <parent>/<number>.
      const submissionId = id.replace(/\/\d+$/, '')
      change(ctx, { ...state, phase:'ready', plan, submissionId, draft:undefined })
      review = !state.discussion
      return { content:[{type:'text', text:display(plan) + '\n\nAwaiting review: /plan'}], details:{}, terminate:true }
    }
  })

  function toggle(ctx: ExtensionContext) {
    if (!planning(state) || conflict || (!asking && !ctx.isIdle())) return
    asking?.abort()
    change(ctx, { ...state, discussion:!state.discussion })
    preferences.discussion = !!state.discussion
  }
  pi.registerShortcut('ctrl+shift+s', { description:'Switch Plan interaction mode', handler:async ctx => toggle(ctx) })

  function start(ctx: ExtensionContext, tools: string[] = preferences.tools) {
    if (planning(state) || state.phase === 'saved') throw new Error('Review or clear the existing plan first.')
    if (occupied(ctx)) throw new Error('Another workflow is active.')
    if (!available(question) || !available(complete)) throw new Error('Enable both plan_mode tools before starting.')
    change(ctx, { phase:'active', tools:tools.filter(available), discussion:preferences.discussion,
      level:preferences.level, previous:preferences.level ? pi.getThinkingLevel() : undefined })
  }

  function idle(ctx: ExtensionContext, prior: State) {
    if (!session || prior !== state || !ctx.isIdle() || ctx.hasPendingMessages()) {
      throw new Error('Session busy or plan changed. Retry /plan when idle.')
    }
  }

  async function run(args: string, ctx: ExtensionContext, command?: ExtensionCommandContext) {
    const prior = state
    idle(ctx, prior)
    const choose = async (title: string, options: string[]) => {
      if (!ctx.hasUI) throw new Error('Plan dialogs require TUI or RPC.')
      const choice = await ctx.ui.select(title, options)
      idle(ctx, prior)
      return choice
    }
    const input = async (title: string, hint?: string) => {
      const result = await ctx.ui.input(title, hint)
      idle(ctx, prior)
      return result?.trim()
    }
    const active = planning(prior)
    const ready = prior.phase === 'ready'
    const stored = prior.plan
    let route = args
    let fresh = false
    if (!route) {
      const choices = ['Stay']
      if (stored) choices.push('Show', 'Export…')
      if (ready || prior.phase === 'saved') {
        choices.push('Edit proposal…', 'Implement here')
        if (command) choices.push('Start fresh and implement')
      }
      if (ready) choices.push('Save for later', 'Revise…')
      if (active) choices.push(prior.discussion ? 'Enable questions' : 'Free discussion')
      if (prior.phase === 'active') choices.push('Finalize')
      if (!active && prior.phase !== 'saved') choices.push('Start planning', 'Choose tools…')
      choices.push('Settings')
      if (prior.phase !== 'off') choices.push('Exit and discard')
      if (stored) ctx.ui.notify(display(stored), 'info')
      const action = await choose('Plan: ' + prior.phase, choices)
      switch (action) {
        case 'Edit proposal…': route = 'edit'; break
        case 'Implement here': route = 'implement'; break
        case 'Start fresh and implement': route = 'implement'; fresh = true; break
        case 'Enable questions': case 'Free discussion': return toggle(ctx)
        case 'Show': route = 'show'; break
        case 'Export…': {
          const dest = await input('New Markdown file', preferences.path)
          if (!dest) return
          route = 'export ' + dest
          break
        }
        case 'Revise…': {
          const feedback = await input('What should change?')
          if (!feedback) return
          route = 'Revise the plan: ' + feedback
          break
        }
        case 'Save for later': route = 'save'; break
        case 'Exit and discard': route = 'exit'; break
        case 'Start planning': route = 'start'; break
        case 'Choose tools…': route = 'tools'; break
        case 'Finalize': route = 'finalize'; break
        case 'Settings': route = 'settings'; break
        default: return
      }
    }
    if (route === 'exit' || route === 'off') {
      if (prior.phase !== 'off') change(ctx, off)
      return
    }
    if (conflict) throw new Error('Workflow conflict. Use /plan exit or reload.')
    if (route === 'edit') {
      if (!stored || (!ready && prior.phase !== 'saved')) throw new Error('Edit a ready or saved plan.')
      if (!ctx.hasUI) throw new Error('Editing requires TUI or RPC.')
      const edited = await ctx.ui.editor('Edit proposal · submit to update, not approve', display(stored))
      idle(ctx, prior)
      if (edited === undefined || edited === stored) return
      if (!validPlan(edited) || display(edited) !== edited)
        throw new Error('Use nonblank Markdown without terminal controls, up to 50,000 characters.')
      change(ctx, { ...prior, plan:edited, submissionId:undefined })
      ctx.ui.notify('Proposal updated, not approved. Use /plan to review.', 'info')
      return
    }
    if (route === 'settings') {
      const picked = await choose('Implementation retention (session only)', ['clear-on-start','clear-after-first-run','keep'])
      if (picked) preferences.retention = picked as Retention
      return
    }
    if (route === 'tools') {
      if (active || prior.phase === 'saved') throw new Error('Tool policy locked.')
      const selected = new Set(preferences.tools)
      const availableTools = inspection.filter(available)
      for (;;) {
        const rows = availableTools.map(n => (selected.has(n) ? 'Disable ' : 'Enable ') + n)
        const pick = await choose('Plan inspection tools', ['Start', ...rows])
        if (!pick) return
        if (pick === 'Start') return start(ctx, [...selected])
        const name = availableTools[rows.indexOf(pick)]
        if (selected.has(name)) selected.delete(name)
        else selected.add(name)
      }
    }
    if (route === 'start') return start(ctx)
    if (route === 'finalize') {
      if (!active) throw new Error('Start /plan first.')
      if (ready) revise(ctx)
      retry = !prior.discussion
      pi.sendUserMessage(finalize)
      return
    }
    if (['show','save','implement'].includes(route) || /^export(?:\s|$)/.test(route)) {
      if (!stored) throw new Error('No completed plan.')
      if (route === 'save') {
        if (!ready) throw new Error('Only a ready plan can be saved.')
        return change(ctx, { phase:'saved', plan:stored })
      }
      if (route.startsWith('export')) {
        const path = (route.slice(6).trim() || preferences.path).replace(/^@/, '')
        const target = resolve(ctx.cwd, path.startsWith('~/') ? join(homedir(), path.slice(2)) : path)
        mkdirSync(dirname(target), { recursive:true })
        writeFileSync(target, stored, { flag:'wx', mode:0o600 })
        if (ready) change(ctx, off)
        ctx.ui.notify('Exported ' + target, 'info')
        return
      }
      if (!ctx.hasUI) throw new Error('Show and implementation require TUI or RPC.')
      if (route === 'show') return ctx.ui.notify(display(stored), 'info')
      if (!ready && prior.phase !== 'saved') throw new Error('Already implementing.')
      if (!ctx.model || !(await ctx.modelRegistry.getApiKeyAndHeaders(ctx.model)).ok) {
        throw new Error('Configure a model and authentication first.')
      }
      idle(ctx, prior)
      if (occupied(ctx)) throw new Error('Another workflow is active.')
      const retention = preferences.retention
      const next: State = retention === 'clear-on-start' ? off : { phase:'implementing', plan:stored, retention }
      const prompt = 'Implement this approved plan:\n\n' + stored
      const kickoff = next === off ? prompt : 'Implement the approved plan in the system instructions.'
      if (fresh && command) {
        await command.newSession({
          parentSession:ctx.sessionManager.getSessionFile(),
          setup:async manager => { if (next !== off) manager.appendCustomEntry(key, next) },
          withSession:async dest => {
            try { await dest.sendUserMessage(kickoff) }
            catch (error) { dest.ui.setEditorText(prompt); throw error }
          }
        })
      } else {
        change(ctx, next)
        pi.sendUserMessage(kickoff)
      }
      return
    }
    if (!active) start(ctx)
    else if (ready) revise(ctx)
    pi.sendUserMessage(route)
  }

  async function dispatch(args: string, ctx: ExtensionContext, command?: ExtensionCommandContext) {
    if (dialog) return ctx.ui.notify('A Plan dialog is open.', 'warning')
    dialog = true
    try { await run(args, ctx, command) }
    catch (error) {
      if (!ctx.hasUI) throw error
      ctx.ui.notify(error instanceof Error ? error.message : String(error), 'error')
    } finally { dialog = false }
  }

  pi.registerCommand('plan', {
    description:'Plan read-only: start, tools, show, edit, finalize, save, implement, export, settings, exit, or a prompt',
    handler:async (args, ctx) => dispatch(args.trim(), ctx, ctx)
  })
  pi.on('agent_end', event => {
    const last = event.messages.findLast(m => m.role === 'assistant')
    if (last?.role === 'assistant' && last.stopReason !== 'stop') retry = false
  })
  pi.on('agent_settled', async (event, ctx) => {
    if (state.phase === 'implementing' && state.retention === 'clear-after-first-run') change(ctx, off)
    const shouldReview = review
    const shouldRetry = retry
    review = retry = false
    if (event.aborted || ctx.hasPendingMessages()) return
    if (shouldReview && state.phase === 'ready' && ctx.hasUI) await dispatch('', ctx)
    if (shouldRetry && state.phase === 'active') pi.sendUserMessage(finalize + ' Use the structured tools, not prose.')
  })
  return () => state.phase
}
