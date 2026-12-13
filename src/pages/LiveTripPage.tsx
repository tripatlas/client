/**
 * 行程执行页（「现在该干什么」）。
 * ---------------------------------------------------------------
 * 与「行程 Tab」的区别：
 * - 行程 Tab = **浏览**整份行程（渲染器产出的静态 HTML，可筛选）；
 * - 执行页 = **推进**当前节点（今天走到哪一步、下一步是什么、这一步能做什么）。
 *
 * 【当前节点怎么定】
 * 1. 日期：今天落在行程区间内 → 用今天对应的那一天；否则从第 1 天开始；
 * 2. 时段：按小时映射到 早餐 / 上午 / 午餐 / 下午 / 晚餐 / 晚上；
 * 3. **用户可以手动上下切换**（切过之后以用户选择为准，记在本机，
 *    换设备/换计划互不影响）。
 *
 * 【这一步能做什么（快捷操作）】
 * - 交通节点：选出行方式（打车 / 公交 / 步行 / 包车 / 按行程）；
 * - 景点节点：标记「已到 / 跳过」；
 * - 餐饮 / 门票 / 交通节点：**直接输入金额记一笔**（分类自动判定、
 *   付款人默认自己、支付方式默认「未指定」、参与者默认全体）。
 */

import { useEffect, useMemo, useRef, useState, type TouchEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useOutletContext } from 'react-router-dom';

import {
  buildLiveNodes,
  inferCurrentNodeKey,
  LIVE_SLOT_ORDER,
  type LiveSlot,
} from '@tripatlas/shared/live';
import { getRepository, type CreateExpenseInput } from '../data/repository';
import { parseYuanToCents } from '../lib/format';
import { useSessionStore } from '../state/sessionStore';
import type { PlanDetailContext } from './PlanDetailPage';

/*
 * 节点模型来自共享包（**唯一实现**）：Web 与 App 用同一套投影，
 * 页面只负责「怎么显示」，不再自己解析 `day.slots` / `meals` / `segments`。
 */

/** 本机状态：当前节点 + 节点上的选择。 */
interface LiveState {
  /** 当前节点 key。 */
  current: string | null;
  /** 交通节点选择的方式。 */
  modes: Record<string, string>;
  /** 景点是否跳过。 */
  skipped: Record<string, boolean>;
  /**
   * 「其他」：预设选项覆盖不到时，用户自己写的实际情况。
   * 预设永远不全（包车师傅换路线、店家排队太久改吃别的），
   * 所以每个节点都必须留一个自由输入口。
   */
  notes: Record<string, string>;
}

/** 时段中文（与共享包 `LIVE_SLOT_ORDER` 同一套键）。 */
const SLOT_TEXT: Readonly<Record<LiveSlot, string>> = {
  breakfast: '早餐',
  morning: '上午',
  lunch: '午餐',
  afternoon: '下午',
  dinner: '晚餐',
  evening: '晚上',
};

/** 今天的 `YYYY-MM-DD`。 */
function todayIso(): string {
  const now = new Date();
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** 读取本机状态。 */
function readState(planId: string): LiveState {
  try {
    const raw = localStorage.getItem(`tripatlas.live.${planId}`);
    if (!raw) return { current: null, modes: {}, skipped: {}, notes: {} };
    const parsed = JSON.parse(raw) as Partial<LiveState>;
    return {
      current: parsed.current ?? null,
      modes: parsed.modes ?? {},
      skipped: parsed.skipped ?? {},
      notes: parsed.notes ?? {},
    };
  } catch {
    return { current: null, modes: {}, skipped: {}, notes: {} };
  }
}

/** 行程执行页。 */
export function LiveTripPage(): JSX.Element {
  const { plan } = useOutletContext<PlanDetailContext>();
  const repository = getRepository();
  const queryClient = useQueryClient();
  const userId = useSessionStore((state) => state.user?.id ?? null);

  const trip = plan.itinerary;
  const [state, setState] = useState<LiveState>(() => readState(plan.id));
  const [amount, setAmount] = useState('');
  // 价格修正：票数 / 份数 × 单价（只影响这笔账，不写回行程版本）
  const [qty, setQty] = useState('1');
  const [unitPrice, setUnitPrice] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  const membersQuery = useQuery({
    queryKey: ['members', plan.id],
    queryFn: () => repository.listMembers(plan.id),
  });
  const members = useMemo(() => membersQuery.data ?? [], [membersQuery.data]);
  const myMemberId = useMemo(
    () => members.find((member) => member.user_id === userId)?.id ?? members[0]?.id,
    [members, userId],
  );

  const createMutation = useMutation({
    mutationFn: (input: CreateExpenseInput) => repository.createExpense(plan.id, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['expenses', plan.id] });
      setAmount('');
      setMessage('已记一笔');
    },
    onError: (cause: unknown) => {
      setMessage(cause instanceof Error ? cause.message : '记账失败');
    },
  });

  useEffect(() => {
    try {
      localStorage.setItem(`tripatlas.live.${plan.id}`, JSON.stringify(state));
    } catch {
      /* 存储不可用时只是不记忆，不影响使用 */
    }
  }, [plan.id, state]);

  /** 节点序列（共享包投影）。 */
  const nodes = useMemo(() => buildLiveNodes(trip), [trip]);

  /** 由日期 + 时段推断的默认节点（用户没手动选过时用）。 */
  const autoNodeKey = useMemo(() => inferCurrentNodeKey(trip, nodes), [trip, nodes]);

  const currentKey = state.current ?? autoNodeKey;
  const currentIndex = Math.max(
    0,
    nodes.findIndex((node) => node.key === currentKey),
  );
  const current = nodes[currentIndex];

  /** 当天有内容的时段；上/下一个按它推进，不再逐节点翻。 */
  const dayNodes = useMemo(
    () => nodes.filter((node) => node.day_no === current?.day_no),
    [nodes, current?.day_no],
  );
  const availableSlots = useMemo(
    () => LIVE_SLOT_ORDER.filter((slot) => dayNodes.some((node) => node.slot === slot)),
    [dayNodes],
  );
  const currentSlot: LiveSlot = current?.slot ?? availableSlots[0] ?? 'morning';
  const slotIndex = Math.max(0, availableSlots.indexOf(currentSlot));

  /** 「接下来」一次只显示一个节点，左右滑动切换（手机端）。 */
  const [previewIndex, setPreviewIndex] = useState(0);
  const touchStartX = useRef<number | null>(null);
  const nextNodes = useMemo(() => nodes.slice(currentIndex + 1), [nodes, currentIndex]);
  useEffect(() => {
    setPreviewIndex(0);
  }, [currentIndex]);
  const previewNode = nextNodes[Math.min(previewIndex, Math.max(0, nextNodes.length - 1))];

  const onSwipeStart = (event: TouchEvent<HTMLDivElement>): void => {
    touchStartX.current = event.changedTouches[0]?.clientX ?? null;
  };
  const onSwipeEnd = (event: TouchEvent<HTMLDivElement>): void => {
    const start = touchStartX.current;
    touchStartX.current = null;
    if (start === null || nextNodes.length === 0) return;
    const delta = (event.changedTouches[0]?.clientX ?? start) - start;
    if (Math.abs(delta) < 40) return;
    setPreviewIndex((prev) =>
      Math.max(0, Math.min(nextNodes.length - 1, prev + (delta < 0 ? 1 : -1))),
    );
  };

  /** 快捷记账：分类自动判定、付款人默认自己、支付方式默认未指定。 */
  const quickRecord = (): void => {
    if (!current) return;

    // 填了单价就按「数量 × 单价」算总额，否则按金额记 —— 这就是「记账时的价格修正」
    const priceCents = parseYuanToCents(unitPrice);
    const count = Math.max(1, Number.parseInt(qty, 10) || 1);
    const cents = priceCents && priceCents > 0 ? priceCents * count : parseYuanToCents(amount);
    if (!cents || cents <= 0) {
      setMessage('先输入金额（或单价 × 数量）');
      return;
    }
    const breakdown = priceCents
      ? ` · 单价 ¥${(priceCents / 100).toFixed(2)} × ${count}`
      : '';
    const participants = members.map((member) => member.id);
    if (participants.length === 0) {
      setMessage('还没有成员，无法分摊');
      return;
    }
    createMutation.mutate({
      amount: cents,
      category: current.category ?? '其他',
      occurred_on: todayIso(),
      payer_id: myMemberId ?? participants[0]!,
      participants,
      payment_method: '未指定',
      unit_basis: 'per_group',
      note: `D${current.day_no} ${current.label} · ${current.text}${breakdown}`.slice(0, 200),
    });
  };

  if (nodes.length === 0) {
    return (
      <div className="app-card">
        <h2 className="app-card__title">还没有可执行的行程</h2>
        <p className="app-muted">导入 AI 生成的行程后，这里会按时间推进当前节点。</p>
      </div>
    );
  }

  const day = trip.days.find((item) => item.day_no === current?.day_no);
  const mode = current ? state.modes[current.key] : undefined;
  const skipped = current ? state.skipped[current.key] === true : false;
  // 进度按当天时段算（早餐 → 上午 → … → 晚上），不再按具体节点计数。
  const progress = Math.round(((slotIndex + 1) / Math.max(1, availableSlots.length)) * 100);

  return (
    <>
      {/* 当前进度 */}
      <div
        className="app-card"
        style={{ padding: 0, overflow: 'hidden', background: 'var(--app-surface)' }}
      >
        <div
          style={{
            padding: '14px 16px 12px',
            background: 'linear-gradient(135deg, #0f766e 0%, #0b5a54 100%)',
            color: '#fff',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
            <span style={{ opacity: 0.86 }}>第 {current?.day_no ?? 1} 天</span>
            <span style={{ opacity: 0.6 }}>·</span>
            <span style={{ opacity: 0.86 }}>{day?.title ?? ''}</span>
          </div>
          <div style={{ fontSize: 19, fontWeight: 700, marginTop: 4, letterSpacing: '-0.01em' }}>
            {SLOT_TEXT[currentSlot]}
            {current ? ` · ${current.text.slice(0, 18)}${current.text.length > 18 ? '…' : ''}` : ''}
          </div>
          <div
            style={{
              marginTop: 10,
              height: 4,
              borderRadius: 999,
              background: 'rgba(255,255,255,.28)',
              overflow: 'hidden',
            }}
          >
            <div style={{ width: `${progress}%`, height: '100%', background: '#fff' }} />
          </div>
          <div style={{ fontSize: 11.5, marginTop: 6, opacity: 0.86 }}>
            第 {slotIndex + 1} / {availableSlots.length} 时段 · 第 {current?.day_no ?? 1} 天
          </div>
        </div>
      </div>

      {/* 当前节点内容 + 快捷操作 */}
      {current ? (
        <div className="app-card">
          <div className="app-card__header">
            <h2 className="app-card__title">
              {current.label}
              {skipped ? (
                <span className="app-tag app-tag--pending" style={{ marginLeft: 8 }}>
                  已跳过
                </span>
              ) : null}
            </h2>
            <span className="app-muted" style={{ fontSize: 12 }}>
              {current.kind === 'meal'
                ? '餐饮'
                : current.kind === 'segment'
                  ? '交通'
                  : current.kind === 'spot'
                    ? '景点'
                    : '安排'}
            </span>
          </div>

          <p style={{ fontSize: 14.5, lineHeight: 1.75, color: 'var(--app-ink)' }}>
            {current.text}
          </p>

          {/* 交通节点：选出行方式 */}
          {current.kind === 'segment' ? (
            <div style={{ marginTop: 12 }}>
              <div className="app-field__label">这一步怎么走</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {['打车', '公交', '步行', '包车', '按行程', '其他'].map((item) => (
                  <button
                    key={item}
                    type="button"
                    className={
                      mode === item ? 'app-tab app-tab--active' : 'app-tab'
                    }
                    style={{ flex: 'none' }}
                    onClick={() =>
                      setState((prev) => ({
                        ...prev,
                        modes: { ...prev.modes, [current.key]: item },
                      }))
                    }
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {/* 景点节点：跳过 */}
          {current.kind === 'spot' ? (
            <button
              type="button"
              className={skipped ? 'app-button app-button--block' : 'app-button app-button--ghost app-button--block'}
              style={{ marginTop: 12 }}
              onClick={() =>
                setState((prev) => ({
                  ...prev,
                  skipped: { ...prev.skipped, [current.key]: !skipped },
                }))
              }
            >
              {skipped ? '取消跳过，回到计划' : '这个景点跳过'}
            </button>
          ) : null}

          {/* 快捷记账 */}
          {current.category ? (
            <div
              style={{
                marginTop: 14,
                padding: 12,
                borderRadius: 12,
                background: 'var(--app-surface-2)',
                border: '1px solid var(--app-line)',
              }}
            >
              <div className="app-field__label" style={{ marginBottom: 8 }}>
                快捷记账 · 分类自动记为「{current.category}」
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="app-input"
                  inputMode="decimal"
                  placeholder="金额（元）"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  style={{ flex: 1 }}
                />
                <button
                  type="button"
                  className="app-button"
                  disabled={createMutation.isPending}
                  onClick={quickRecord}
                >
                  {createMutation.isPending ? '记录中…' : '记一笔'}
                </button>
              </div>

              {/* 价格修正：票数 / 份数 × 单价（只改这笔账，不写回行程） */}
              <div style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center' }}>
                <input
                  className="app-input"
                  inputMode="numeric"
                  placeholder="数量"
                  value={qty}
                  onChange={(event) => setQty(event.target.value)}
                  style={{ width: 74 }}
                />
                <span className="app-muted" style={{ fontSize: 12 }}>
                  ×
                </span>
                <input
                  className="app-input"
                  inputMode="decimal"
                  placeholder="单价（元）"
                  value={unitPrice}
                  onChange={(event) => setUnitPrice(event.target.value)}
                  style={{ flex: 1 }}
                />
              </div>
              <p className="app-muted" style={{ fontSize: 11.5, marginTop: 6, lineHeight: 1.6 }}>
                填了单价就按「数量 × 单价」记（例：机票 ¥880 × 2）；不填则按上面的金额记。
                付款人默认自己，支付方式默认「未指定」，参与者默认全体成员。
              </p>
            </div>
          ) : null}

          {/* 其他：预设选项覆盖不到时，自己写一句实际情况 */}
          <label className="app-field" style={{ marginTop: 12, marginBottom: 0 }}>
            <span className="app-field__label">其他（自己补充）</span>
            <input
              className="app-input"
              placeholder="例：包车师傅换了路线 / 排队太久改吃隔壁 / 门票涨价"
              value={current ? (state.notes[current.key] ?? '') : ''}
              onChange={(event) => {
                if (!current) return;
                const value = event.target.value;
                setState((prev) => ({
                  ...prev,
                  notes: { ...prev.notes, [current.key]: value },
                }));
              }}
            />
          </label>

          {message ? (
            <p className="app-muted" style={{ fontSize: 12.5, marginTop: 8 }}>
              {message}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* 接下来：一次只显示一个节点，左右滑动切换（不再堆一长串节点）。 */}
      <div className="app-card">
        <div className="app-card__header">
          <h2 className="app-card__title">接下来</h2>
          <span className="app-muted" style={{ fontSize: 12 }}>
            左右滑动查看下一条
          </span>
        </div>
        {previewNode ? (
          <div
            className="app-live-preview"
            data-testid="live-next-node"
            onTouchStart={onSwipeStart}
            onTouchEnd={onSwipeEnd}
          >
            <div className="app-list__item">
              <span
                style={{
                  flex: 'none',
                  width: 44,
                  fontSize: 11.5,
                  fontWeight: 700,
                  color: 'var(--app-accent)',
                }}
              >
                D{previewNode.day_no}
              </span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span className="app-list__title" style={{ fontSize: 14 }}>
                  {previewNode.label}
                </span>
                <span
                  className="app-muted app-truncate"
                  style={{ display: 'block', fontSize: 12.5 }}
                >
                  {state.notes[previewNode.key]
                    ? `其他：${state.notes[previewNode.key]}`
                    : previewNode.text}
                </span>
              </span>
              <button
                type="button"
                className="app-button app-button--ghost"
                onClick={() => {
                  setState((prev) => ({ ...prev, current: previewNode.key }));
                  setPreviewIndex(0);
                  setMessage(null);
                }}
              >
                到这一步
              </button>
            </div>
            <div className="app-live-preview__dots" aria-label="节点位置">
              {nextNodes.slice(0, 8).map((node, index) => (
                <button
                  key={node.key}
                  type="button"
                  aria-label={`第 ${index + 1} 条：${node.label}`}
                  className={
                    index === previewIndex
                      ? 'app-live-preview__dot app-live-preview__dot--on'
                      : 'app-live-preview__dot'
                  }
                  onClick={() => setPreviewIndex(index)}
                />
              ))}
              <span className="app-muted" style={{ fontSize: 11.5, marginLeft: 6 }}>
                {previewIndex + 1} / {nextNodes.length}
              </span>
            </div>
          </div>
        ) : (
          <p className="app-muted" style={{ fontSize: 12.5 }}>
            已经是最后一个节点了。
          </p>
        )}
      </div>

      {state.current ? (
        <button
          type="button"
          className="app-button app-button--ghost app-button--block"
          onClick={() => setState((prev) => ({ ...prev, current: null }))}
        >
          回到「按时间自动定位」
        </button>
      ) : null}
    </>
  );
}

export default LiveTripPage;
