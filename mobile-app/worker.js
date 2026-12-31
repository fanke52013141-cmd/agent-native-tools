/**
 * 同源 API 边缘代理（Cloudflare Service Binding）：
 * /api/* 在 Cloudflare 边缘内部直连 ai-life-agent-backend（< 1ms），
 * 彻底消除跨域名二次 TLS 握手（-1.2s）及所有写请求的 CORS OPTIONS 预检（-250~500ms）。
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      return env.API.fetch(request);
    }
    return env.ASSETS.fetch(request);
  },
};
