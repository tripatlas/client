/**
 * 设备信息与返回键（平台适配层）。
 * ---------------------------------------------------------------
 * 只做**设备能力**的探测与原生返回键的接管，不含任何业务规则。
 */
import { isNativePlatform } from './capacitor';

/** 设备信息快照。 */
export interface DeviceInfo {
  /** 是否原生容器。 */
  native: boolean;
  /** 平台标识。 */
  platform: string;
  /** 是否为窄屏（≤900px，与渲染器的竖向堆叠断点一致）。 */
  narrow: boolean;
}

/**
 * 读取设备信息。
 *
 * @param viewportWidth 视口宽度（缺省取 `window.innerWidth`）
 */
export function getDeviceInfo(viewportWidth?: number): DeviceInfo {
  const width = viewportWidth ?? (typeof window === 'undefined' ? 1024 : window.innerWidth);
  return {
    native: isNativePlatform(),
    platform: typeof window === 'undefined' ? 'unknown' : window.navigator.platform,
    narrow: width <= 900,
  };
}

/**
 * 注册原生返回键处理。
 *
 * @param onBack 返回键被按下时的回调（返回 true 表示已消费）
 * @returns 清理函数
 */
export async function registerBackButton(onBack: () => boolean): Promise<() => void> {
  if (!isNativePlatform()) return () => undefined;
  try {
    const { App } = await import('@capacitor/app');
    const handle = await App.addListener('backButton', () => {
      const consumed = onBack();
      if (!consumed) void App.minimizeApp();
    });
    return () => {
      void handle.remove();
    };
  } catch {
    return () => undefined;
  }
}
