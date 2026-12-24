'use client'

import { Switch as BaseSwitch } from '@base-ui/react/switch'
import { styled } from '@yak/react'
import { useCallback } from 'react'

import * as Hooks from '@effect/atom-react/Hooks'

import { activityMetricAtom } from '../atoms/activityMetricAtom.ts'

export const ActivityMetricSwitch = () => {
  const [activityMetric, setActivityMetric] = Hooks.useAtom(activityMetricAtom)
  const isCharacterCountSelected = activityMetric === 'characters'
  const handleActivityMetricSwitchCheckedChange = useCallback(
    (checked: boolean) =>
      setActivityMetric(checked ? 'characters' : 'messages'),
    [setActivityMetric],
  )

  return (
    <ActivityMetricSwitchPositioner>
      <ActivityMetricSwitchRow>
        <ActivityMetricOptionLabel $isSelected={!isCharacterCountSelected}>
          Messages
        </ActivityMetricOptionLabel>
        <StyledBaseSwitchRoot
          aria-label="Activity counted by the grid: message count or typed character count"
          checked={isCharacterCountSelected}
          onCheckedChange={handleActivityMetricSwitchCheckedChange}
        >
          <StyledBaseSwitchThumb />
        </StyledBaseSwitchRoot>
        <ActivityMetricOptionLabel $isSelected={isCharacterCountSelected}>
          Characters
        </ActivityMetricOptionLabel>
      </ActivityMetricSwitchRow>
      <ActivityMetricSwitchHint>
        {isCharacterCountSelected
          ? 'greener = more characters typed that hour'
          : 'greener = more messages sent that hour'}
      </ActivityMetricSwitchHint>
    </ActivityMetricSwitchPositioner>
  )
}

const ActivityMetricSwitchPositioner = styled.div`
  position: absolute;
  left: 20px;
  top: 50%;
  transform: translateY(-50%);
  z-index: 2;
`

const ActivityMetricSwitchRow = styled.div`
  display: flex;
  align-items: center;
  gap: 10px;
`

const ActivityMetricOptionLabel = styled.span<{ $isSelected: boolean }>`
  font-size: 13px;
  letter-spacing: 0.02em;
  color: ${({ $isSelected }) =>
    $isSelected ? 'var(--foreground)' : 'var(--foreground-muted)'};
  font-weight: ${({ $isSelected }) => ($isSelected ? 700 : 400)};
  transition: color 160ms ease;
`

const ActivityMetricSwitchHint = styled.p`
  margin-top: 10px;
  max-width: 180px;
  font-size: 11px;
  line-height: 1.45;
  color: var(--foreground-muted);
`

const StyledBaseSwitchRoot = styled(BaseSwitch.Root)`
  box-sizing: border-box;
  display: flex;
  align-items: center;
  width: 52px;
  height: 28px;
  padding: 3px;
  margin: 0;
  border: 1px solid var(--switch-border-color);
  border-radius: 999px;
  background-color: var(--empty-cell-color);
  cursor: pointer;
  user-select: none;
  transition:
    background-color 160ms ease,
    border-color 160ms ease;
  justify-content: flex-start;

  &[data-checked] {
    background-color: var(--activity-green-strong);
    border-color: var(--activity-green-strong);
    justify-content: flex-end;
  }

  &:focus-visible {
    outline: 2px solid var(--activity-green-strong);
    outline-offset: 2px;
  }
`

const StyledBaseSwitchThumb = styled(BaseSwitch.Thumb)`
  width: 20px;
  height: 20px;
  border-radius: 999px;
  background-color: var(--foreground);
  box-shadow: 0 1px 4px rgb(0 0 0 / 45%);
  transition: transform 160ms ease;
`
