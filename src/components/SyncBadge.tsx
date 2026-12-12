/**
 * 同步状态徽标（顶栏右侧）。
 * ---------------------------------------------------------------
 * 对应「同步队列可视化」要求：待同步条目数 + 手动重试入口。
 *
 * 四种可见状态：
 * | 状态 | 文案 | 点击行为 |
 * |---|---|---|
 * | 有冲突 | `N 条冲突` | 不可点（需人工决策，重试只会用旧版本号再撞一次） |
 * | 有已放弃重试的条目 | `N 条待重试` | 重置并重试 |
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

  if (syncing && pending === 0) {
    return (
      <span className="app-header__badge" aria-live="polite">
        同步中…
      </span>
    );
  }

  if (conflicts > 0) {
    return (
      <span
        className="app-header__badge app-header__badge--warn"
        title={last_error ?? '这些变更与服务端版本冲突，需要人工确认后处理'}
        aria-label={`${conflicts} 条变更存在冲突，需要人工处理`}
      >
        {conflicts} 条冲突
      </span>
    );
  }

  if (failed > 0) {
    return (
      <button
        type="button"
        className="app-header__badge app-header__badge--warn"
        onClick={() => {
          void retry();
        }}
        title={last_error ?? '部分变更多次重试仍失败，点击重试'}
        aria-label={`${failed} 条变更待重试`}
      >
        {failed} 条待重试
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
