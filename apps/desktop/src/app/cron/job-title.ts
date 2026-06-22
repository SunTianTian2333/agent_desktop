const DEFAULT_TITLE = '定时任务'
const MAX_TITLE_LENGTH = 32

const ENGLISH_STOP_WORDS = new Set([
  'a',
  'about',
  'all',
  'an',
  'and',
  'at',
  'by',
  'for',
  'from',
  'in',
  'me',
  'my',
  'of',
  'on',
  'please',
  'send',
  'show',
  'summarize',
  'summary',
  'tell',
  'the',
  'to',
  'with'
])

function compactWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function clipTitle(value: string): string {
  const cleaned = compactWhitespace(value)
    .replace(/^[,，。；;:：、\-\s]+/, '')
    .replace(/[,，。；;:：、\-\s]+$/, '')

  return cleaned.length > MAX_TITLE_LENGTH ? cleaned.slice(0, MAX_TITLE_LENGTH) : cleaned
}

function stripPromptNoise(prompt: string): string {
  return compactWhitespace(
    prompt
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/[`"'“”‘’]/g, '')
      .replace(/https?:\/\/\S+/gi, ' ')
  )
}

function includesAny(value: string, words: readonly string[]): boolean {
  return words.some(word => value.includes(word))
}

function schedulePeriod(schedule?: string): 'daily' | 'hourly' | 'monthly' | 'weekly' | null {
  const parts = schedule?.trim().replace(/\s+/g, ' ').split(' ')

  if (!parts || parts.length !== 5) {
    return null
  }

  const [, hour, dayOfMonth, month, dayOfWeek] = parts

  if (dayOfMonth === '*' && month === '*' && dayOfWeek === '*' && hour !== '*') {
    return 'daily'
  }

  if (dayOfMonth === '*' && month === '*' && dayOfWeek !== '*' && hour !== '*') {
    return 'weekly'
  }

  if (dayOfMonth !== '*' && month === '*' && dayOfWeek === '*' && hour !== '*') {
    return 'monthly'
  }

  if (hour === '*' && dayOfMonth === '*' && month === '*' && dayOfWeek === '*') {
    return 'hourly'
  }

  return null
}

function titleFromChinesePrompt(prompt: string, schedule?: string): string {
  const lower = prompt.toLowerCase()
  const period = schedulePeriod(schedule)
  const briefingLike = includesAny(lower, ['briefing', 'slack', '邮件', '话题', '新闻', '消息', '未读', '简报'])

  if (briefingLike && (period === 'daily' || includesAny(prompt, ['早', '晨', '上午', '每日', '每天']))) {
    return '晨间简报'
  }

  if (briefingLike) {
    return '消息简报'
  }

  const compacted = prompt.replace(/\s+/g, '')

  const reportMatch = compacted.match(/([\u3400-\u9fffA-Za-z0-9]+?)(日报|周报|月报|简报)/u)

  if (reportMatch) {
    return clipTitle(reportMatch[0])
  }

  const actionFirstMatch = compacted.match(
    /(?:请|帮我|帮忙|定时|每天|每日|每周|每月|每小时|自动)?(检查|监控|查询|统计|汇总|总结)([\u3400-\u9fffA-Za-z0-9]{2,12})/u
  )

  if (actionFirstMatch?.[1] && actionFirstMatch[2]) {
    return clipTitle(`${actionFirstMatch[2]}${actionFirstMatch[1]}`)
  }

  const actionLastMatch = compacted.match(/([\u3400-\u9fffA-Za-z0-9]{2,12})(检查|监控|查询|统计|汇总|总结)/u)

  if (actionLastMatch) {
    return clipTitle(actionLastMatch[0])
  }

  const reminderMatch = compacted.match(
    /(?:请|帮我|帮忙|定时|每天|每日|每周|每月|每小时|自动)?提醒([\u3400-\u9fffA-Za-z0-9]{2,12})/u
  )

  if (reminderMatch?.[1]) {
    return clipTitle(`${reminderMatch[1]}提醒`)
  }

  const fallback = compacted
    .replace(/^(请|帮我|帮忙|定时|每天|每日|每周|每月|每小时|自动)/u, '')
    .split(/[，。；;、,.!?！？]/u)[0]
    .replace(/^(把|将|给我|我|需要|请)/u, '')

  return clipTitle(fallback.slice(0, 12)) || DEFAULT_TITLE
}

function titleCaseWord(value: string): string {
  if (!value) {
    return value
  }

  return `${value[0].toUpperCase()}${value.slice(1)}`
}

function titleFromEnglishPrompt(prompt: string): string {
  const normalized = prompt
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .map(word => word.trim())
    .filter(Boolean)

  const important = normalized.filter(word => !ENGLISH_STOP_WORDS.has(word.toLowerCase())).slice(0, 4)
  const title = important.map(titleCaseWord).join(' ')

  return clipTitle(title) || DEFAULT_TITLE
}

export function summarizeCronPromptTitle(prompt: string, schedule?: string): string {
  const cleaned = stripPromptNoise(prompt)

  if (!cleaned) {
    return DEFAULT_TITLE
  }

  if (/[\u3400-\u9fff]/u.test(cleaned)) {
    return titleFromChinesePrompt(cleaned, schedule)
  }

  return titleFromEnglishPrompt(cleaned)
}

export function resolveCronJobName(name: string, prompt: string, schedule?: string): string {
  return clipTitle(name) || summarizeCronPromptTitle(prompt, schedule)
}
