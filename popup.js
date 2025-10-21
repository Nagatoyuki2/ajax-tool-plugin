// 页面加载完成后初始化
document.addEventListener('DOMContentLoaded', async () => {
  await loadStatus();
  await loadRules();
  
  // 绑定按钮事件
  document.getElementById('openSettings').addEventListener('click', openSettings);
  document.getElementById('clearRules').addEventListener('click', clearRules);
  document.getElementById('resetAll').addEventListener('click', resetAll);
});

// 加载插件状态
async function loadStatus() {
  try {
    const result = await chrome.storage.local.get(['proxyRules']);
    const rules = result.proxyRules || [];
    
    const statusDiv = document.getElementById('status');
    if (rules.length > 0) {
      statusDiv.className = 'status enabled';
      statusDiv.textContent = `已启用 ${rules.length} 个代理规则`;
    } else {
      statusDiv.className = 'status disabled';
      statusDiv.textContent = '未配置代理规则';
    }
  } catch (error) {
    console.error('加载状态失败:', error);
    const statusDiv = document.getElementById('status');
    statusDiv.className = 'status disabled';
    statusDiv.textContent = '状态加载失败';
  }
}

// 加载代理规则
async function loadRules() {
  try {
    const result = await chrome.storage.local.get(['proxyRules']);
    const rules = result.proxyRules || [];
    
    const rulesContainer = document.getElementById('rules');
    
    if (rules.length === 0) {
      rulesContainer.innerHTML = '<div class="no-rules">暂无代理规则</div>';
    } else {
      rulesContainer.innerHTML = rules.map((rule, index) => `
        <div class="rule-item">
          <div class="rule-origin">规则 ${index + 1}: ${rule.origin}</div>
          <div class="rule-target">→ ${rule.target}</div>
        </div>
      `).join('');
    }
  } catch (error) {
    console.error('加载规则失败:', error);
  }
}

// 打开设置页面
function openSettings() {
  // 获取当前活动标签页
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (tabs[0]) {
      // 向content script发送消息，显示设置弹窗
      chrome.tabs.sendMessage(tabs[0].id, { action: 'showSettings' });
      // 关闭popup
      window.close();
    }
  });
}

// 清除所有规则
async function clearRules() {
  if (confirm('确定要清除所有代理规则吗？')) {
    try {
      await chrome.storage.local.remove(['proxyRules']);
      
      // 发送消息给background script清除规则
      chrome.runtime.sendMessage({
        action: 'updateProxyRules',
        rules: []
      });
      
      // 重新加载状态和规则
      await loadStatus();
      await loadRules();
      
      alert('所有代理规则已清除');
    } catch (error) {
      console.error('清除规则失败:', error);
      alert('清除规则失败，请重试');
    }
  }
}

// 重置所有配置
async function resetAll() {
  if (confirm('确定要重置清空所有配置吗？此操作将清除所有代理规则，不可恢复！')) {
    try {
      // 清空所有存储的配置
      await chrome.storage.local.clear();
      
      // 发送消息给background script清空规则
      chrome.runtime.sendMessage({
        action: 'updateProxyRules',
        rules: []
      });
      
      // 重新加载状态和规则
      await loadStatus();
      await loadRules();
      
      alert('所有配置已重置清空！');
    } catch (error) {
      console.error('重置配置失败:', error);
      alert('重置失败，请重试');
    }
  }
}
