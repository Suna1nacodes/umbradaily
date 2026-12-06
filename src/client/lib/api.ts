import type {
  ArmyResponse,
  ClearRequest,
  ClearResponse,
  CommentResponse,
  HintResponse,
  InitResponse,
  LeaderboardResponse,
  RemindersResponse,
  StartResponse,
} from '../../shared/api';

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const OFFLINE = 'Unable to reach the game. Check your connection and try again.';

async function request<T>(path: string, body?: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : null,
    });
  } catch {
    throw new ApiError(0, OFFLINE);
  }
  const text = await response.text().catch(() => '');
  if (!response.ok) {
    let message = OFFLINE;
    try {
      const error: unknown = JSON.parse(text);
      if (typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string') {
        message = error.message;
      }
    } catch {
      // Some failures have no JSON body
    }
    throw new ApiError(response.status, message);
  }
  try {
    const data: T = JSON.parse(text);
    return data;
  } catch {
    throw new ApiError(response.status, OFFLINE);
  }
}

export const api = {
  init: () => request<InitResponse>('/api/init'),
  start: (day: string) => request<StartResponse>('/api/start', { day }),
  hint: (day: string) => request<HintResponse>('/api/hint', { day }),
  clear: (body: ClearRequest) => request<ClearResponse>('/api/clear', body),
  leaderboard: () => request<LeaderboardResponse>('/api/leaderboard'),
  army: () => request<ArmyResponse>('/api/army'),
  comment: () => request<CommentResponse>('/api/comment', {}),
  reminders: (on: boolean) => request<RemindersResponse>('/api/reminders', { on }),
  join: () => request<{ status: 'ok' }>('/api/join', {}),
};
