import { defineConfig, mergeConfig } from 'vite'
import baseConfig from './vite.config'

/**
 * 手机远程预览配置（Cloudflare Quick Tunnel）：
 * 只监听本机 127.0.0.1:5177，由 cloudflared 把公网 HTTPS 请求转发进来。
 * 用法：npm run phone:dev（会同时启动 Vite 与隧道）。
 */
export default mergeConfig(
  baseConfig,
  defineConfig({
    server: {
      host: '127.0.0.1',
      port: 5177,
      strictPort: true,
      // Quick Tunnel 分配的是随机子域名，形如 https://xxxx.trycloudflare.com
      allowedHosts: ['.trycloudflare.com'],
      // 外部通过 HTTPS 443 访问，浏览器里的 HMR WebSocket 也走 443；
      // 隧道会把它转发回本机 Vite 的 5177 端口。
      hmr: { clientPort: 443 },
    },
  }),
)
