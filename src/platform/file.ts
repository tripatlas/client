/**
 * 文件导出（浏览器下载 / 原生分享降级）。
 * ---------------------------------------------------------------
 * 平台差异只允许出现在 `src/platform/**`；页面只调用 `exportTextFile`。
 */
import { shareContent, writeTextFile } from './capacitor';

/** 导出结果。 */
export type ExportResult = 'downloaded' | 'shared' | 'failed';

/**
 * 导出文本文件。
 *
 * - 浏览器 / WebView：走 Blob + `<a download>`；
 * - 原生容器：写入缓存目录并唤起系统分享。
 *
 * @param fileName 文件名
 * @param content 文件内容
 * @returns 导出结果
 */
export async function exportTextFile(fileName: string, content: string): Promise<ExportResult> {
  if (typeof document !== 'undefined' && typeof URL.createObjectURL === 'function') {
    try {
      const blob = new Blob([content], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      return 'downloaded';
    } catch {
      // 落到原生分享
    }
  }

  const uri = await writeTextFile(fileName, content);
  if (!uri) return 'failed';
  const shared = await shareContent('TripAtlas 导出', `${fileName} 已生成`, uri);
  return shared ? 'shared' : 'failed';
}
