/* Same-origin adapter for the pinned RustGIS host build. GIS remains in the native engine. */
(() => {
  const config = window.GEO_AGENT_CONFIG;
  // Older bootstrap HTML has no api_base; keep its original API contract.
  const apiBase = ['/api/gis', '/jwzt/api/gis'].includes(config.api_base) ? config.api_base : '/api/rustgis/native';
  const root = `${apiBase}/workspaces/${config.workspace}`;
  const namespace = `geo-native.${config.user}.${config.workspace}.`;
  const get = Storage.prototype.getItem, set = Storage.prototype.setItem, remove = Storage.prototype.removeItem;
  const scoped = key => String(key).startsWith('rustgis.') ? namespace + key : key;
  Storage.prototype.getItem = function(key) { return get.call(this, scoped(key)); };
  Storage.prototype.setItem = function(key, value) { return set.call(this, scoped(key), value); };
  Storage.prototype.removeItem = function(key) { return remove.call(this, scoped(key)); };
  localStorage.setItem('rustgis.assistant_provider', 'custom');
  localStorage.setItem('rustgis.assistant_model_custom', config.model);
  localStorage.setItem('rustgis.assistant_url_custom', location.origin + root + '/v1');
  localStorage.removeItem('rustgis.assistant_key_custom');
  localStorage.setItem('rustgis.language', 'zh');
  const nativeFetch = window.fetch.bind(window);
  const post = data => parent.postMessage({ ...data, workspace: config.workspace }, location.origin);
  let signature = '', turn = '', exportJob = null, attachmentBinding = null;
  const waiting = new Map();
  function hostTool(name, args, callId, context = false) {
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { waiting.delete(id); reject(new Error('工作台工具等待超时；请查看当前结果，勿重复执行')) }, 180000);
      waiting.set(id, result => { clearTimeout(timer); resolve(result); });
      post({ nativeGIS: context ? 'task-context' : 'host-tool', id, name, args, turn, call_id: callId });
    });
  }
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url !== location.origin + root + '/v1/chat/completions') return nativeFetch(input, init);
    const body = JSON.parse(init.body);
    body.native_host = location.search.includes('agent-host');
    if (body.native_host) body.host_task = await hostTool('', {}, '', true);
    let index = -1;
    body.messages.forEach((m, i) => { if (m.role === 'user') index = i; });
    const next = JSON.stringify([index, body.messages[index]?.content]);
    if (attachmentBinding && body.host_task?.objective === attachmentBinding.objective) { signature = next; turn = attachmentBinding.turn; }
    else if (signature !== next) { signature = next; turn = crypto.randomUUID(); attachmentBinding = null; }
    const headers = new Headers(init.headers); headers.set('X-RustGIS-Turn', turn);
    post({ nativeGIS: 'model-request', turn });
    for (let round = 0; round < 8; round++) {
      if (round > 0) body.host_task = await hostTool('', {}, '', true);
      const response = await nativeFetch(input, { ...init, headers, credentials: 'same-origin', body: JSON.stringify(body) });
      if (response.status === 401) post({ nativeGIS: 'auth-expired' });
      if (!response.ok || !body.native_host) return response;
      const result = await response.clone().json();
      const message = result.choices?.[0]?.message;
      const calls = message?.tool_calls || [];
      const hostCalls = calls.filter(c => ['export_figure', 'retouch_image'].includes(c.function?.name));
      // Older model habits must not reach desktop file APIs in the browser.
      const legacy = calls.filter(c => {
        try { return c.function?.name === 'run_command' && ['share.exportMap', 'share.exportLayout', 'layout.export'].includes(JSON.parse(c.function.arguments).command); }
        catch { return false; }
      });
      if (!hostCalls.length && !legacy.length) {
        if (!calls.length) signature = '';
        return response;
      }
      body.messages.push(message);
      for (const call of calls) {
        let observed;
        if (calls.length !== 1) {
          observed = { ok: false, error: 'GIS和工作台工具必须分步执行；本组工具尚未执行，请一次调用一个工具。' };
        } else {
          try {
            let name = call.function.name, args = JSON.parse(call.function.arguments);
            if (legacy.length) { name = 'export_figure'; args = { target: args.command === 'share.exportMap' ? 'map' : 'layout', format: args.params?.path?.endsWith('.pdf') ? 'pdf' : 'png' }; }
            observed = await hostTool(name, args, call.id);
          } catch (error) { observed = { ok: false, error: error.message }; }
        }
        body.messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(observed) });
      }
    }
    signature = '';
    return new Response(JSON.stringify({ error: { message: '本轮工作台调用达到上限，请查看已有结果后继续。' } }), { status: 429, headers: { 'Content-Type': 'application/json' } });
  };
  window.addEventListener('message', event => {
    if (event.origin !== location.origin || event.source !== parent) return;
    const data = event.data;
    if (data?.nativeGIS === 'host-listening' && document.getElementById('rustgis_canvas') && !document.getElementById('rustgis_loading')) post({ nativeGIS: 'engine-ready' });
    if (data?.nativeGIS === 'bind-turn') {
      const b = data.binding;
      if (b === null || (typeof b?.turn === 'string' && /^[0-9a-f-]{36}$/i.test(b.turn) && typeof b.objective === 'string')) {
        attachmentBinding = b; signature = ''; post({ nativeGIS: 'turn-bound', id: data.id });
      }
    }
    if (data?.nativeGIS === 'prepare-export') exportJob = data;
    if (data?.nativeGIS === 'cancel-export' && exportJob?.id === data.id) exportJob = null;
    if (data?.nativeGIS === 'host-result') { waiting.get(data.id)?.(data.result); waiting.delete(data.id); }
  });
  for (const name of ['pointerdown', 'wheel', 'keydown']) window.addEventListener(name, () => post({ nativeGIS: 'dirty' }), { passive: true });
  const parentPost = parent.postMessage.bind(parent);
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function() {
    const job = exportJob;
    if (job && this.download.toLowerCase().endsWith('.' + job.format)) {
      if (this.href.startsWith('blob:')) {
        exportJob = null;
        const name = this.download;
        nativeFetch(this.href).then(response => response.arrayBuffer()).then(bytes => {
          parentPost({ nativeGIS: 'export', workspace: config.workspace, id: job.id, name, bytes }, location.origin, [bytes]);
        }).catch(() => post({ nativeGIS: 'export-error', id: job.id }));
        return; // Durable result links replace an unsolicited browser download.
      }
    }
    if (!job && /\.(png|pdf|svg)$/i.test(this.download) && this.href.startsWith('blob:')) {
      const name = this.download;
      nativeFetch(this.href).then(r=>r.arrayBuffer()).then(bytes=>parentPost({nativeGIS:'manual-export',workspace:config.workspace,name,bytes},location.origin,[bytes])).catch(()=>post({nativeGIS:'manual-export-error'}));
    }
    return click.call(this);
  };
})();
