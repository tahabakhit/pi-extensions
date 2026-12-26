import type { ExtensionContext } from '@earendil-works/pi-coding-agent'
import { Type, type Static } from 'typebox'

const line = (maxLength: number) => Type.String({ minLength: 1, maxLength, pattern: '\\S' })

export const questionnaire = Type.Object({
  questions: Type.Array(Type.Object({
    header: line(12),
    id: Type.String({ pattern: '^[a-z][a-z0-9_]{0,63}$' }),
    question: line(500),
    options: Type.Array(Type.Object({
      label: line(80),
      description: line(300)
    }), { minItems: 2, maxItems: 4 })
  }), { minItems: 1, maxItems: 3 })
})

// Never interpolate model-supplied terminal controls into native dialogs.
export function display(text: string) {
  return text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '')
}

export async function ask(ctx: ExtensionContext, { questions }: Static<typeof questionnaire>, signal?: AbortSignal) {
  if (!ctx.hasUI) throw new Error('No dialog UI. Ask the user in plain text and stop.')
  if (new Set(questions.map(q => q.id)).size !== questions.length) throw new Error('Use distinct question IDs.')
  const answers: { id: string, answer: string, note?: string }[] = []
  const options = { signal }
  const input = async (title: string) => {
    const value = await ctx.ui.input(title, undefined, options)
    if (value && value.length > 4000) throw new Error('Answer or note exceeds 4,000 characters.')
    return value
  }
  for (const q of questions) {
    const choices = q.options.map((o, i) => display(`${i + 1}. ${o.label} — ${o.description}`).replace(/[\n\t]/g, ' '))
    const title = display(`${q.header}: ${q.question}`)
    const pick = await ctx.ui.select(title, [...choices, 'Other…', 'Choose with a note…'], options)
    if (!pick || signal?.aborted) return
    const withNote = pick === 'Choose with a note…'
    const chosen = withNote ? await ctx.ui.select(title, choices, options) : pick
    if (!chosen || signal?.aborted) return
    const answer = chosen === 'Other…' ? await input(title) : q.options[choices.indexOf(chosen)]?.label
    if (!answer?.trim() || signal?.aborted) return
    const note = withNote ? await input('Optional note') : undefined
    if ((withNote && note === undefined) || signal?.aborted) return
    answers.push({ id: q.id, answer, note })
  }
  if (answers.length > 1 && !await ctx.ui.confirm('Submit answers?', display(answers.map(
    a => a.id + ': ' + a.answer + (a.note ? ' — ' + a.note : '')
  ).join('\n')), options)) return
  return answers
}
