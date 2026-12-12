/**
 * 本地数据合并卡片（计划列表页顶部）。
 * ---------------------------------------------------------------
 * 只在**远端模式**且本地仍有未处理账单时出现。流程：
 *
 * 1. 选目标计划（默认第一个）；
 * 2. 确认成员映射（按展示名预填，可改）—— 本地成员 id 在服务端不存在，
 *    不映射就会被服务端过滤成「无参与者」而整笔失败；
 * 3. 勾选要合并的账单；
 * 4. 合并 → 入队 → 立刻 flush；失败的条目留在同步队列里继续重试。
 *
 * 【为什么必须让用户确认映射】自动按名字匹配只是**猜测**。映射错了
 * 会把账记到别人头上，且合并后不可回滚（服务端已落库）。宁可多一步确认。
 */
import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { formatCents } from '@tripatlas/shared/money';

import { getRepository } from '../data/repository';
import { queryClient } from '../state/queryClient';
import { useSessionStore } from '../state/sessionStore';
import { useConnection } from '../state/useConnection';
import { getAppSyncEngine } from '../sync';
import {
  listLocalMembers,
  listMergeCandidates,
  mergeLocalExpenses,
  skipLocalExpenses,
  suggestMemberMapping,
} from '../sync/merge';

/** 本地数据合并卡片。 */
export function LocalDataMerge(): JSX.Element | null {
  const connection = useConnection();
  const userId = useSessionStore((state) => state.user?.id ?? null);

  const [open, setOpen] = useState(false);
  const [targetPlanId, setTargetPlanId] = useState('');
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [merging, setMerging] = useState(false);

  const enabled = connection.mode === 'remote' && userId !== null;

  const candidatesQuery = useQuery({
    queryKey: ['local-merge-candidates'],
    queryFn: () => listMergeCandidates(),
    enabled,
  });
  const localMembersQuery = useQuery({
    queryKey: ['local-members'],
    queryFn: () => listLocalMembers(),
    enabled,
  });
  const plansQuery = useQuery({
    queryKey: ['plans'],
    queryFn: () => getRepository().listPlans(),
    enabled,
  });
  const membersQuery = useQuery({
    queryKey: ['members', targetPlanId],
    queryFn: () => getRepository().listMembers(targetPlanId),
    enabled: enabled && targetPlanId !== '',
  });

  // useMemo：查询结果为空时 `?? []` 每次渲染都是新数组，
  // 直接放进 useEffect 依赖会导致 effect 每帧重跑（并触发 setState 循环）。
  const candidates = useMemo(() => candidatesQuery.data ?? [], [candidatesQuery.data]);
  const localMembers = useMemo(() => localMembersQuery.data ?? [], [localMembersQuery.data]);
  const plans = useMemo(() => plansQuery.data ?? [], [plansQuery.data]);
  const members = useMemo(() => membersQuery.data ?? [], [membersQuery.data]);

  // 默认选中第一个计划；若已选计划不在当前列表里（换了服务端 / 计划被删），
  // 自动回落到第一个，避免拿着过期 plan_id 去查成员（会 403/404）。
  useEffect(() => {
    if (plans.length === 0) return;
    if (plans.some((plan) => plan.id === targetPlanId)) return;
    setTargetPlanId(plans[0].id);
  }, [plans, targetPlanId]);

  // 成员映射：按展示名预填（用户可改）
  useEffect(() => {
    if (localMembers.length === 0 || members.length === 0) return;
    setMapping(suggestMemberMapping(localMembers, members));
  }, [localMembers, members]);

  // 默认全选
  useEffect(() => {
    if (candidates.length === 0) return;
    setSelected((previous) => {
      if (Object.keys(previous).length > 0) return previous;
      const next: Record<string, boolean> = {};
      for (const candidate of candidates) next[candidate.id] = true;
      return next;
    });
  }, [candidates]);

  if (!enabled) return null;
  if (candidates.length === 0 && result === null) return null;

  // 【必须精确匹配当前账号】不能退化成 `members[0]` —— 那会把账记到别人头上，
  // 而且用户完全无感。找不到自己的成员身份就禁止合并，让用户先去加入计划。
  const selfMember = members.find((member) => member.user_id === userId) ?? null;
  const selectedIds = candidates.filter((candidate) => selected[candidate.id]).map((c) => c.id);

  const handleMerge = async (): Promise<void> => {
    if (!userId) return;
    setError(null);
    if (targetPlanId === '') {
      setError('请先选择要合并到的计划');
      return;
    }
    if (!selfMember) {
      setError('你在该计划里没有成员身份，无法合并（请让计划所有者先邀请你）');
      return;
    }
    if (selectedIds.length === 0) {
      setError('请至少选择一条账单');
      return;
    }

    setMerging(true);
    try {
      const outcome = await mergeLocalExpenses({
        ownerUserId: userId,
        targetPlanId,
        expenseIds: selectedIds,
        memberMap: mapping,
        fallbackMemberId: selfMember.id,
      });
      const summary = await getAppSyncEngine().flush();
      const suffix = summary.aborted
        ? `（${summary.abort_reason ?? '网络异常'}，条目已保留，联网后自动重试）`
        : summary.failed > 0
          ? `（${summary.failed} 条推送失败，可在顶栏重试）`
          : '';
      setResult(`已合并 ${outcome.enqueued} 条账单，本次成功推送 ${summary.applied} 条${suffix}`);
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(err instanceof Error ? err.message : '合并失败');
    } finally {
      setMerging(false);
    }
  };

  const handleSkip = async (): Promise<void> => {
    setError(null);
    try {
      await skipLocalExpenses(candidates.map((candidate) => candidate.id));
      setResult('已忽略本地账单，不再提示（数据仍保留在本机）');
      await queryClient.invalidateQueries({ queryKey: ['local-merge-candidates'] });
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败');
    }
  };

  if (candidates.length === 0 && result !== null) {
    return (
      <div className="app-card">
        <h2 className="app-card__title">本地数据</h2>
        <p className="app-muted">{result}</p>
      </div>
    );
  }

  return (
    <div className="app-card">
      <h2 className="app-card__title">本地还有 {candidates.length} 条账单未合并</h2>
      <p className="app-muted">
        这些账单记录在这台设备上。合并后会上传到服务端，团队成员都能看到。
      </p>

      {open ? (
        <>
          <label className="app-field">
            <span className="app-field__label">合并到哪个计划</span>
            <select
              className="app-input"
              value={targetPlanId}
              onChange={(event) => {
                setTargetPlanId(event.target.value);
                setMapping({});
              }}
            >
              {plans.map((plan) => (
                <option key={plan.id} value={plan.id}>
                  {plan.name}
                </option>
              ))}
            </select>
          </label>

          {localMembers.length > 0 && members.length > 0 ? (
            <div className="app-field">
              <span className="app-field__label">成员对应关系</span>
              <p className="app-muted">本地成员 → 该计划中的成员（未选择则记在当前账号名下）</p>
              {localMembers.map((local) => (
                <div key={local.id} style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
                  <span className="app-truncate" style={{ flex: '0 0 40%' }}>
                    {local.display_name}
                  </span>
                  <select
                    className="app-input"
                    style={{ flex: 1 }}
                    value={mapping[local.id] ?? ''}
                    onChange={(event) =>
                      setMapping((previous) => ({ ...previous, [local.id]: event.target.value }))
                    }
                  >
                    <option value="">（不映射，记在当前账号名下）</option>
                    {members.map((member) => (
                      <option key={member.id} value={member.id}>
                        {member.display_name}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          ) : null}

          <div className="app-field">
            <span className="app-field__label">要合并的账单</span>
            <ul className="app-list">
              {candidates.map((candidate) => (
                <li className="app-list__item" key={candidate.id}>
                  <label style={{ display: 'flex', gap: 8, alignItems: 'center', width: '100%' }}>
                    <input
                      type="checkbox"
                      checked={selected[candidate.id] ?? false}
                      onChange={(event) =>
                        setSelected((previous) => ({
                          ...previous,
                          [candidate.id]: event.target.checked,
                        }))
                      }
                    />
                    <span className="app-list__main">
                      <span className="app-list__title app-truncate">
                        {candidate.category} · {formatCents(candidate.amount)}
                      </span>
                      <span className="app-muted app-truncate">
                        {candidate.occurred_on}
                        {candidate.note ? ` · ${candidate.note}` : ''}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </div>

          {members.length > 0 && !selfMember ? (
            <p className="app-muted" style={{ color: '#b91c1c' }} role="alert">
              你不在这个计划的成员名单里，无法合并。请让计划所有者先把你加入该计划。
            </p>
          ) : null}

          {error ? (
            <p className="app-muted" style={{ color: '#b91c1c' }} role="alert">
              {error}
            </p>
          ) : null}

          <button
            className="app-button app-button--block"
            type="button"
            onClick={() => {
              void handleMerge();
            }}
            disabled={merging}
          >
            {merging ? '合并中…' : `合并所选（${selectedIds.length} 条）`}
          </button>
          <button
            className="app-button app-button--ghost app-button--block"
            type="button"
            onClick={() => {
              void handleSkip();
            }}
            disabled={merging}
          >
            不合并，以后不再提示
          </button>
        </>
      ) : (
        <button className="app-button app-button--block" type="button" onClick={() => setOpen(true)}>
          合并到服务端
        </button>
      )}
    </div>
  );
}
