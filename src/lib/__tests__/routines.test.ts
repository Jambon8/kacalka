import { describe, expect, it } from 'vitest'
import type { Routine, SetEntry } from '../../types'
import { exerciseOrder, missingFrom } from '../routines'

function set(id: number, exerciseId: number): SetEntry {
  return { id, workoutId: 1, exerciseId, setNumber: 1, reps: 8, weight: 60 }
}

describe('exerciseOrder', () => {
  it('keeps the order the session was actually trained in', () => {
    // Set ids ascend with logging, so first appearance is the order you did them.
    const sets = [set(1, 10), set(2, 10), set(3, 4), set(4, 7), set(5, 4)]
    expect(exerciseOrder(sets)).toEqual([10, 4, 7])
  })

  it('reads the same however the rows arrive', () => {
    // A liveQuery returns index order, not insertion order.
    const shuffled = [set(5, 4), set(1, 10), set(4, 7), set(3, 4), set(2, 10)]
    expect(exerciseOrder(shuffled)).toEqual([10, 4, 7])
  })

  it('has nothing to say about an empty session', () => {
    expect(exerciseOrder([])).toEqual([])
  })
})

describe('missingFrom', () => {
  const push: Routine = { id: 1, name: 'Push', exerciseIds: [1, 2, 3] }

  it('adds the whole day to an empty session', () => {
    expect(missingFrom(push, [])).toEqual([1, 2, 3])
  })

  it('adds only what is not already open, in the routine’s order', () => {
    // Applying a routine on top of a session you have started must not duplicate
    // the bench press you already logged two sets of.
    expect(missingFrom(push, [2])).toEqual([1, 3])
  })

  it('adds nothing the second time, so a double tap is harmless', () => {
    expect(missingFrom(push, [1, 2, 3])).toEqual([])
  })
})
