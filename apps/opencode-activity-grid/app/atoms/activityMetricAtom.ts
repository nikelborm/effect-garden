import * as Atom from 'effect/reactivity/Atom'

import type { ActivityMetric } from '../domain/activityGrid.ts'

const initialActivityMetric: ActivityMetric = 'messages'

export const activityMetricAtom = Atom.make<ActivityMetric>(
  initialActivityMetric,
)
