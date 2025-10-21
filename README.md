# API代理插件

一个强大的 Chrome 浏览器扩展，用于在开发环境中代理 API 请求到本地服务器，支持路径重写和端口映射。

## ✨ 核心功能

- 🔄 **请求拦截**：自动拦截匹配的 API 请求
- 🎯 **路径重写**：支持灵活的路径转换（如 `/api/marketing-data` → `/vega`）
- 🔌 **端口映射**：将请求代理到本地端口（如 `localhost:8087`）
- 🎨 **简洁UI**：右下角透明悬浮按钮，点击即可配置
- 💾 **规则持久化**：配置自动保存，刷新页面后继续生效
- 🐛 **调试工具**：内置 `window.proxyDebug` 调试接口

## 🚀 快速开始

### 1. 安装插件

1. 打开 Chrome 浏览器，访问 `chrome://extensions/`
2. 开启右上角的"开发者模式"
3. 点击"加载已解压的扩展程序"
4. 选择本项目文件夹

### 2. 配置代理规则

1. 访问目标网站（默认：`http://8.140.35.102/`）
2. 点击右下角的悬浮图标
3. 添加代理规则：
   - **路径前缀**：如 `/api/marketing-data`
   - **重写路径**：如 `/vega`（可选，不填则保持原路径）
   - **本地端口**：如 `8087`
4. 点击"💾 保存设置"
5. 刷新页面使规则生效

### 3. 查看效果

刷新页面后，匹配的请求会自动代理：
```
原始请求: http://8.140.35.102/api/marketing-data/v1/statistics/sum
代理后:   http://localhost:8087/vega/v1/statistics/sum
```

控制台会显示：
```
[API代理插件] XHR 代理: POST /api/marketing-data/v1/statistics/sum → http://localhost:8087/vega/v1/statistics/sum
```

## 🛠️ 高级功能

### 调试工具

在控制台使用 `window.proxyDebug` 进行调试：

```javascript
// 查看帮助
window.proxyDebug.help()

// 检查规则和存储状态
window.proxyDebug.checkStorage()

// 查看当前代理状态
window.proxyDebug.status()

// 测试特定URL
window.proxyDebug.test('http://8.140.35.102/api/marketing-data/v1/test')

// 查看统计信息
window.proxyDebug.stats()

// 设置日志级别
window.proxyDebug.setLogLevel('DEBUG')  // DEBUG/INFO/WARN/ERROR/NONE
```

### 修改启用域名

编辑 `content.js` 中的配置：

```javascript
const CONFIG = {
  LOG_LEVEL: 'INFO',
  BUTTON_SIZE: 40,
  BUTTON_POSITION: { top: '50%', right: '20px' },
  ENABLED_DOMAINS: ['8.140.35.102', 'localhost', '127.0.0.1']  // 添加更多域名
};
```

## 📁 项目结构

```
host-api/
├── manifest.json          # 扩展配置文件
├── content.js            # 内容脚本（UI和规则管理）
├── inject.js             # 注入脚本（请求拦截核心）
├── content.css           # 样式文件
├── background.js         # 后台服务（消息处理）
├── popup.html            # 弹出窗口
├── popup.js              # 弹出窗口逻辑
└── README.md             # 本文档
```

## 🔧 工作原理

1. **脚本注入**：`content.js` 在页面加载时立即注入 `inject.js` 到页面上下文
2. **拦截器覆盖**：`inject.js` 覆盖原生的 `fetch` 和 `XMLHttpRequest`
3. **规则匹配**：拦截器检查每个请求是否匹配代理规则
4. **URL重写**：匹配的请求会被重写为 `http://localhost:[port][rewritePath]`
5. **请求转发**：浏览器将重写后的请求发送到本地服务器

## ⚠️ 注意事项

1. **CORS问题**：确保本地服务器配置了正确的 CORS 头：
   ```javascript
   Access-Control-Allow-Origin: *
   Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS
   Access-Control-Allow-Headers: *
   ```

2. **刷新页面**：保存规则后需要刷新页面才能生效

3. **本地服务**：确保本地服务已启动并监听在配置的端口

4. **路径匹配**：使用 `startsWith` 匹配，如 `/api/marketing-data` 会匹配所有以此开头的路径

## 🐛 故障排除

### 代理不生效？

1. 检查控制台是否有错误
2. 运行 `window.proxyDebug.checkStorage()` 查看规则
3. 确认路径前缀配置正确（区分大小写）
4. 确认本地服务已启动

### 看不到悬浮按钮？

1. 检查当前域名是否在 `CONFIG.ENABLED_DOMAINS` 中
2. 刷新页面
3. 查看控制台是否有错误

### 请求失败？

1. 检查本地服务是否正常运行
2. 检查端口号是否正确
3. 检查 CORS 配置
4. 使用 `window.proxyDebug.test()` 测试

## 📝 版本历史

### v1.0.0 (2025-01-20)
- ✅ 支持请求拦截和代理
- ✅ 支持路径重写
- ✅ 支持端口映射
- ✅ 简洁的UI界面
- ✅ 规则持久化存储
- ✅ 内置调试工具

## 📄 许可证

MIT License

## 🤝 贡献

欢迎提交 Issue 和 Pull Request！
