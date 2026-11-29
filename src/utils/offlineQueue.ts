import { GitStatusSummary } from '../types/song';

export interface PendingPushQueueSummary {
  uncommittedFilesCount: number;
  unpushedCommitsCount: number;
  totalPendingCount: number;
  hasPendingPush: boolean;
}

export function computePendingPushQueue(
  gitStatus: Pick<GitStatusSummary, 'modified' | 'created' | 'deleted' | 'isClean'>,
  unpushedCommitsCount: number
): PendingPushQueueSummary {
  const uncommittedFilesCount = gitStatus.isClean
    ? 0
    : gitStatus.modified.length + gitStatus.created.length + gitStatus.deleted.length;
  const safeUnpushed = Math.max(0, Number.isFinite(unpushedCommitsCount) ? unpushedCommitsCount : 0);
  const totalPendingCount = uncommittedFilesCount + safeUnpushed;

  return {
    uncommittedFilesCount,
    unpushedCommitsCount: safeUnpushed,
    totalPendingCount,
    hasPendingPush: totalPendingCount > 0
  };
}
