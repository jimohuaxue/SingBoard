import { fetchNodes } from './api.js';

const defaultPadding = [
  'stop=8', '0=30-30', '1=100-400', '2=400-500,c,500-1000,c,500-1000,c,500-1000,c,500-1000',
  '3=9-9,500-1000', '4=500-1000', '5=500-1000', '6=500-1000', '7=500-1000',
];

const markup = `
  <div class="sb-tools"><strong>添加 AnyTLS 节点</strong><small>sing-box</small></div>
  <form autocomplete="off" novalidate>
    <div class="sb-scroll sb-columns">
      <section>
        <h3>连接与权限</h3>
        <label>节点名称<input name="name" maxlength="255" required placeholder="例如：东京 01"></label>
        <label>连接地址<input name="host" maxlength="255" required spellcheck="false" placeholder="域名或 IP，不含端口"></label>
        <div class="sb-pair">
          <label>连接端口<input name="port" type="number" min="1" max="65535" required value="443"></label>
          <label>监听端口<input name="server_port" type="number" min="1" max="65535" required value="443"></label>
        </div>
        <div class="sb-pair">
          <label>所属机器<select name="machine_id"><option value="">不绑定</option></select></label>
          <label>流量倍率 ×<input name="rate" type="number" min="0" max="999999.99" step="0.01" value="1" required></label>
        </div>
        <fieldset><legend>权限组 <small>可多选</small></legend><div class="sb-groups"></div></fieldset>
        <div class="sb-checks">
          <label><input type="checkbox" name="show">在订阅中显示</label>
          <label><input type="checkbox" name="enabled" disabled>在机器上启用</label>
        </div>
      </section>
      <section>
        <h3>安全模式</h3>
        <div role="radiogroup" aria-label="安全模式" class="sb-mode">
          <label><input type="radio" name="security" value="tls" checked>TLS</label>
          <label><input type="radio" name="security" value="reality">REALITY · AnyReality</label>
        </div>
        <label class="sb-warning" hidden><input name="confirm_switch" type="checkbox"><span></span></label>
        <fieldset class="sb-tls">
          <label>服务器名称（SNI）<input name="tls_name" placeholder="默认使用连接地址" spellcheck="false"></label>
          <label>TLS 证书<select name="cert_mode">
            <option value="none">使用机器上已配置的证书</option>
            <option value="file">指定机器上的证书和私钥路径</option>
          </select></label>
          <fieldset class="sb-files" hidden>
            <label>证书文件路径<input name="cert_file" placeholder="/etc/ssl/fullchain.pem" spellcheck="false"></label>
            <label>私钥文件路径<input name="key_file" placeholder="/etc/ssl/privkey.pem" spellcheck="false"></label>
          </fieldset>
          <label><input type="checkbox" name="allow_insecure">跳过证书验证（不安全）</label>
        </fieldset>
        <fieldset class="sb-reality" hidden disabled>
          <div class="sb-pair">
            <label>握手目标（SNI）<input name="server_name" required maxlength="253" placeholder="目标域名" spellcheck="false"></label>
            <label>目标端口<input name="target_port" type="number" min="1" max="65535" required value="443"></label>
          </div>
          <div class="sb-keyline"><small class="sb-utls"></small><button type="button" class="sb-generate">生成密钥与 Short ID</button></div>
          <label>私钥<input type="password" name="private_key" autocomplete="new-password" spellcheck="false" placeholder="生成或粘贴服务器私钥"></label>
          <label>公钥<input name="public_key" spellcheck="false" placeholder="对应的客户端公钥"></label>
          <label>Short ID<input name="short_id" spellcheck="false" placeholder="2–16 位十六进制，长度为偶数"></label>
        </fieldset>
        <details><summary>填充规则（Padding）</summary><label>每行一条<textarea name="padding_scheme" rows="5" spellcheck="false"></textarea></label></details>
      </section>
    </div>
    <footer><p role="alert"></p><button type="button" class="sb-back">取消</button>
      <button type="submit" class="sb-primary">保存节点</button></footer>
  </form>`;

function validKeys({ private_key, public_key, short_id }) {
  return [private_key, public_key].every(key => /^[A-Za-z0-9_-]{43}$/.test(key)) && /^(?:[a-fA-F0-9]{2}){1,8}$/.test(short_id);
}

export function securityOf(settings) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return null;
  if (settings.security === 'reality') return 'reality';
  // Only the original AnyTLS schema may omit security. Never infer TLS from a damaged REALITY record.
  if (settings.reality_settings?.private_key || settings.reality_settings?.public_key) return null;
  return settings.security == null || settings.security === 'tls' ? 'tls' : null;
}

export function editNode(view, { node, request, machines, groups, back, saved }) {
  view.innerHTML = markup;
  const settings = node?.protocol_settings ?? {};
  const original = securityOf(settings);
  const fingerprint = settings.utls?.fingerprint || 'chrome';
  const form = view.querySelector('form');
  const fields = form.elements;
  const error = form.querySelector('[role=alert]');
  const generate = form.querySelector('.sb-generate');
  const submit = form.querySelector('[type=submit]');
  const get = name => fields[name].value.trim();
  const identity = () => ({ private_key: get('private_key'), public_key: get('public_key'), short_id: get('short_id') });
  const real = () => fields.security.value === 'reality';
  form.querySelector('.sb-utls').textContent = `uTLS · ${fingerprint}`;
  fields.padding_scheme.value = (settings.padding_scheme ?? defaultPadding).join('\n');
  for (const machine of machines) {
    const option = new Option(machine.name + (machine.is_active ? '' : '（停用）'), machine.id);
    option.disabled = !machine.is_active && machine.id !== node?.machine_id;
    fields.machine_id.add(option);
  }
  fields.machine_id.onchange = () => {
    fields.enabled.disabled = !get('machine_id');
    fields.enabled.checked = !!get('machine_id');
  };
  const choices = form.querySelector('.sb-groups');
  const selected = (node?.group_ids ?? []).map(String);
  const missing = selected.filter(id => !groups.some(group => String(group.id) === id));
  for (const group of [...groups, ...missing.map(id => ({ id, name: `已失效 #${id}` }))]) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.name = 'group_ids';
    input.value = group.id;
    input.checked = selected.includes(input.value);
    label.append(input, group.name);
    choices.append(label);
  }
  if (!choices.childElementCount) choices.textContent = '暂无权限组，请先在原面板创建。';
  if (node) {
    view.querySelector('strong').textContent = `编辑 AnyTLS 节点 #${node.id}`;
    if (node.machine_id && !machines.some(m => m.id === node.machine_id)) {
      fields.machine_id.add(new Option(`不可用 #${node.machine_id}`, node.machine_id));
    }
    for (const name of ['name', 'host', 'port', 'server_port', 'rate', 'machine_id']) {
      fields[name].value = node[name] ?? '';
    }
    fields.enabled.disabled = !node.machine_id;
    fields.enabled.checked = !!node.enabled;
    fields.show.checked = !!node.show;
    fields.security.value = original;
    if (original === 'reality') {
      const reality = settings.reality_settings ?? {};
      for (const name of ['server_name', 'private_key', 'public_key', 'short_id']) fields[name].value = reality[name] ?? '';
      fields.target_port.value = reality.server_port ?? 443;
      generate.textContent = '重新生成密钥与 Short ID';
    } else {
      fields.tls_name.value = settings.tls?.server_name ?? '';
      fields.allow_insecure.checked = !!settings.tls?.allow_insecure;
      const cert = node.cert_config;
      const mode = cert?.cert_mode || cert?.mode;
      if (mode === 'file' && cert.cert_file && cert.key_file) {
        fields.cert_mode.value = 'file';
        fields.cert_file.value = cert.cert_file;
        fields.key_file.value = cert.key_file;
      } else if (mode && mode !== 'none') {
        fields.cert_mode.add(new Option(`保留现有证书配置（${mode}）`, 'keep', true, true));
      }
    }
  }
  fields.cert_mode.onchange = () => {
    form.querySelector('.sb-files').hidden = get('cert_mode') !== 'file';
  };
  fields.cert_mode.onchange();
  const changed = () => node && original !== fields.security.value;
  function switchMode() {
    const tls = form.querySelector('.sb-tls');
    const reality = form.querySelector('.sb-reality');
    tls.hidden = tls.disabled = real();
    reality.hidden = reality.disabled = !real();
    const warning = form.querySelector('.sb-warning');
    warning.hidden = !changed();
    fields.confirm_switch.checked = false;
    warning.querySelector('span').textContent = real()
      ? '确认切换到 REALITY，移除原 TLS 证书配置。客户端需更新订阅。'
      : '确认降级到 TLS，移除 REALITY 密钥。需配置证书并更新订阅。';
    error.textContent = '';
  }
  switchMode();
  for (const radio of fields.security) radio.onchange = switchMode;
  form.querySelector('.sb-back').onclick = back;
  generate.onclick = async () => {
    if (Object.values(identity()).some(Boolean) && !confirm('替换现有密钥和 Short ID？保存后，客户端需更新订阅。')) return;
    error.textContent = '';
    submit.disabled = generate.disabled = true;
    generate.textContent = '正在生成…';
    try {
      const keys = await request('manage/realityKey', {});
      if (!validKeys(keys)) throw new Error('密钥响应格式不正确，请检查面板版本。');
      for (const name of Object.keys(identity())) fields[name].value = keys[name];
    } catch (reason) {
      error.textContent = `生成失败：${reason.message}`;
    } finally {
      submit.disabled = generate.disabled = false;
      generate.textContent = '重新生成密钥与 Short ID';
    }
  };

  function validate() {
    if (changed() && !fields.confirm_switch.checked) return ['confirm_switch', '请先确认安全模式变更。'];
    if (!get('name')) return ['name', '请填写节点名称。'];
    if (!get('host') || /[\s/?#@]/.test(get('host')) || /^[^:]+:\d+$|\]:\d+$/.test(get('host'))) {
      return ['host', '请填写连接域名或 IP，不含协议、端口和路径。'];
    }
    for (const name of ['port', 'server_port', 'target_port']) {
      if (fields[name].willValidate && !fields[name].validity.valid) return [name, '端口必须是 1 至 65535 之间的整数。'];
    }
    if (!fields.rate.validity.valid) return ['rate', '请填写非负倍率，最多两位小数。'];
    if (real()) {
      const target = get('server_name');
      if (/^[\d.]+$/.test(target) || !target.split('.').every(s => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(s))) {
        return ['server_name', '握手目标请填写域名，不含 IP、协议或端口。'];
      }
      if (!validKeys(identity())) return ['private_key', '请生成或检查密钥（各 43 位）和 Short ID（2–16 位偶数长度十六进制）。'];
    } else if (get('cert_mode') === 'file') {
      for (const name of ['cert_file', 'key_file']) {
        if (!get(name).startsWith('/')) return [name, '请填写机器上证书和私钥文件的绝对路径，不要粘贴文件内容。'];
      }
    }
  }

  function payload() {
    const protocol_settings = {
      security: fields.security.value,
      padding_scheme: get('padding_scheme').split('\n').map(s => s.trim()).filter(Boolean),
    };
    let cert_config = { mode: 'none' };
    if (real()) {
      protocol_settings.reality_settings = { server_name: get('server_name'), server_port: +get('target_port'), ...identity() };
      protocol_settings.utls = { enabled: true, fingerprint };
    } else {
      protocol_settings.tls = { ...settings.tls, server_name: get('tls_name'), allow_insecure: fields.allow_insecure.checked };
      if (settings.alpn != null) protocol_settings.alpn = settings.alpn;
      if (get('cert_mode') === 'keep') cert_config = node.cert_config;
      if (get('cert_mode') === 'file') cert_config = { mode: 'file', cert_file: get('cert_file'), key_file: get('key_file') };
    }
    return {
      id: node?.id,
      type: 'anytls', name: get('name'), host: get('host'), port: +get('port'), server_port: +get('server_port'),
      rate: +get('rate'), machine_id: +get('machine_id') || null, group_ids: new FormData(form).getAll('group_ids'),
      show: fields.show.checked, enabled: get('machine_id') ? fields.enabled.checked : null,
      protocol_settings, cert_config,
    };
  }

  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const invalid = validate();
    if (invalid) {
      error.textContent = invalid[1];
      fields[invalid[0]].focus();
      return;
    }
    error.textContent = '';
    const data = payload();
    form.inert = true;
    submit.disabled = true;
    submit.textContent = '正在保存…';
    try {
      if (node) {
        // A stale legacy TLS draft must not overwrite a later REALITY upgrade or key rotation.
        const current = (await fetchNodes(request)).find(item => item.id === node.id);
        if (!current || securityOf(current.protocol_settings) !== original || current.updated_at !== node.updated_at
          || current.protocol_settings?.reality_settings?.public_key !== settings.reality_settings?.public_key) {
          throw new Error('节点或安全模式已变更，请返回列表刷新后重新编辑。');
        }
      }
      if (!form.isConnected) return;
      await request('manage/save', data);
      if (form.isConnected) saved();
    } catch (reason) {
      error.textContent = `保存失败：${reason.message}`;
      form.inert = false;
      submit.disabled = false;
      submit.textContent = '保存节点';
    }
  };
  fields.name.focus();
}
