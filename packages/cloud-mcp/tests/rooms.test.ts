import { describe, expect, test } from 'bun:test'

import { editedSince } from '#cloud-mcp/rooms'

describe('editedSince', () => {
  test('a client that counted more edits, or a new one, means the room was edited', () => {
    const before = new Map([['1', 3]])
    expect(editedSince(before, new Map([['1', 3]]))).toBe(false)
    expect(editedSince(before, new Map([['1', 4]]))).toBe(true)
    expect(
      editedSince(
        before,
        new Map([
          ['1', 3],
          ['2', 1]
        ])
      )
    ).toBe(true)
  })

  test('a room that started over holds no edits', () => {
    expect(editedSince(new Map([['1', 3]]), new Map())).toBe(false)
  })
})
