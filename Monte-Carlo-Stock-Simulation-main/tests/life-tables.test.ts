import { describe, expect, it } from 'vitest'
import { lifeExpectancyFactor } from '../src/data/life-tables'

describe('IRS Publication 590-B lifetime factors', () => {
  it.each([[72, 27.4], [75, 24.6], [80, 20.2], [90, 12.2]])(
    'returns Uniform Lifetime factor %s = %s',
    (age, expected) => expect(lifeExpectancyFactor(age, 'uniform')).toBe(expected),
  )

  it('uses the final published factor for ages beyond the table', () => {
    expect(lifeExpectancyFactor(150, 'uniform')).toBe(2.0)
    expect(lifeExpectancyFactor(150, 'single')).toBe(1.0)
  })

  it('returns verified Single Life factors from Publication 590-B', () => {
    expect(lifeExpectancyFactor(30, 'single')).toBe(55.3)
    expect(lifeExpectancyFactor(57, 'single')).toBe(29.8)
    expect(lifeExpectancyFactor(70, 'single')).toBe(18.8)
    expect(lifeExpectancyFactor(95, 'single')).toBe(4.0)
  })
})
