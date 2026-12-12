/**
 * 图标集（内联 SVG，`currentColor` 描边）。
 * ---------------------------------------------------------------
 * 不用 emoji 当图标：emoji 在不同系统上字形差异大、无法跟主题色走，
 * 而且和「专业工具」的气质不符。这里只放**确实用到的**几个，
 * 统一 24×24 视窗、1.8px 描边、圆头圆角。
 */
import type { SVGProps } from 'react';

/** 图标名。 */
export type IconName =
  | 'back'
  | 'more'
  | 'plus'
  | 'route'
  | 'wallet'
  | 'users'
  | 'upload'
  | 'compass'
  | 'chevron-right'
  | 'map-pin'
  | 'sync'
  | 'check';

/** 各图标的路径定义。 */
const PATHS: Record<IconName, string> = {
  back: 'M15 18l-6-6 6-6',
  more: 'M12 5.5h.01M12 12h.01M12 18.5h.01',
  plus: 'M12 5v14M5 12h14',
  route: 'M6 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM9 16h4a4 4 0 0 0 4-4V9',
  wallet: 'M3 8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2M3 8v9a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2H5a2 2 0 0 1-2-2zM17 13.5h.01',
  users: 'M16 20v-1.5a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4V20M9 10.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM22 20v-1.5a4 4 0 0 0-3-3.87M16.5 3.6a3.5 3.5 0 0 1 0 6.8',
  upload: 'M12 15V4M8 8l4-4 4 4M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3',
  compass: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM15.5 8.5l-2 5-5 2 2-5 5-2z',
  'chevron-right': 'M9 6l6 6-6 6',
  'map-pin': 'M12 21s7-5.6 7-11a7 7 0 1 0-14 0c0 5.4 7 11 7 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  sync: 'M20 11a8 8 0 0 0-13.7-5.3L4 8M4 13a8 8 0 0 0 13.7 5.3L20 16M4 4v4h4M20 20v-4h-4',
  check: 'M20 6L9 17l-5-5',
};

/** 图标属性。 */
export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'name'> {
  /** 图标名。 */
  name: IconName;
  /** 尺寸（像素，默认 22）。 */
  size?: number;
}

/** 图标。 */
export function Icon({ name, size = 22, className, ...rest }: IconProps): JSX.Element {
  const filled = name === 'more';
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={filled ? 2.6 : 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
      {...rest}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

export default Icon;
