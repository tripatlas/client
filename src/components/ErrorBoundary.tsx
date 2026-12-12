/**
 * 错误边界（防止单页异常导致整个 App 白屏）。
 */
import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  /** 子节点。 */
  children: ReactNode;
  /** 自定义降级 UI。 */
  fallback?: (error: Error) => ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** 错误边界。 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[tripatlas-client] 渲染异常', error, info.componentStack);
  }

  private readonly handleReset = (): void => {
    this.setState({ error: null });
  };

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.fallback) return this.props.fallback(error);

    return (
      <div className="app-card app-error">
        <h2 className="app-card__title">页面出错了</h2>
        <p className="app-muted">{error.message}</p>
        <button type="button" className="app-button" onClick={this.handleReset}>
          重试
        </button>
      </div>
    );
  }
}
