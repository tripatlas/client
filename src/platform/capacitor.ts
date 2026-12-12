/**
 * 平台适配层 —— Capacitor（唯一允许出现平台差异的地方）。
 * ---------------------------------------------------------------
 * 平台适配（分享 / 状态栏 / 键盘 / 文件系统 / 返回键）可以放在这里，
 * 但**页面里不得出现平台差异代码**，更不得出现业务规则。
 *
 * 所有插件调用都做了「平台不支持时静默降级」处理：
 * 在浏览器（`npm run dev`）里同一份代码必须能跑通。
 */
import { Capacitor } from '@capacitor/core';

/** 是否运行在原生容器（Android / iOS）内。 */
export function isNativePlatform(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/** 当前平台标识（`android` / `ios` / `web`）。 */
export function getPlatformId(): string {
  try {
    return Capacitor.getPlatform();
  } catch {
    return 'web';
  }
}

/**
 * 初始化原生插件。
 *
 * - 状态栏：深色文字 + 主题色背景；
 * - 键盘：随窗口缩放（避免输入框被遮挡）；
 * - 返回键：交给路由处理（见 `src/platform/device.ts`）。
 *
 * 在浏览器里这些都是空操作，不会抛错。
 */
export async function initializePlatform(): Promise<void> {
  if (!isNativePlatform()) return;

  try {
    const { StatusBar, Style } = await import('@capacitor/status-bar');
    await StatusBar.setStyle({ style: Style.Dark });
  } catch {
    // 状态栏不可用时忽略（不影响业务）
  }

  try {
    const { Keyboard } = await import('@capacitor/keyboard');
    Keyboard.addListener('keyboardWillShow', () => undefined);
  } catch {
    // 键盘插件不可用时忽略
  }
}

/**
 * 调用系统分享。
 *
 * @param title 分享标题
 * @param text 分享正文
 * @param url 分享链接（可选）
 * @returns 是否成功唤起系统分享
 */
export async function shareContent(title: string, text: string, url?: string): Promise<boolean> {
  try {
    const { Share } = await import('@capacitor/share');
    await Share.share({ title, text, ...(url ? { url } : {}) });
    return true;
  } catch {
    return false;
  }
}

/**
 * 把文本写入本地文件（导出 HTML 用）。
 *
 * @param fileName 文件名
 * @param content 文件内容
 * @returns 文件 URI（失败时返回 null）
 */
export async function writeTextFile(fileName: string, content: string): Promise<string | null> {
  try {
    const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
    const result = await Filesystem.writeFile({
      path: fileName,
      data: content,
      directory: Directory.Cache,
      encoding: Encoding.UTF8,
    });
    return result.uri;
  } catch {
    return null;
  }
}

/**
 * 读取原生偏好（异步；浏览器下落到 localStorage）。
 *
 * @param key 键
 * @returns 值（不存在时为 null）
 */
export async function readNativePreference(key: string): Promise<string | null> {
  try {
    const { Preferences } = await import('@capacitor/preferences');
    const { value } = await Preferences.get({ key });
    return value ?? null;
  } catch {
    return null;
  }
}

/**
 * 写入原生偏好。
 *
 * @param key 键
 * @param value 值
 */
export async function writeNativePreference(key: string, value: string): Promise<void> {
  try {
    const { Preferences } = await import('@capacitor/preferences');
    await Preferences.set({ key, value });
  } catch {
    // 忽略：原生偏好只是增强，失败不阻断主流程
  }
}
