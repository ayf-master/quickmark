import { defineConfig, loadEnv } from 'vite';
import vue from '@vitejs/plugin-vue';
import { fileURLToPath, URL } from 'node:url';
import fs from 'node:fs';

// Vite 配置:
// 1. publicDir 默认 'public/': Vite dev 直接服务 public/ 里所有静态资源
//    - public/index.html 已被删除 (改用项目根 index.html)
//    - public/css/ 已被复制到项目根 css/ (避免 Vite 缓存冲突)
//    - public/js/comps/*.js 保留 (历史快照, 不再被加载, 但保留以备回滚)
//    - public/vendor/tailwindcss.js 由 Vite 直接服务
// 2. 后端 (server.js) 仍用 express.static('public') 服务, 用于生产部署兼容
//    - dev 阶段用户访问 5173 走 Vite, 不打 3000, 所以后端 public/ 不被访问
// 3. 开发期代理 /api 和 /uploads 到后端 3000
// 4. APP_VERSION 由 .env 或 package.json 注入 __APP_VERSION__, 前后端 release 保持一致
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const pkg = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

  return {
    plugins: [vue()],
    define: {
      __APP_VERSION__: JSON.stringify(env.APP_VERSION || pkg.version)
    },
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
        '@/css': fileURLToPath(new URL('./css', import.meta.url))
      }
    },
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        '/api': { target: 'http://localhost:3000', changeOrigin: true },
        '/uploads': { target: 'http://localhost:3000', changeOrigin: true }
      }
    },
    test: {
      environment: 'happy-dom',
      globals: true,
      // 门禁只收 vitest 单测; 以下两个是纯 Node 脚本(无 describe/it), 由各自 npm script 跑:
      //   test/sm2.test.js      -> npm run test:sm2   (assert 风格算法校验)
      //   test/integration.js   -> npm run test:integration (需真起服务+数据库)
      include: ['src/**/*.test.js', 'test/**/*.test.js'],
      exclude: ['**/node_modules/**', '**/dist/**', 'test/integration.js', 'test/sm2.test.js'],
      // 固定 vmForks 池: 默认 forks 池依赖子进程 RPC 传输, 在部分环境(如沙箱/CI)会被阻断,
      // 报 "Cannot read properties of undefined (reading 'config')" 的假错; vm 池走 vm.SourceTextModule,
      // 行为一致且跨环境稳定, 单测场景无功能差异
      pool: 'vmForks'
    },
    build: {
      outDir: 'dist',
      // 空 dist 操作改由 npm script 自己处理 (rm -rf), 避免 Windows 平台
      // Vite 自带的 safe-delete trash 操作被沙箱拦截导致构建卡住
      emptyOutDir: false,
      rollupOptions: {
        output: {
          // 主包 500 kB+ 时首屏要等一个巨大的 JS, 拆成:
          //   vendor-vue / vendor-markdown / vendor-d3 / vendor-sentry
          // 好处是并行下载 + 版本不变时命中强缓存 (文件名带 hash)
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            if (id.includes('d3-')) return 'vendor-d3';
            if (/markdown-it|dompurify|linkify-it|mdurl|uc\.micro|punycode/.test(id)) return 'vendor-markdown';
            // 没有 DSN 时整个 Sentry SDK 会被摇树掉, 硬拆只会产生空 chunk
            if (env.VITE_SENTRY_DSN && id.includes('@sentry')) return 'vendor-sentry';
            if (id.includes('@vue/') || /[\\/]node_modules[\\/]vue[\\/]/.test(id)) return 'vendor-vue';
            return undefined;
          }
        }
      }
    }
  };
});
