import { describe, expect, it } from 'vitest'

import { resolveCronJobName, summarizeCronPromptTitle } from './job-title'

describe('cron job title summary', () => {
  it('keeps a manually entered name', () => {
    expect(resolveCronJobName('  自定义名称  ', '总结我未读的 Slack 话题', '0 9 * * *')).toBe('自定义名称')
  })

  it('summarizes a daily unread message prompt as a morning briefing', () => {
    expect(summarizeCronPromptTitle('总结我未读的 Slack 话题，并把前 5 条邮件发给我', '0 9 * * *')).toBe(
      '晨间简报'
    )
  })

  it('summarizes an operational monitoring prompt', () => {
    expect(resolveCronJobName('', '每天检查生产接口健康状态，异常时通知我', '0 9 * * *')).toBe('生产接口健康状态检查')
  })

  it('summarizes an English prompt', () => {
    expect(resolveCronJobName('', 'Send me a weekly summary of open GitHub pull requests', '0 9 * * 1')).toBe(
      'Weekly Open GitHub Pull'
    )
  })

  it('falls back for blank prompts', () => {
    expect(resolveCronJobName('', '')).toBe('定时任务')
  })
})
