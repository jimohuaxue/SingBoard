// Match the admin dist storage wrapper. Never copy the token into a second store.
export function authorization() {
  try {
    const auth = JSON.parse(localStorage.getItem('XBOARD_ACCESS_TOKEN'));
    if (typeof auth?.value === 'string' && (auth.expire == null || auth.expire > Date.now())) {
      return auth.value;
    }
  } catch { /* Invalid or inaccessible storage is a logged-out session. */ }
  return '';
}

export function adminApi(signal) {
  const { base_url = '/', secure_path } = window.settings;
  const prefix = secure_path.replace(/^\/+|\/+$/g, '');
  const base = new URL(base_url.replace(/\/?$/, '/') + `api/v2/${prefix}/server/`, location.origin);
  const session = authorization();
  return async function request(endpoint, body) {
    if (!session || session !== authorization()) throw new Error('登录状态已变化，请重新登录管理面板。');
    let response;
    try {
      response = await fetch(new URL(endpoint, base), {
        method: body === undefined ? 'GET' : 'POST',
        body: JSON.stringify(body), signal, mode: 'same-origin', redirect: 'error', cache: 'no-store',
        headers: {
          Authorization: session, Accept: 'application/json',
          'Content-Type': 'application/json', 'Content-Language': 'zh-CN',
        },
      });
    } catch {
      throw new Error('无法连接管理接口，请检查网络和面板地址。');
    }
    if ([401, 403, 419].includes(response.status)) throw new Error('登录已过期或无管理员权限，请重新登录。');
    const result = await response.json().catch(() => null);
    if (!response.ok || result?.status === 'fail') {
      const errors = result?.errors || result?.error;
      const detail = typeof errors === 'string' ? errors : Object.values(errors || {}).flat().find(v => typeof v === 'string');
      throw new Error(detail || result?.message || `管理接口请求失败（HTTP ${response.status}）`);
    }
    if (result?.data == null || result.data === false) throw new Error('管理接口返回异常，请检查面板版本。');
    return result.data;
  };
}

export async function fetchNodes(request) {
  const nodes = await request('manage/getNodes');
  if (!Array.isArray(nodes)) throw new Error('节点列表格式异常。');
  return nodes.filter(node => node.type === 'anytls').map(node => {
    if (typeof node.protocol_settings === 'string') {
      try { node.protocol_settings = JSON.parse(node.protocol_settings); }
      catch { node.protocol_settings = null; }
    }
    return node;
  });
}
