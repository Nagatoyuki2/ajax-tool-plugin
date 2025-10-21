// ==================== 注入脚本到页面上下文 ====================
// 创建 script 元素并注入 inject.js
function injectScript() {
  const script = document.createElement('script');
  script.src = chrome.runtime.getURL('inject.js');
  script.onload = function() {
    this.remove();
  };
  (document.head || document.documentElement).appendChild(script);
}

// 立即注入（document_start 阶段）
injectScript();

// 存储待发送的规则
let pendingRules = null;

// 发送代理规则到注入脚本
function sendRulesToInjectedScript(rules) {
  pendingRules = rules;
  window.dispatchEvent(new CustomEvent('PROXY_RULES_UPDATE', {
    detail: rules
  }));
}

// 监听注入脚本就绪事件，在就绪后重新发送规则
window.addEventListener('INJECT_SCRIPT_READY', () => {
  if (pendingRules) {
    window.dispatchEvent(new CustomEvent('PROXY_RULES_UPDATE', {
      detail: pendingRules
    }));
  }
});

// 监听来自 inject.js 的 XHR 代理请求
window.addEventListener('PROXY_XHR_REQUEST', async (event) => {
  const { requestId, method, url, headers, body } = event.detail;
  
  // 提取重写路径用于标识
  const urlObj = new URL(url);
  const pathParts = urlObj.pathname.split('/');
  const rewriteIdentifier = pathParts[1] || 'unknown'; // 如 /vega/v1/sum -> vega
  
  // 为每个请求创建独立的日志标识
  const timestamp = new Date().toLocaleTimeString();
  const requestId_short = requestId.substring(0, 6);
  const apiPath = `/${rewriteIdentifier}${urlObj.pathname.substring(urlObj.pathname.indexOf('/', 1))}`;
  
  // 安全解析请求体
  let parsedBody = null;
  if (body) {
    try {
      parsedBody = typeof body === 'string' ? JSON.parse(body) : body;
    } catch (e) {
      parsedBody = body; // 如果解析失败，显示原始内容
    }
  }
  
  // 简洁输出：只显示URL、请求参数和响应数据
  console.log(`${apiPath} 请求参数:`, parsedBody);
  
  try {
    // 发送消息到 background script
    const response = await chrome.runtime.sendMessage({
      action: 'proxyFetch',
      url: url,
      options: {
        method: method,
        headers: headers,
        body: body
      }
    });
    
    // 输出响应信息
    if (response.success) {
      // 安全解析响应体
      let parsedResponseBody = null;
      if (response.body) {
        try {
          parsedResponseBody = JSON.parse(response.body);
        } catch (e) {
          parsedResponseBody = response.body; // 如果解析失败，显示原始内容
        }
      }
      console.log(`${apiPath} 响应数据:`, parsedResponseBody);
    } else {
      console.error(`${apiPath} 请求失败:`, response.error);
    }
    
    // 通过自定义事件发送响应回 inject.js
    window.dispatchEvent(new CustomEvent('PROXY_XHR_RESPONSE', {
      detail: {
        requestId: requestId,
        url: url,
        success: response.success,
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
        body: response.body,
        error: response.error
      }
    }));
    
  } catch (error) {
    console.error(`${apiPath} Content 发送消息失败:`, error);
    
    // 发送错误响应
    window.dispatchEvent(new CustomEvent('PROXY_XHR_RESPONSE', {
      detail: {
        requestId: requestId,
        url: url,
        success: false,
        error: error.message
      }
    }));
  }
});

// ==================== 配置和常量 ====================
const CONFIG = {
  BUTTON_SIZE: 40,
  BUTTON_POSITION: { top: '50%', right: '20px' },
  // 允许显示插件的域名列表
  ENABLED_DOMAINS: ['8.140.35.102']
};


// ==================== 代理核心模块 ====================
const ProxyCore = {
  rules: [],
  stats: {
    totalRequests: 0,
    proxiedRequests: 0,
    successfulProxies: 0,
    failedProxies: 0,
    unmatchedRequests: 0
  },
  
  // 初始化代理规则
  async init() {
    try {
      const result = await chrome.storage.local.get(['proxyRules']);
      this.rules = result.proxyRules || [];
    } catch (error) {
      console.error('[API代理插件] 加载代理规则失败:', error);
    }
  },
  
  // 检查URL是否匹配代理规则
  shouldProxy(url) {
    
    try {
      const urlObj = new URL(url);
      const pathname = urlObj.pathname;
      
      
      for (const rule of this.rules) {
        
        if (!rule.enabled && rule.enabled !== undefined) {
          continue;
        }
        
        // 检查路径前缀是否匹配
        if (pathname.startsWith(rule.pathPrefix)) {
          return rule;
        }
      }
      
      return null;
    } catch (error) {
      console.error('[API代理插件] URL解析错误:', error);
      return null;
    }
  },
  
  // 替换URL并重写路径
  replaceUrl(url, rule) {
    try {
      const urlObj = new URL(url);
      
      // 获取路径和查询参数
      let newPath = urlObj.pathname;
      
      // 如果配置了路径重写
      if (rule.rewritePath) {
        // 移除匹配的前缀，替换为新的路径
        newPath = newPath.replace(new RegExp(`^${rule.pathPrefix}`), rule.rewritePath);
      } else {
        // 如果没有配置重写，移除前缀
        newPath = newPath.replace(new RegExp(`^${rule.pathPrefix}`), '');
        // 如果新路径不以/开头，添加/
        if (!newPath.startsWith('/')) {
          newPath = '/' + newPath;
        }
      }
      
      // 构建新的localhost URL
      const newUrl = `http://localhost:${rule.targetPort}${newPath}${urlObj.search}${urlObj.hash}`;
      
      
      return newUrl;
    } catch (error) {
      console.error('[API代理插件] URL替换错误:', error);
      return url;
    }
  },
  
  // 更新统计信息
  updateStats(type, success = null) {
    this.stats.totalRequests++;
    
    switch (type) {
      case 'proxied':
        this.stats.proxiedRequests++;
        if (success === true) {
          this.stats.successfulProxies++;
        } else if (success === false) {
          this.stats.failedProxies++;
        }
        break;
      case 'unmatched':
        this.stats.unmatchedRequests++;
        break;
    }
  },
  
  // 打印统计信息
  printStats() {
    const successRate = this.stats.proxiedRequests > 0 
      ? Math.round((this.stats.successfulProxies / this.stats.proxiedRequests) * 100)
      : 0;
    
  },
  
  // 重置统计
  resetStats() {
    this.stats = {
      totalRequests: 0,
      proxiedRequests: 0,
      successfulProxies: 0,
      failedProxies: 0,
      unmatchedRequests: 0
    };
  }
};

// ==================== 请求拦截模块（已废弃，实际拦截在inject.js中完成）====================
// 保留空的 RequestInterceptor 以兼容现有代码
const RequestInterceptor = {
  init() {
    // 实际拦截逻辑已移至 inject.js
  }
};

// ==================== 站点检查模块 ====================
const SiteChecker = {
  // 检查当前站点是否允许显示插件
  isEnabledSite() {
    const currentHost = window.location.hostname;
    const currentOrigin = window.location.origin;
    
    // 特殊处理 file:// 协议
    if (currentOrigin.startsWith('file://')) {
      return CONFIG.ENABLED_DOMAINS.some(domain => {
        return domain === 'file://' || currentOrigin.includes(domain);
      });
    }
    
    // 检查是否匹配域名或完整 origin
    return CONFIG.ENABLED_DOMAINS.some(domain => {
      return currentHost === domain || 
             currentHost.includes(domain) || 
             currentOrigin.includes(domain);
    });
  }
};

// ==================== UI管理模块 ====================
const UIManager = {
// 创建悬浮按钮
  createFloatingButton() {
  if (document.getElementById('proxy-floating-btn')) {
    return;
  }

  const button = document.createElement('button');
  button.id = 'proxy-floating-btn';
    button.innerHTML = `
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 2L2 7l10 5 10-5-10-5z"></path>
        <path d="M2 17l10 5 10-5"></path>
        <path d="M2 12l10 5 10-5"></path>
      </svg>
    `;
    button.title = 'API代理设置 (Proxy)';
  button.style.cssText = `
    position: fixed;
      bottom: 24px;
      right: 24px;
      width: 48px;
      height: 48px;
      background: rgba(255, 255, 255, 0.9);
      backdrop-filter: blur(10px);
      border: 1px solid rgba(0, 0, 0, 0.1);
      border-radius: 12px;
      color: #333;
    cursor: pointer;
      z-index: 999999;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1);
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
    `;

    button.addEventListener('click', () => this.showModal());
    
    button.addEventListener('mouseenter', function() {
      this.style.transform = 'translateY(-2px)';
      this.style.boxShadow = '0 4px 16px rgba(0, 0, 0, 0.12)';
      this.style.background = 'rgba(255, 255, 255, 1)';
    });
    
    button.addEventListener('mouseleave', function() {
      this.style.transform = 'translateY(0)';
      this.style.boxShadow = '0 2px 8px rgba(0, 0, 0, 0.08)';
      this.style.background = 'rgba(255, 255, 255, 0.9)';
    });
    
    button.addEventListener('mousedown', function() {
      this.style.transform = 'translateY(0) scale(0.95)';
    });
    
    button.addEventListener('mouseup', function() {
      this.style.transform = 'translateY(-2px) scale(1)';
    });
    
  document.body.appendChild(button);
  },

// 创建模态框
  createModal() {
  if (document.getElementById('proxyModal')) {
    return;
  }

  const modal = document.createElement('div');
  modal.id = 'proxyModal';
  modal.className = 'proxy-modal';
  modal.innerHTML = `
    <div class="proxy-modal-content">
      <span class="proxy-close">&times;</span>
        <h2>🌐 API代理设置（路径重写）</h2>
        <div class="proxy-help-text">
          <p>💡 <strong>工作原理：</strong>匹配路径前缀，代理到本地并重写路径</p>
          <p>📝 <strong>示例：</strong><code>/api/marketing-data</code> → <code>localhost:8087/vega</code></p>
          <p>🔄 <strong>效果：</strong><code>/api/marketing-data/v1/sum</code> → <code>localhost:8087/vega/v1/sum</code></p>
        </div>
        <div id="proxyRules"></div>
        <button id="addRuleBtn" class="proxy-add-rule-btn">+ 添加代理规则</button>
        <br><br>
        <button id="saveBtn" class="proxy-save-btn">💾 保存设置</button>
        <button id="resetBtn" class="proxy-reset-btn">🗑️ 重置清空</button>
    </div>
  `;

  document.body.appendChild(modal);

  // 绑定事件
    modal.querySelector('.proxy-close').addEventListener('click', () => this.hideModal());
    modal.querySelector('#addRuleBtn').addEventListener('click', () => this.addProxyRule());
    modal.querySelector('#saveBtn').addEventListener('click', () => this.saveProxyRules());
    modal.querySelector('#resetBtn').addEventListener('click', () => this.resetProxyRules());
    
  modal.addEventListener('click', (e) => {
    if (e.target === modal) {
        this.hideModal();
    }
  });
    
  },

// 显示模态框
  showModal() {
  const modal = document.getElementById('proxyModal');
  if (modal) {
    modal.style.display = 'block';
      this.loadProxyRules();
  }
  },

// 隐藏模态框
  hideModal() {
  const modal = document.getElementById('proxyModal');
  if (modal) {
    modal.style.display = 'none';
  }
  },

// 添加代理规则
  addProxyRule(rule = null) {
  const rulesContainer = document.getElementById('proxyRules');
  const ruleCount = rulesContainer.children.length;
  
  const ruleDiv = document.createElement('div');
  ruleDiv.className = 'proxy-rule';
  ruleDiv.innerHTML = `
    <div class="proxy-rule-header">
      <span class="proxy-rule-number">规则 ${ruleCount + 1}</span>
        <label class="proxy-rule-toggle">
          <input type="checkbox" class="rule-enabled" ${rule && rule.enabled === false ? '' : 'checked'}>
          <span>启用</span>
        </label>
        <button class="proxy-remove-rule">删除</button>
    </div>
    <div class="proxy-form-group">
        <label>匹配路径前缀 🎯</label>
        <input type="text" placeholder="例如: /api/marketing-data" class="path-prefix-input" value="${rule ? rule.pathPrefix : ''}">
        <small class="help-text">匹配以此开头的所有请求路径</small>
      </div>
      <div class="proxy-form-group">
        <label>重写为 ✏️</label>
        <input type="text" placeholder="例如: /vega（留空则移除前缀）" class="rewrite-path-input" value="${rule ? (rule.rewritePath || '') : '/vega'}">
        <small class="help-text">重写后的路径前缀</small>
      </div>
      <div class="proxy-form-group">
        <label>目标地址 🌐</label>
        <input type="text" placeholder="例如: http://8.140.35.102 或 http://localhost:8087" class="target-url-input" value="${rule ? (rule.targetUrl || (rule.targetPort ? `http://localhost:${rule.targetPort}` : '')) : 'http://localhost:8087'}">
        <small class="help-text">完整的目标 URL（包括协议、IP/域名、端口）</small>
      </div>
      <div class="proxy-rule-preview">
        <strong>预览效果：</strong>
        <div class="preview-text">
          <span class="origin-preview">${rule ? rule.pathPrefix : '[路径前缀]'}/v1/data</span>
          <span class="arrow">→</span>
          <span class="target-preview">${rule ? (rule.targetUrl || `http://localhost:${rule.targetPort || '[端口]'}`) : 'http://[目标地址]'}${rule && rule.rewritePath ? rule.rewritePath : ''}/v1/data</span>
    </div>
    </div>
  `;
    
    // 绑定删除按钮
    const removeBtn = ruleDiv.querySelector('.proxy-remove-rule');
    removeBtn.addEventListener('click', () => {
      ruleDiv.remove();
      this.updateRuleNumbers();
    });
    
    // 绑定输入实时预览
    const pathPrefixInput = ruleDiv.querySelector('.path-prefix-input');
    const rewritePathInput = ruleDiv.querySelector('.rewrite-path-input');
    const targetUrlInput = ruleDiv.querySelector('.target-url-input');
    const originPreview = ruleDiv.querySelector('.origin-preview');
    const targetPreview = ruleDiv.querySelector('.target-preview');
    
    const updatePreview = () => {
      const prefix = pathPrefixInput.value || '[路径前缀]';
      const rewrite = rewritePathInput.value || '';
      const targetUrl = targetUrlInput.value || 'http://[目标地址]';
      
      originPreview.textContent = `${prefix}/v1/data`;
      targetPreview.textContent = `${targetUrl}${rewrite}/v1/data`;
    };
    
    pathPrefixInput.addEventListener('input', updatePreview);
    rewritePathInput.addEventListener('input', updatePreview);
    targetUrlInput.addEventListener('input', updatePreview);
  
  rulesContainer.appendChild(ruleDiv);
  },

// 更新规则编号
  updateRuleNumbers() {
  const rules = document.querySelectorAll('.proxy-rule');
  rules.forEach((rule, index) => {
    const numberSpan = rule.querySelector('.proxy-rule-number');
    if (numberSpan) {
      numberSpan.textContent = `规则 ${index + 1}`;
    }
  });
  },

// 保存代理规则
  async saveProxyRules() {
  const rules = [];
  const ruleElements = document.querySelectorAll('.proxy-rule');
  
    let hasError = false;
  ruleElements.forEach((ruleElement, index) => {
      const pathPrefix = ruleElement.querySelector('.path-prefix-input').value.trim();
      const rewritePath = ruleElement.querySelector('.rewrite-path-input').value.trim();
      const targetUrl = ruleElement.querySelector('.target-url-input').value.trim();
      const enabled = ruleElement.querySelector('.rule-enabled').checked;
      
      if (!pathPrefix) {
        alert(`规则 ${index + 1}: 路径前缀不能为空`);
        hasError = true;
        return;
      }
      
      if (!pathPrefix.startsWith('/')) {
        alert(`规则 ${index + 1}: 路径前缀必须以 / 开头`);
        hasError = true;
        return;
      }
      
      if (!targetUrl) {
        alert(`规则 ${index + 1}: 目标地址不能为空`);
        hasError = true;
        return;
      }
      
      // 验证目标地址格式
      if (!targetUrl.startsWith('http://') && !targetUrl.startsWith('https://')) {
        alert(`规则 ${index + 1}: 目标地址必须以 http:// 或 https:// 开头`);
        hasError = true;
        return;
      }
      
      if (rewritePath && !rewritePath.startsWith('/')) {
        alert(`规则 ${index + 1}: 重写路径必须以 / 开头`);
        hasError = true;
        return;
      }
      
      rules.push({
        id: `rule_${Date.now()}_${index}`,
        pathPrefix,
        rewritePath: rewritePath || null,
        targetUrl,
        enabled
      });
    });

    if (hasError) return;

    try {
    await chrome.storage.local.set({ proxyRules: rules });
    chrome.runtime.sendMessage({
      action: 'updateProxyRules',
        rules
      });

      // 立即更新当前页面的代理规则
      ProxyCore.rules = rules;
      
      // 发送规则到注入脚本
      sendRulesToInjectedScript(rules);
      
      alert(`✅ 代理规则保存成功！\n已配置 ${rules.length} 个代理规则。\n\n请刷新页面使规则生效。`);
      this.hideModal();
      
      // 提示用户刷新页面
      if (confirm('是否立即刷新页面使规则生效？')) {
        window.location.reload();
      }
  } catch (error) {
      console.error('[API代理插件] 保存代理规则失败:', error);
      alert('❌ 保存失败，请重试');
  }
  },

// 重置代理规则
  async resetProxyRules() {
  if (confirm('确定要重置清空所有代理规则吗？此操作不可恢复！')) {
    try {
      await chrome.storage.local.remove(['proxyRules']);
      chrome.runtime.sendMessage({
        action: 'updateProxyRules',
        rules: []
      });
      
        ProxyCore.rules = [];
      const rulesContainer = document.getElementById('proxyRules');
      rulesContainer.innerHTML = '';
        this.addProxyRule();
        
        alert('✅ 所有代理规则已清空！');
    } catch (error) {
        console.error('[API代理插件] 重置代理规则失败:', error);
        alert('❌ 重置失败，请重试');
    }
  }
  },

// 加载代理规则
  async loadProxyRules() {
  try {
    const result = await chrome.storage.local.get(['proxyRules']);
    const rules = result.proxyRules || [];
    
    const rulesContainer = document.getElementById('proxyRules');
    rulesContainer.innerHTML = '';
    
    if (rules.length === 0) {
        this.addProxyRule();
      } else {
        rules.forEach(rule => this.addProxyRule(rule));
      }
    } catch (error) {
      console.error('[API代理插件] 加载代理规则失败:', error);
    }
  },

  // 初始化UI
  init() {
    this.createFloatingButton();
    this.createModal();
  }
};


// ==================== 消息监听 ====================
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'updateProxyRules') {
    ProxyCore.rules = request.rules || [];
    sendResponse({ success: true });
  } else if (request.action === 'showSettings') {
    UIManager.showModal();
  }
});

// 监听存储变化，自动同步规则
chrome.storage.onChanged.addListener((changes, namespace) => {
  if (namespace === 'local' && changes.proxyRules) {
    ProxyCore.rules = changes.proxyRules.newValue || [];
    sendRulesToInjectedScript(ProxyCore.rules);
  }
});

// 注意：我们现在使用简单的URL替换，不需要复杂的消息传递

// ==================== 初始化 ====================
async function initializeProxy() {
  // 检查是否在允许的站点
  if (!SiteChecker.isEnabledSite()) {
    return;
  }
  
  try {
    // 初始化请求拦截器
    RequestInterceptor.init();
    
    // 加载代理规则
    await ProxyCore.init();
    
    // 将规则发送到注入脚本
    sendRulesToInjectedScript(ProxyCore.rules);
    
    // 等待DOM就绪后再初始化UI
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
        UIManager.init();
  });
} else {
      UIManager.init();
    }
  } catch (error) {
    console.error('[API代理插件] 初始化失败:', error);
  }
}

// 启动插件
initializeProxy();
