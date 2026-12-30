import { Component, ErrorInfo, ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { clientLogger } from '../lib/logger';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || '页面渲染出现异常' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    clientLogger.error('react_error_boundary', error, {
      componentStack: info.componentStack?.slice(0, 1500) || '',
    });
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="h-full w-full bg-[#f8fafc] flex items-center justify-center p-6">
        <div className="w-full max-w-sm rounded-2xl bg-white border border-[#e2e8f0] p-6 shadow-sm text-center space-y-4">
          <div className="text-base font-bold text-[#0f172a]">页面出了点小问题</div>
          <p className="text-xs text-[#64748b] leading-relaxed break-words">
            错误日志已自动记录：{this.state.message}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full bg-[#ffd84d] text-black text-xs font-bold active:scale-95 transition"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            重新加载
          </button>
        </div>
      </div>
    );
  }
}
