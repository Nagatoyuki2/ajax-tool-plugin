// 存储代理规则
let proxyRules = [];

// 更新 declarativeNetRequest 规则以添加 CORS 头
async function updateDeclarativeNetRequestRules() {
  try {
    // 清除现有规则
    const existingRules = await chrome.declarativeNetRequest.getDynamicRules();
    const ruleIdsToRemove = existingRules.map(rule => rule.id);
    
    // 创建新规则：通过 background 代理的请求不需要 declarativeNetRequest
    // 因为 background script 本身不受 CORS 限制
    // 这里保留空规则，避免之前的规则残留
    const newRules = [];
    
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: ruleIdsToRemove,
      addRules: newRules
    });
    
  } catch (error) {
    console.error('[API代理插件] ❌ 更新 CORS 规则失败:', error);
  }
}

// 监听来自content script的消息
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'updateProxyRules') {
    proxyRules = request.rules || [];
    sendResponse({ success: true });
  } else if (request.action === 'getProxyRules') {
    sendResponse({ rules: proxyRules });
  } else if (request.action === 'proxyFetch') {
    // 使用 background script 发送请求以绕过 CORS
    handleProxyFetch(request, sendResponse);
    return true; // 保持消息通道打开以支持异步响应
  }
  return false;
});

// 在 background script 中处理 fetch 请求（不受 CORS 限制）
async function handleProxyFetch(request, sendResponse) {
  const { url, options } = request;
  
  try {
    // 准备请求选项
    const fetchOptions = {
      method: options.method || 'GET',
      headers: options.headers || {}
    };
    
    // 如果有 body，添加它
    if (options.body) {
      fetchOptions.body = options.body;
    }
    
    // 强制设置 Accept-Encoding 为 identity 以避免压缩问题
    fetchOptions.headers['Accept-Encoding'] = 'identity';
    
    // 移除可能导致问题的头部
    delete fetchOptions.headers['Host'];
    delete fetchOptions.headers['Origin'];
    delete fetchOptions.headers['Referer'];
    delete fetchOptions.headers['Cookie'];
    
    // 发送真实请求
    const response = await fetch(url, fetchOptions);
    // 读取响应 - 添加错误处理
    let responseText = '';
    try {
      // 克隆响应以便可以多次读取
      const clonedResponse = response.clone();
      
      // 尝试读取为文本
      responseText = await response.text();
    } catch (textError) {
      console.error('[API代理插件] ⚠️ 读取响应文本失败:', textError);
      // 尝试读取为 blob
      try {
        const blob = await response.blob();
        responseText = await blob.text();
      } catch (blobError) {
        console.error('[API代理插件] ❌ Blob 读取也失败:', blobError);
        throw new Error('无法读取响应内容: ' + textError.message);
      }
    }
    
    // 获取响应头
    const responseHeaders = {};
    response.headers.forEach((value, key) => {
      responseHeaders[key] = value;
    });
    
    // 返回响应
    sendResponse({
      success: true,
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders,
      body: responseText,
      url: response.url
    });
    
  } catch (error) {
    console.error('[API代理插件] ❌ 请求失败:', error);
    sendResponse({
      success: false,
      error: error.message,
      stack: error.stack,
      errorType: error.constructor.name
    });
  }
}

// 初始化时加载存储的代理规则
chrome.storage.local.get(['proxyRules'], (result) => {
  proxyRules = result.proxyRules || [];
});

// 监听存储变化
chrome.storage.onChanged.addListener((changes, namespace) => {
  if (namespace === 'local' && changes.proxyRules) {
    proxyRules = changes.proxyRules.newValue || [];
  }
});

// 监听插件安装和启动
chrome.runtime.onInstalled.addListener(() => {
  updateDeclarativeNetRequestRules();
});

// 插件启动时也更新规则
chrome.runtime.onStartup.addListener(() => {
  updateDeclarativeNetRequestRules();
});

// 立即执行一次
updateDeclarativeNetRequestRules();