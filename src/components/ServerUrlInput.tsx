/**
 * 服务端地址输入：协议下拉（http/https）+ 主机输入拆分为两段。
 *
 * 【为什么拆】协议是枚举而不是自由文本：塞在同一个输入框里，用户常把
 * `https://` 一起粘进来或干脆忘掉协议（默认按 http 处理），前者拼出
 * `http://https://x`，后者在公网域名上会拿到明文告警。下拉选中即所见，
 * 主机框只收 `host[:port][/path]`。
 *
 * 对外仍以**完整 URL** 受控（value / onChange），内部完成拆分与拼装，
 * 因此 `normalizeServerUrl` 与持久化逻辑不需要任何改动。
 */

interface Props {
  /** 完整 URL（如 `http://192.168.1.10:8080`）；允许为空（未连接时的初始态）。 */
  value: string;
  /** 主机或协议变化时，回传拼装好的完整 URL。 */
  onChange: (url: string) => void;
}

function splitUrl(url: string): { scheme: 'http' | 'https'; host: string } {
  const matched = /^(https?):\/\/(.*)$/i.exec(url.trim());
  if (matched) {
    return { scheme: matched[1].toLowerCase() as 'http' | 'https', host: matched[2] };
  }
  // 旧数据 / 初始空串：主机原样保留，协议给最常用的默认值
  return { scheme: 'http', host: url.trim() };
}

export function ServerUrlInput({ value, onChange }: Props): JSX.Element {
  const { scheme, host } = splitUrl(value);

  const handleScheme = (next: string): void => {
    onChange(`${next}://${host}`);
  };

  const handleHost = (raw: string): void => {
    const cleaned = raw.trim();
    // 整条粘贴完整 URL 时顺带采纳其协议，避免拼成 `http://https://…`
    const pasted = /^(https?):\/\/(.*)$/i.exec(cleaned);
    if (pasted) {
      onChange(`${pasted[1].toLowerCase()}://${pasted[2]}`);
      return;
    }
    onChange(`${scheme}://${cleaned}`);
  };

  // 主机框显式声明可访问名称：外层字段的说明文字只是视觉标签，
  // 若用 <label> 包裹，浏览器会把第一个控件（协议下拉）当成它的标签。
  return (
    <div className="server-url">
      <select
        className="app-select server-url__scheme"
        aria-label="协议"
        value={scheme}
        onChange={(event) => handleScheme(event.target.value)}
      >
        <option value="http">http://</option>
        <option value="https">https://</option>
      </select>
      <input
        className="app-input server-url__host"
        type="text"
        name="server"
        aria-label="服务端地址"
        inputMode="url"
        autoCapitalize="none"
        spellCheck={false}
        placeholder="192.168.1.10:8080"
        value={host}
        onChange={(event) => handleHost(event.target.value)}
      />
    </div>
  );
}
