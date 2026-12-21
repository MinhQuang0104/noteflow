import { mount } from '@vue/test-utils'
import { expect, test } from 'vitest'

import ChallengeDoneBadge from '../ChallengeDoneBadge.vue'

const badge = (challengeId: string, name: string) =>
  mount(ChallengeDoneBadge, { props: { challengeId, name } })

test('shows the upper-case first letter of the trimmed challenge name', () => {
  expect(badge('c1', 'đọc sách').text()).toBe('Đ')
  expect(badge('c1', '   chạy bộ').text()).toBe('C')
  expect(badge('c1', 'Thiền').text()).toBe('T')
})

test('the same challenge ID always gets the same colour from a fixed palette', () => {
  const colourOf = (id: string) => badge(id, 'Đọc sách').classes().filter((name) => name.startsWith('bg-'))
  expect(colourOf('challenge-1')).toEqual(colourOf('challenge-1'))
  // The colour follows the ID, not the name.
  expect(badge('challenge-1', 'A').classes()).toEqual(badge('challenge-1', 'B').classes())
  const seen = new Set(Array.from({ length: 40 }, (_, index) => colourOf('id-' + index).join(' ')))
  expect(seen.size).toBeGreaterThan(1)
  expect(seen.size).toBeLessThanOrEqual(8)
})

test('the name is shown on hover and the badge is neither focusable nor the only carrier of the name', () => {
  const wrapper = badge('c1', 'Đọc sách')
  expect(wrapper.attributes('title')).toBe('Đọc sách')
  // Decoration: the name reaches assistive technology through the cell's accessible name.
  expect(wrapper.attributes('aria-hidden')).toBe('true')
  expect(wrapper.attributes('tabindex')).toBeUndefined()
  expect(wrapper.element.tagName).toBe('SPAN')
  expect(wrapper.find('button, a, input, [tabindex]').exists()).toBe(false)
})
