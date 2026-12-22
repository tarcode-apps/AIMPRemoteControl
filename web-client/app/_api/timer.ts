import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useOptimisticMutation } from './helpers/optimistic';
import { request } from './helpers/request';
import type { SetTimerRequest, TimerState } from './types';

export const timerKeys = {
    all: ['timer'] as const,
};

// Read with the permission only: without it the player refuses. What was read
// while the device had it is not shown once it is taken away: a query that is
// turned off keeps its data.
export function useTimer(enabled: boolean) {
    const { data, error } = useQuery({
        queryKey: timerKeys.all,
        queryFn: ({ signal }) => request<TimerState>('GET', '/timer', { signal }),
        enabled,
    });
    return enabled ? { data, error } : { data: undefined, error: null };
}

// The answer is the new state; the `timer` event brings the same a moment later.
export function useSetTimer() {
    const client = useQueryClient();
    return useMutation({
        mutationFn: (body: SetTimerRequest) => request<TimerState>('PUT', '/timer', { body }),
        onSuccess: state => client.setQueryData(timerKeys.all, state),
    });
}

export function useCancelTimer() {
    return useOptimisticMutation<TimerState, void>(
        timerKeys.all,
        () => request<unknown>('DELETE', '/timer'),
        state => ({ ...state, timer: null }),
    );
}
