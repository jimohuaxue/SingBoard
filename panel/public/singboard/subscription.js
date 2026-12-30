// Extend the shipped Xboard theme without patching its minified Vue bundle.
const messages = {
  zh: ['复制 sing-box 订阅', '已复制', '暂无可用订阅', '复制失败，请重试'],
  en: ['Copy sing-box URL', 'Copied', 'No active plan', 'Unable to copy. Retry'],
};
function mount() {
  if (!/^#\/dashboard(?:[/?]|$)/.test(location.hash)) return;
  const header = document.querySelector('#app .n-card .n-card-header');
  if (!header || header.querySelector('[data-sb-sub]')) return;
  const msg = messages[/[\u4e00-\u9fff]/.test(header.textContent) ? 'zh' : 'en'];
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.dataset.sbSub = '';
  btn.textContent = msg[0];
  btn.setAttribute('aria-live','polite');
  btn.style.cssText = 'font-family:inherit;font-size:14px;min-height:44px;padding:4px 10px;cursor:pointer;background:transparent;border:1px solid currentColor;border-radius:6px;color:inherit';
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      const item = JSON.parse(localStorage.getItem('VUE_NAIVE_ACCESS_TOKEN') || 'null');
      if (!item?.value || (item.expire && Date.now() >= item.expire)) throw new Error();
      const res = await fetch('/api/v1/user/getSubscribe', {
        headers:{Authorization:item.value, Accept:'application/json'}, cache:'no-store', redirect:'error',
      });
      if (!res.ok) throw new Error();
      const {data} = await res.json();
      if (!data?.singbox_url || !data.plan_id || (data.expired_at && data.expired_at*1000 < Date.now()) ||
          Number(data.u)+Number(data.d) >= Number(data.transfer_enable)) {
        btn.textContent = msg[2];
        return;
      }
      await navigator.clipboard.writeText(data.singbox_url);
      btn.textContent = msg[1];
    } catch {
      btn.textContent = msg[3];
    } finally {
      setTimeout(() => {btn.textContent = msg[0]; btn.disabled = false;}, 2200);
    }
  });
  header.append(btn);
}
new MutationObserver(mount).observe(document.querySelector('#app'), {childList:true, subtree:true});
window.addEventListener('hashchange',mount);
mount();
