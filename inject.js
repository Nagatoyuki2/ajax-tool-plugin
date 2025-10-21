// ==================== 注入脚本（运行在页面上下文中）====================
// 这个脚本会被注入到页面的真实上下文中，可以覆盖页面的全局对象

// 从 Chrome Storage 获取代理规则的辅助函数
let proxyRules = [];

// 监听来自 content script 的规则更新
window.addEventListener('PROXY_RULES_UPDATE', (event) => {
  proxyRules = event.detail || [];
});

// 检查URL是否需要代理
function shouldProxy(url) {
  // 如果规则还没加载，直接返回null
  if (proxyRules.length === 0) {
    return null;
  }
  
  try {
    // 处理相对路径：如果URL不是完整URL，使用当前页面的origin作为base
    const urlObj = new URL(url, window.location.origin);
    const pathname = urlObj.pathname;
    
    for (const rule of proxyRules) {
      if (!rule.enabled && rule.enabled !== undefined) continue;
      if (pathname.startsWith(rule.pathPrefix)) {
        return rule;
      }
    }
  } catch (e) {
    console.error('[API代理插件] URL解析失败:', url, e);
  }
  return null;
}

// 替换URL - 支持代理到任意 IP/域名
function replaceUrl(url, rule) {
  try {
    // 处理相对路径
    const urlObj = new URL(url, window.location.origin);
    const pathname = urlObj.pathname;
    
    // 路径重写
    let newPath = pathname;
    if (rule.rewritePath && rule.pathPrefix) {
      newPath = pathname.replace(rule.pathPrefix, rule.rewritePath);
    }
    
    // 构建完整的替换URL
    // 支持两种配置方式：
    // 1. 新方式：targetUrl (完整URL如 http://8.140.35.102/vega)
    // 2. 旧方式：targetPort (如 8087，会转换为 localhost:8087)
    let baseUrl;
    if (rule.targetUrl) {
      // 新方式：使用完整的目标 URL
      baseUrl = rule.targetUrl.replace(/\/$/, ''); // 移除末尾的斜杠
    } else if (rule.targetPort) {
      // 旧方式：兼容 localhost:port
      baseUrl = `http://localhost:${rule.targetPort}`;
    } else {
      console.error('[API代理插件] 规则配置错误：缺少 targetUrl 或 targetPort');
      return url;
    }
    
    const newUrl = `${baseUrl}${newPath}${urlObj.search}${urlObj.hash}`;
    return newUrl;
  } catch (e) {
    console.error('[API代理插件] URL替换失败:', url, e);
    return url;
  }
}

// 立即覆盖 fetch - 直接替换URL，简单有效
const originalFetch = window.fetch;
window.fetch = async function(...args) {
  const url = args[0];
  
  if (typeof url === 'string') {
    const rule = shouldProxy(url);
    if (rule) {
      const targetUrl = replaceUrl(url, rule);
      
      // 直接替换URL
      args[0] = targetUrl;
      
      // 修改请求配置，禁用压缩以避免 ERR_CONTENT_DECODING_FAILED
      if (args.length > 1 && typeof args[1] === 'object') {
        // 如果已有配置对象，修改 headers 和 referrerPolicy
        if (!args[1].headers) {
          args[1].headers = {};
        }
        // 将 headers 转换为 Headers 对象或普通对象
        if (args[1].headers instanceof Headers) {
          args[1].headers.set('Accept-Encoding', 'identity');
        } else {
          args[1].headers['Accept-Encoding'] = 'identity';
        }
        // 设置 Referrer Policy 为 no-referrer 以支持跨域
        args[1].referrerPolicy = 'no-referrer';
      } else {
        // 如果没有配置对象，创建一个
        args[1] = {
          headers: {
            'Accept-Encoding': 'identity'
          },
          referrerPolicy: 'no-referrer'
        };
      }
    }
  }
  
  return originalFetch.apply(this, args);
};

// 立即覆盖 XMLHttpRequest - 使用 background script 作为代理
const originalXHROpen = XMLHttpRequest.prototype.open;
const originalXHRSetRequestHeader = XMLHttpRequest.prototype.setRequestHeader;
const originalXHRSend = XMLHttpRequest.prototype.send;

// XHR 响应处理映射
const xhrProxyMap = new WeakMap();

XMLHttpRequest.prototype.open = function(method, url, async = true, user, password) {
  if (typeof url === 'string') {
    const rule = shouldProxy(url);
    if (rule) {
      const targetUrl = replaceUrl(url, rule);
      
      // 保存代理信息
      xhrProxyMap.set(this, {
        method: method,
        url: targetUrl,
        headers: {},
        async: async
      });
      
      // 创建一个虚拟的 XHR 请求（防止报错）
      return originalXHROpen.call(this, 'GET', 'data:text/plain,', true);
    }
  }
  
  return originalXHROpen.call(this, method, url, async, user, password);
};

// 拦截 setRequestHeader 收集头部
XMLHttpRequest.prototype.setRequestHeader = function(header, value) {
  const proxyInfo = xhrProxyMap.get(this);
  if (proxyInfo) {
    proxyInfo.headers[header] = value;
    return;
  }
  return originalXHRSetRequestHeader.call(this, header, value);
};

// 拦截 send，通过 background script 发送请求
XMLHttpRequest.prototype.send = function(body) {
  const proxyInfo = xhrProxyMap.get(this);
  
  if (proxyInfo) {
    const xhr = this;
    
    // 设置初始状态
    Object.defineProperty(xhr, 'readyState', { 
      get() { return this._readyState || 0; },
      set(value) { this._readyState = value; },
      configurable: true
    });
    
    // 生成唯一请求 ID
    const requestId = Math.random().toString(36).substr(2, 9);
    
    // 保存 XHR 对象到全局映射，以便响应时找到
    if (!window._xhrProxyMap) window._xhrProxyMap = new Map();
    window._xhrProxyMap.set(requestId, xhr);
    
    // 通过 content script 发送消息到 background
    window.dispatchEvent(new CustomEvent('PROXY_XHR_REQUEST', {
      detail: {
        requestId: requestId,
        method: proxyInfo.method,
        url: proxyInfo.url,
        headers: proxyInfo.headers,
        body: body
      }
    }));
    
    // 监听响应（只监听一次）
    const handleResponse = (event) => {
      // 检查是否是当前请求的响应
      if (event.detail.requestId !== requestId) return;
      
      window.removeEventListener('PROXY_XHR_RESPONSE', handleResponse);
      
      const { success, status, statusText, headers, body, error } = event.detail;
      
      if (success) {
        // 设置响应属性
        Object.defineProperty(xhr, 'status', { value: status, writable: false, configurable: true });
        Object.defineProperty(xhr, 'statusText', { value: statusText || '', writable: false, configurable: true });
        Object.defineProperty(xhr, 'responseText', { value: body, writable: false, configurable: true });
        Object.defineProperty(xhr, 'response', { value: body, writable: false, configurable: true });
        xhr._readyState = 4;
        
        // 触发事件
        setTimeout(() => {
          // 触发 readystatechange 事件
          if (xhr.onreadystatechange) {
            try {
              xhr.onreadystatechange.call(xhr);
            } catch (e) {
              console.error('[API代理插件] onreadystatechange 执行出错:', e);
            }
          }
          
          // 触发 load 事件
          if (xhr.onload) {
            try {
              const loadEvent = new Event('load');
              Object.defineProperty(loadEvent, 'target', { value: xhr, enumerable: true });
              xhr.onload.call(xhr, loadEvent);
            } catch (e) {
              console.error('[API代理插件] onload 执行出错:', e);
            }
          }
          
          // 触发 addEventListener 注册的事件
          try {
            // 触发 readystatechange 事件
            const readyStateEvent = new Event('readystatechange');
            Object.defineProperty(readyStateEvent, 'target', { value: xhr, enumerable: true });
            xhr.dispatchEvent(readyStateEvent);
            
            // 触发 load 事件
            const loadEvent = new Event('load');
            Object.defineProperty(loadEvent, 'target', { value: xhr, enumerable: true });
            xhr.dispatchEvent(loadEvent);
            
            // 触发 loadend 事件（某些库需要）
            const loadendEvent = new Event('loadend');
            Object.defineProperty(loadendEvent, 'target', { value: xhr, enumerable: true });
            xhr.dispatchEvent(loadendEvent);
          } catch (e) {
            console.error('[API代理插件] dispatchEvent 出错:', e);
          }
          
          // 清理
          window._xhrProxyMap.delete(requestId);
        }, 0);
        
      } else {
        // 错误处理
        console.error('[API代理插件] ❌ 请求失败:', error);
        Object.defineProperty(xhr, 'status', { value: 0, writable: false, configurable: true });
        xhr._readyState = 4;
        
        setTimeout(() => {
          if (xhr.onerror) {
            const errorEvent = new Event('error');
            xhr.onerror.call(xhr, errorEvent);
          }
          // 清理
          window._xhrProxyMap.delete(requestId);
        }, 0);
      }
    };
    
    window.addEventListener('PROXY_XHR_RESPONSE', handleResponse);
    
    return;
  }
  
  return originalXHRSend.call(this, body);
};

// 通知 content script 注入脚本已就绪（稍微延迟确保 content script 监听器已注册）
setTimeout(() => {
  window.dispatchEvent(new CustomEvent('INJECT_SCRIPT_READY'));
}, 100);

