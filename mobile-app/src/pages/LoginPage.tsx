import { FormEvent, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { ClayChevronDown, ClayChevronUp } from '../components/ClayGlyph';
import { ClayIcon, MascotHero } from '../components/Pickers';
import { ApiClient } from '../lib/api';
import { isSameOriginProxyHost, saveApiBase, saveAuthSession } from '../lib/storage';

interface Props {
  initialApiBase: string;
  initialUsername?: string;
  notice?: string;
  onSuccess: (token: string, username: string, apiBase: string) => void;
}

export function LoginPage({ initialApiBase, initialUsername = '', notice, onSuccess }: Props) {
  const [username, setUsername] = useState(initialUsername || '');
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [apiBase, setApiBase] = useState(initialApiBase);
  const [showServer, setShowServer] = useState(!initialApiBase && Capacitor.isNativePlatform() && !isSameOriginProxyHost());
  const [loading, setLoading] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testOk, setTestOk] = useState('');
  const [error, setError] = useState('');

  const validateApiBase = (val: string): string | null => {
    const clean = val.trim().replace(/\/+$/, '');
    if (Capacitor.isNativePlatform() && !isSameOriginProxyHost() && !clean) {
      return '请先展开下方「服务地址」并填入你的云端网址（以 https:// 开头）';
    }
    if (clean && !/^https?:\/\/.+/.test(clean)) {
      return '服务地址格式有误，需以 https:// 或 http:// 开头';
    }
    return null;
  };

  const handleTestServer = async () => {
    setError('');
    setTestOk('');
    const errMsg = validateApiBase(apiBase);
    if (errMsg) {
      setError(errMsg);
      return;
    }
    setTesting(true);
    try {
      const client = new ApiClient(apiBase.trim().replace(/\/+$/, ''), '');
      const h = await client.checkHealth();
      setTestOk(`连接成功（后端 v${h.version || '3.1'}）`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '无法连接到服务地址，请检查网络或域名');
    } finally {
      setTesting(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setTestOk('');
    const serverErr = validateApiBase(apiBase);
    if (serverErr) {
      setShowServer(true);
      setError(serverErr);
      return;
    }
    if (!username.trim() || !password) {
      setError('请输入账号和密码');
      return;
    }
    setLoading(true);
    try {
      const cleanBase = apiBase.trim().replace(/\/+$/, '');
      const client = new ApiClient(cleanBase, '');
      const res = await client.login(username.trim(), password);
      await saveApiBase(cleanBase);
      await saveAuthSession(res.token, res.username);
      onSuccess(res.token, res.username, cleanBase);
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败，请检查网络与账号密码');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-full flex flex-col justify-center px-6 py-10 bg-[#F8F9FB] safe-pt safe-pb">
      <div className="w-full max-w-md mx-auto">
        <div className="flex flex-col items-center text-center mb-8">
          <div className="mb-2">
            <MascotHero size={116} />
          </div>
          <h1 className="text-[28px] font-bold text-[#1E293B] tracking-tight leading-tight">AI 随手记</h1>
          <p className="text-sm text-[#5B677B] mt-1.5">记账 · 习惯 · 待办 · 笔记</p>
        </div>

        <form onSubmit={handleSubmit} className="bg-white rounded-3xl p-6 lg:p-8 border border-[#E8ECF2] shadow-sm space-y-4">
          {notice && (
            <div className="text-xs text-[#B45309] bg-[#FFFBEB] border border-[#FDE68A] rounded-2xl px-3.5 py-2.5">{notice}</div>
          )}

          <div>
            <label className="block text-xs font-semibold text-[#5B677B] mb-1.5">账号</label>
            <div className="relative">
              <ClayIcon name="avatar" size={20} className="absolute left-3.5 top-1/2 -translate-y-1/2 rounded-full" />
              <input
                type="text"
                autoComplete="username"
                enterKeyHint="next"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="请输入账号"
                className="w-full pl-11 pr-4 py-3 rounded-full border border-transparent bg-[#F1F4F9] text-[15px] text-[#1E293B] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#F5C431] focus:bg-white transition-colors"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#5B677B] mb-1.5">密码</label>
            <div className="relative">
              <ClayIcon name="ui_lock" size={20} className="absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type={showPwd ? 'text' : 'password'}
                autoComplete="current-password"
                enterKeyHint="done"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="请输入密码"
                className="w-full pl-11 pr-11 py-3 rounded-full border border-transparent bg-[#F1F4F9] text-[15px] text-[#1E293B] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#F5C431] focus:bg-white transition-colors"
              />
              <button
                type="button"
                onClick={() => setShowPwd((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 p-1 rounded-full hover:opacity-80 transition"
                aria-label="切换密码显示"
              >
                {showPwd ? <ClayIcon name="ui_eye_off" size={20} /> : <ClayIcon name="ui_eye" size={20} />}
              </button>
            </div>
          </div>

          <div className="pt-0.5">
            <button
              type="button"
              onClick={() => setShowServer((v) => !v)}
              className="w-full flex items-center justify-between text-xs font-medium text-[#5B677B] hover:text-[#1E293B] py-1.5 transition-colors"
            >
              <span className="inline-flex items-center gap-2">
                <ClayIcon name="ui_server" size={18} />
                服务地址
              </span>
              {showServer ? <ClayChevronUp className="w-4 h-4 text-[#94A3B8]" /> : <ClayChevronDown className="w-4 h-4 text-[#94A3B8]" />}
            </button>
            {showServer && (
              <div className="mt-2 space-y-2">
                <input
                  type="url"
                  value={apiBase}
                  onChange={(e) => setApiBase(e.target.value)}
                  placeholder="https://你的域名或workers.dev地址"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#E8ECF2] bg-[#F8F9FB] text-sm text-[#1E293B] focus:outline-none focus:border-[#F5C431] focus:bg-white"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-[#94A3B8]">本地预览留空即可</span>
                  <button
                    type="button"
                    disabled={testing}
                    onClick={handleTestServer}
                    className="text-xs font-semibold text-[#1E293B] bg-[#F1F4F9] hover:bg-[#E2E8F0] px-3 py-1 rounded-full active:scale-95 transition"
                  >
                    {testing ? '测试中…' : '测试连接'}
                  </button>
                </div>
                {testOk && (
                  <div className="text-xs text-[#0C875E] inline-flex items-center gap-1 font-medium">
                    <ClayIcon name="ui_check" size={16} />
                    {testOk}
                  </div>
                )}
              </div>
            )}
          </div>

          {error && (
            <div className="text-xs text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-2xl px-3.5 py-2.5">{error}</div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full mt-2 py-3.5 rounded-full bg-[#F5C431] hover:bg-[#EAB308] text-[#1E293B] text-[15px] font-bold shadow-xs active:scale-[0.98] transition disabled:opacity-60"
          >
            {loading ? '登录中…' : '登录'}
          </button>
        </form>
      </div>
    </div>
  );
}
