import type { Difficulty, Pose, QuestState, Rank, XpLine } from './gate';
import type { T3 } from '@devvit/web/shared';

/** Error body for every failed /api call. */
export type ErrorResponse = { status: 'error'; message: string };

export type PlayerSummary = {
  username: string;
  streak: number;
  best: number;
  clears: number;
  xp: number;
  level: number;
  /** XP into the current level, 0 to 99. */
  levelProgress: number;
  lastRank: Rank | '';
};

export type GateResult = {
  day: string;
  gateNumber: number;
  /** Seconds from your first move to the clear, measured by the server. */
  seconds: number;
  hints: number;
  rank: Rank;
  xpGained: number;
  xp: XpLine[];
  quests: QuestState[];
  /** Today's gate counts for XP, streaks and the leaderboard. Older gates are practice. */
  practice: boolean;
  /** 1-based place on the gate's leaderboard, or null for practice clears. */
  position: number | null;
  players: number;
};

export type CommunityStats = {
  /** People who opened the gate and made a move. */
  players: number;
  clears: number;
  averageSeconds: number | null;
};

export type InitResponse = {
  /** The day this post's gate belongs to. */
  day: string;
  /** Today's UTC day, which may be later than `day` on an older post. */
  today: string;
  gateNumber: number;
  difficulty: Difficulty;
  loggedIn: boolean;
  player: PlayerSummary | null;
  result: GateResult | null;
  /** When you made your first move on this gate, in server time. */
  startedAt: number | null;
  hintsUsed: number;
  serverNow: number;
  community: CommunityStats;
  /** Today's gate post, for older posts that link to it. */
  todayPostId: T3 | null;
  remindersOn: boolean;
  /** You already commented your result on this gate. */
  commented: boolean;
  subredditName: string;
};

export type StartRequest = { day: string };
export type StartResponse = { startedAt: number; serverNow: number };

export type HintRequest = { day: string };
export type HintResponse = { hintsUsed: number };

export type ClearRequest = { day: string; pose: Pose; seconds: number };
export type ClearResponse = { result: GateResult; player: PlayerSummary | null };

export type BoardEntry = {
  position: number;
  username: string;
  /** Seconds including hint penalties, for the daily board. */
  seconds?: number;
  rank?: Rank;
  /** Best streak, for the streak board. */
  streak?: number;
  isYou: boolean;
};

export type LeaderboardResponse = {
  day: string;
  gateNumber: number;
  daily: BoardEntry[];
  dailyYou: BoardEntry | null;
  players: number;
  streaks: BoardEntry[];
  streaksYou: BoardEntry | null;
};

export type ArmyEntry = { day: string; gateNumber: number; rank: Rank; seconds: number };
export type ArmyResponse = { entries: ArmyEntry[] };

export type CommentResponse = { status: 'ok'; text: string };

export type RemindersRequest = { on: boolean };
export type RemindersResponse = { remindersOn: boolean };

/** Data carried by a shared link, so a friend sees the time to beat. */
export type ChallengeData = { by: string; day: string; seconds: number; rank: Rank };
