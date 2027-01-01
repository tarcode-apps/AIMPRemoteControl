import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useOptimisticMutation } from './helpers/optimistic';
import { request } from './helpers/request';
import type { SetTimerRequest, TimerState } from './types';

export const timerKeys = {
    all: ['timer'] as const,
};

// The moments of a timer are told by the computer's clock, which need not be
// this device's: by how long is left they are moved to the clock they are
// counted down by here.
function byOwnClock(state: TimerState): TimerState {
    const timer = state.timer;
    if (timer?.remaining === undefined || timer.expiresAt === undefined || timer.setAt === undefined) return state;
    const ahead = Date.now() + timer.remaining - timer.expiresAt;
    return { ...state, timer: { ...timer, expiresAt: timer.expiresAt + ahead, setAt: timer.setAt + ahead } };
}

// Read with the permission only: without it the player refuses. What was read
// while the device had it is not shown once it is taken away: a query that is
// turned off keeps its data.
export function useTimer(enabled: boolean) {
    const { data, error } = useQuery({
        queryKey: timerKeys.all,
        queryFn: async ({ signal }) => byOwnClock(await request<TimerState>('GET', '/timer', { signal })),
        enabled,
    });
    return enabled ? { data, error } : { data: undefined, error: null };
}

// The answer is the new state; the `timer` event has it asked for again a moment later.
export function useSetTimer() {
    const client = useQueryClient();
    return useMutation({
        mutationFn: (body: SetTimerRequest) => request<TimerState>('PUT', '/timer', { body }),
        onSuccess: state => client.setQueryData(timerKeys.all, byOwnClock(state)),
    });
}

export function useCancelTimer() {
    return useOptimisticMutation<TimerState, void>(
        timerKeys.all,
        () => request<unknown>('DELETE', '/timer'),
        state => ({ ...state, timer: null }),
    );
}
