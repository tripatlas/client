/**
 * 同步状态徽标（顶栏右侧）。
 * ---------------------------------------------------------------
 * 对应「同步队列可视化」要求：待同步条目数 + 手动重试入口。
 *
 * 四种可见状态：
 * | 状态 | 文案 | 点击行为 |
 * |---|---|---|
 * | 有冲突 / 已放弃重试 | `N 条待处理` | 重置并重试 |
 * | 有待同步 | `待同步 N` | 立刻 flush |
 * | 正在推送 | `同步中…` | 无（禁用） |
 * | 一切干净 | 不渲染 | — |
 *
 * 【为什么不显示「已同步」绿标】干净状态在顶栏占位却零信息量，
 * 反而挤掉标题；出问题时才出现，符合「异常可见、常态安静」。
 */
import { useSyncStatus } from '../sync/useSyncStatus';

/** 同步徽标。 */
export function SyncBadge(): JSX.Element | null {
  const { enabled, pending, conflicts, failed, syncing, last_error, retry } = useSyncStatus();

  if (!enabled) return null;

  const needAttention = conflicts + failed;

  if (syncing && pending === 0) {
    return (
      <span className="app-header__badge" aria-live="polite">
        同步中…
      </span>
    );
  }

  if (needAttention > 0) {
    return (
      <button
        type="button"
        className="app-header__badge app-header__badge--warn"
        onClick={() => {
          void retry();
        }}
        title={last_error ?? '部分变更未能同步，点击重试'}
        aria-label={`${needAttention} 条变更待处理，点击重试`}
      >
        {needAttention} 条待处理
      </button>
    );
  }

  if (pending > 0) {
    return (
      <button
        type="button"
        className="app-header__badge app-header__badge--pending"
        onClick={() => {
          void retry();
        }}
        title={last_error ?? '有变更等待上传'}
        aria-label={`${pending} 条变更待同步，点击立即同步`}
      >
        待同步 {pending}
      </button>
    );
  }

  return null;
}
