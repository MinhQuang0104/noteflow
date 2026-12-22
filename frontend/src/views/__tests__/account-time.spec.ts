import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { beforeEach, expect, test, vi } from 'vitest'

import * as challengesApi from '../../api/challenges'
import { useAccountStore } from '../../stores/account'
import AccountSettingsView from '../AccountSettingsView.vue'
import TodayView from '../TodayView.vue'

beforeEach(() => {
  setActivePinia(createPinia())
  vi.restoreAllMocks()
})

function seedContext(): void {
  const account = useAccountStore()
  account.context = {
    timezone: 'Asia/Ho_Chi_Minh',
    account_date: '2026-09-21',
    week: { start_date: '2026-09-21', end_date: '2026-09-27' },
    account_revision: 1,
    data_epoch: 1,
    write_state: 'open',
  }
  account.status = 'ready'
}

test('Today renders the canonical account date and Monday to Sunday week verbatim', () => {
  seedContext()
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.spyOn(challengesApi, 'getChallenges').mockResolvedValue({ challenges: [] })

  const wrapper = mount(TodayView, {
    global: {
      plugins: [[VueQueryPlugin, { queryClient }]],
      stubs: { RouterLink: true },
    },
  })

  expect(wrapper.text()).toContain('2026-09-21')
  expect(wrapper.text()).toContain('2026-09-21 – 2026-09-27')
})

test('Settings exposes the approved timezone as read-only text', () => {
  seedContext()

  const wrapper = mount(AccountSettingsView)

  expect(wrapper.text()).toContain('Asia/Ho_Chi_Minh')
  // The only input is the backup import file chooser; the timezone has no input or select.
  expect(wrapper.findAll('input').map((input) => input.attributes('type'))).toEqual(['file'])
  expect(wrapper.find('select').exists()).toBe(false)
  // The only button is the backup export; the timezone itself has none.
  expect(wrapper.findAll('button').map((button) => button.text())).toEqual(['Xuất bản sao lưu'])
})

test('Settings shows the backup section beside the timezone', () => {
  seedContext()

  const wrapper = mount(AccountSettingsView)

  expect(wrapper.text()).toContain('Sao lưu dữ liệu')
  expect(wrapper.text()).toContain('Asia/Ho_Chi_Minh')
  expect(wrapper.get('#backup-export-btn').text()).toBe('Xuất bản sao lưu')
  expect(wrapper.text()).toContain('Nhập bản sao lưu')
  expect(wrapper.get('#backup-import-file').attributes('type')).toBe('file')
})
