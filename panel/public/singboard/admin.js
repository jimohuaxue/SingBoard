import { adminApi, authorization, fetchNodes } from './api.js';
import { editNode, securityOf } from './editor.js';

const launcher = document.createElement('button');
launcher.id = 'singboard-open';
launcher.type = 'button';
launcher.setAttribute('aria-haspopup', 'dialog');
launcher.setAttribute('aria-label', 'SingBoard 节点管理');
launcher.innerHTML = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
  <rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h2m-2 11h2"/>
</svg>SingBoard<span>节点管理</span>`;
launcher.addEventListener('click', openManager);

// The hash router replaces the header on navigation. Keep the dialog outside React.
function mount() {
  const header = document.querySelector('#content [class~="h-[var(--header-height)]"]');
  if (!authorization() || location.hash.startsWith('#/sign-in')) {
    launcher.remove();
    document.getElementById('singboard')?.close();
    return;
  }
  if (launcher.parentNode === (header || document.body)) return;
  if (header) header.insertBefore(launcher, header.lastElementChild);
  else document.body.append(launcher);
}
new MutationObserver(() => {
  if (!launcher.isConnected || launcher.parentNode === document.body) mount();
}).observe(document.getElementById('root'), { childList: true, subtree: true });
window.addEventListener('hashchange', mount);
window.addEventListener('storage', event => {
  if (!event.key || event.key === 'XBOARD_ACCESS_TOKEN') {
    document.getElementById('singboard')?.close();
    mount();
  }
});
mount();

function openManager() {
  if (!authorization()) return mount();
  const dialog = document.createElement('dialog');
  dialog.id = 'singboard';
  dialog.lang = 'zh-CN';
  dialog.setAttribute('aria-labelledby', 'sb-title');
  dialog.innerHTML = `
    <header><h2 id="sb-title">SingBoard <small>节点管理</small></h2>
      <button type="button" class="sb-close" aria-label="关闭">×</button></header>
    <div class="sb-view"></div>`;
  const view = dialog.querySelector('.sb-view');
  const controller = new AbortController();
  const request = adminApi(controller.signal);
  dialog.addEventListener('close', () => {
    controller.abort();
    dialog.remove();
  });
  dialog.querySelector('.sb-close').onclick = () => dialog.close();
  document.body.append(dialog);
  dialog.showModal();
  let nodes, machines, groups;
  let machineView = false;
  load();

  async function load(saved = false) {
    view.innerHTML = '<p role="status">正在加载节点和机器…</p>';
    try {
      [nodes, machines, groups] = await Promise.all([
        fetchNodes(request), request('machine/fetch'), request('group/fetch'),
      ]);
      if (![machines, groups].every(Array.isArray)) throw new Error('机器或权限组列表格式异常。');
      showList(saved);
    } catch (error) {
      view.innerHTML = '<p role="alert"></p><button type="button">重试</button>';
      view.querySelector('p').textContent = (saved ? '节点已保存，但刷新失败：' : '') + error.message;
      view.querySelector('button').onclick = () => load();
    }
  }

  function showList(saved = false) {
    view.innerHTML = `
      <div class="sb-tools sb-tabs">
        <button type="button" class="sb-nodes" aria-pressed="${!machineView}">AnyTLS 节点</button>
        <button type="button" class="sb-machines" aria-pressed="${machineView}">机器</button>
        <button type="button" class="sb-refresh">刷新</button>
        <button type="button" class="sb-add sb-primary">添加节点</button></div>
      <div class="sb-scroll"><table><thead><tr>
        <th>节点名称 / 地址</th><th>安全模式</th><th>所属机器</th><th>倍率</th><th>状态</th><th>操作</th>
      </tr></thead><tbody></tbody></table></div>`;
    view.querySelector('.sb-refresh').onclick = () => load();
    view.querySelector('.sb-nodes').onclick = () => { machineView = false; showList(); };
    view.querySelector('.sb-machines').onclick = () => { machineView = true; showList(); };
    if (machineView) {
      view.querySelector('.sb-add').remove();
      return showMachines(view.querySelector('.sb-scroll'), machines, request);
    }
    const edit = node => editNode(view, {
      node, request, machines, groups, back: () => showList(), saved: () => load(true),
    });
    view.querySelector('.sb-add').onclick = () => edit();
    if (saved) {
      const message = document.createElement('p');
      message.setAttribute('role', 'status');
      message.textContent = '节点已保存。';
      view.querySelector('.sb-tools').after(message);
    }
    const body = view.querySelector('tbody');
    for (const node of nodes) {
      const row = body.insertRow();
      const label = row.insertCell();
      label.textContent = node.name;
      const sub = document.createElement('small');
      sub.textContent = `${node.host}:${node.port}`;
      label.append(sub);
      const security = securityOf(node.protocol_settings);
      row.insertCell().textContent = security === 'reality' ? 'AnyReality' : security === 'tls' ? 'TLS' : '配置异常';
      row.insertCell().textContent = machines.find(m => m.id === node.machine_id)?.name || (node.machine_id ? `#${node.machine_id}` : '未绑定');
      row.insertCell().textContent = `${node.rate}×`;
      const status = row.insertCell();
      status.textContent = `${node.enabled == null ? '独立' : node.enabled ? '启用' : '停用'} · ${node.show ? '显示' : '隐藏'}`;
      if (node.enabled) status.className = 'sb-active';
      const button = document.createElement('button');
      button.className = 'sb-edit';
      button.textContent = '编辑';
      button.disabled = !security || !node.id;
      button.setAttribute('aria-label', '编辑 ' + node.name);
      button.onclick = () => edit(node);
      row.insertCell().append(button);
    }
    if (!nodes.length) {
      const cell = body.insertRow().insertCell();
      cell.colSpan = 6;
      cell.textContent = '暂无 AnyTLS 节点。';
    }
  }
}

function showMachines(list, machines, request) {
  list.replaceChildren();
  if (!machines.length) list.textContent = '暂无机器，请先在原面板的「机器管理」中创建。';
  for (const machine of machines) {
    const item = document.createElement('article');
    item.innerHTML = `<div class="sb-machine"><div><b></b><small></small></div>
      <button type="button" class="sb-command" aria-expanded="false">绑定命令</button></div>
      <div class="sb-output" hidden></div>`;
    item.querySelector('b').textContent = `${machine.name} · #${machine.id}`;
    const seen = machine.last_seen_at ? new Date(machine.last_seen_at * 1000).toLocaleString('zh-CN') : '暂无记录';
    const state = item.querySelector('small');
    state.textContent = `${machine.is_active ? '启用' : '停用'} · ${machine.servers_count} 个节点 · 最近心跳：${seen}`;
    const output = item.querySelector('.sb-output');
    const button = item.querySelector('.sb-command');
    button.onclick = async () => {
      output.hidden = !output.hidden;
      button.setAttribute('aria-expanded', String(!output.hidden));
      button.textContent = output.hidden ? '绑定命令' : '收起命令';
      if (output.hidden) return output.replaceChildren();
      output.textContent = '正在获取绑定命令…';
      button.disabled = true;
      try {
        const { command } = await request(`machine/installCommand?id=${encodeURIComponent(machine.id)}`);
        // Refuse the old installer response, which embedded the machine token.
        if (typeof command !== 'string' || !/^(sudo )?bash installer\/install\.sh --managed --panel /.test(command)
          || !command.endsWith(` --machine-id ${machine.id}`) || /--token|[\r\n]/i.test(command)) {
          throw new Error('绑定命令格式不符合 SingBoard 要求，请确认后端已更新。');
        }
        output.innerHTML = '<code></code><small>在 SingBoard 项目目录执行。机器令牌请从原面板的「机器管理」单独获取。</small>';
        output.querySelector('code').textContent = command;
        if (!/ --panel '?https:\/\//i.test(command) || /https:\/\/(?:localhost|127\.|\[::1\])/i.test(command)) {
          const hint = document.createElement('p');
          hint.setAttribute('role', 'alert');
          hint.textContent = '当前地址仅供预览。请先在站点设置中填写节点可访问的 HTTPS 面板地址，再刷新获取绑定命令。';
          output.prepend(hint);
        }
      } catch (error) {
        output.innerHTML = '<p role="alert"></p>';
        output.firstChild.textContent = error.message;
      } finally {
        button.disabled = false;
      }
    };
    list.append(item);
  }
}
