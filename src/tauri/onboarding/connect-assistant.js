/* ==========================================================================
 * 开箱一键连接助手（TauriTavern 二次打包 / AGPL-3.0 衍生修改）
 *
 * 目标：把“选服务商 -> 打开官方 Key 页 -> 粘贴 Key -> 自动填 BaseURL/模型
 *       -> 触发连接”收敛成一张首启卡片，避免用户在专业设置里逐项查找。
 *
 * 边界：不内置/不共享/不代购任何 API Key；注册、实名、充值、创建 Key 均由
 *       用户本人在官方页面完成。Key 仅写入本机 SillyTavern 凭据字段。
 *
 * 本文件为无外部依赖的 IIFE，不 import JSON，避免安卓 WebView 对 JSON module
 * 的 MIME 校验导致整条 tauri-main 依赖图加载失败。
 * ========================================================================== */
(function () {
    'use strict';

    var SEEN_KEY = 'tt_connect_card_seen_v1';
    var ENTRY_ID = 'tt-ca-entry';

    // 接入参数以各平台官方文档为准（2026-12 核对）。高级区允许手动修改，
    // 因此即使模型更名，也不必等发版才能自救。
    var PROVIDERS = {
        qwen: {
            label: '通义千问',
            sub: '阿里云百炼',
            base: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
            model: 'qwen-plus',
            keyUrl: 'https://bailian.console.aliyun.com/?apiKey=1#/api-key',
            helpUrl: 'https://help.aliyun.com/zh/model-studio/get-api-key',
            placeholder: 'sk-...（百炼 API-KEY）'
        },
        deepseek: {
            label: 'DeepSeek',
            sub: '开放平台',
            base: 'https://api.deepseek.com/v1',
            model: 'deepseek-flash',
            keyUrl: 'https://platform.deepseek.com/api_keys',
            helpUrl: 'https://api-docs.deepseek.com/zh-cn/',
            placeholder: 'sk-...（DeepSeek API Key）'
        }
    };

    var current = 'qwen';
    var mask = null;
    var busy = false;

    function storage() {
        try { return window.localStorage; } catch (e) { return null; }
    }

    function $(sel, root) {
        return (root || document).querySelector(sel);
    }

    function $all(sel, root) {
        return Array.prototype.slice.call((root || document).querySelectorAll(sel));
    }

    function wait(ms) {
        return new Promise(function (resolve) { setTimeout(resolve, ms); });
    }

    function setControlValue(el, value) {
        if (!el) return;
        try {
            if (window.jQuery) {
                var $el = window.jQuery(el);
                $el.val(value);
                // SillyTavern 大量控件监听 input/change；trigger 会走它自己的处理。
                $el.trigger('input').trigger('change');
                return;
            }
        } catch (e) { /* 退回原生事件 */ }
        el.value = value;
        try {
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
        } catch (e2) { /* 老内核兜底 */ }
    }

    function clickSelector(sel) {
        var el = $(sel);
        if (!el) return false;
        try {
            if (window.jQuery) window.jQuery(el).trigger('click');
        } catch (e) { /* ignore */ }
        try { el.click(); } catch (e2) { /* ignore */ }
        return true;
    }

    function copyText(text) {
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                return navigator.clipboard.writeText(text);
            }
        } catch (e) { /* 非安全上下文可能拒绝 */ }
        try {
            var ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            ta.remove();
        } catch (e2) { /* ignore */ }
        return Promise.resolve();
    }

    // Tauri 安卓内打开外部站点：优先原生 opener/shell，否则交给 WebView，
    // 并始终复制一份网址作为兜底（自定义协议下 window.open 可能被拦截）。
    function openExternal(url) {
        var opened = false;
        try {
            var t = window.__TAURI__;
            if (t && t.opener && typeof t.opener.openUrl === 'function') {
                Promise.resolve(t.opener.openUrl(url)).catch(function () {});
                opened = true;
            } else if (t && t.shell && typeof t.shell.open === 'function') {
                Promise.resolve(t.shell.open(url)).catch(function () {});
                opened = true;
            }
        } catch (e) { /* ignore */ }

        if (!opened) {
            try {
                var a = document.createElement('a');
                a.href = url;
                a.target = '_blank';
                a.rel = 'noopener noreferrer';
                document.body.appendChild(a);
                a.click();
                a.remove();
            } catch (e2) { /* ignore */ }
        }
        copyText(url);
    }

    function cfg() { return PROVIDERS[current]; }

    function setMessage(text, type) {
        var msg = mask && $('.tt-ca-msg', mask);
        if (!msg) return;
        msg.textContent = text || '';
        var cls = 'tt-ca-msg';
        if (type === true || type === 'ok') cls += ' ok';
        else if (type === 'err') cls += ' err';
        else if (type === 'warn') cls += ' warn';
        msg.className = cls;
    }

    function syncProvider() {
        if (!mask) return;
        var c = cfg();
        $all('.tt-ca-p', mask).forEach(function (btn) {
            btn.classList.toggle('on', btn.getAttribute('data-p') === current);
        });
        var urlText = $('.tt-ca-url', mask);
        if (urlText) {
            urlText.innerHTML =
                '<span class="tt-ca-url-tip">没有自动打开？点链接直达，或复制到浏览器：</span>' +
                '<span class="tt-ca-url-link"></span>';
            var link = $('.tt-ca-url-link', urlText);
            if (link) link.textContent = c.keyUrl;
        }
        var keyInput = $('#tt-ca-key', mask);
        if (keyInput) keyInput.placeholder = c.placeholder;
        var baseInput = $('[data-base]', mask);
        if (baseInput) baseInput.value = c.base;
        var modelInput = $('[data-model]', mask);
        if (modelInput) modelInput.value = c.model;
    }

    function buildDom() {
        if (mask) return;
        mask = document.createElement('div');
        mask.className = 'tt-ca-mask';
        mask.id = 'tt-ca-mask';
        mask.innerHTML =
            '<div class="tt-ca-card" role="dialog" aria-modal="true" aria-label="一键连接 AI">' +
                '<button class="tt-ca-x" type="button" data-close aria-label="关闭">×</button>' +
                '<div class="tt-ca-brand"><span class="tt-ca-dot"></span>开箱连接助手</div>' +
                '<h2 class="tt-ca-h">30 秒连上你的 AI</h2>' +
                '<p class="tt-ca-sub">选一个平台，用你自己的 Key。Key 只保存在本机，作者不提供、不经手，对话费用由对应平台收取。</p>' +

                '<div class="tt-ca-providers">' +
                    '<button type="button" class="tt-ca-p" data-p="qwen"><b>通义千问</b><small>阿里云百炼 · 国内直连</small></button>' +
                    '<button type="button" class="tt-ca-p" data-p="deepseek"><b>DeepSeek</b><small>开放平台 · 性价比</small></button>' +
                '</div>' +

                '<div class="tt-ca-step">' +
                    '<div class="tt-ca-n">1</div>' +
                    '<div class="tt-ca-stepbody">' +
                        '<div class="tt-ca-stitle">领取 API Key（需本人登录 / 实名 / 充值）</div>' +
                        '<div class="tt-ca-actions">' +
                            '<button type="button" class="tt-ca-btn ghost" data-keyurl>打开 Key 管理页</button>' +
                            '<button type="button" class="tt-ca-btn tiny" data-copyurl>复制网址</button>' +
                            '<button type="button" class="tt-ca-btn tiny" data-helpurl>图文帮助</button>' +
                        '</div>' +
                        '<div class="tt-ca-url"></div>' +
                    '</div>' +
                '</div>' +

                '<div class="tt-ca-step">' +
                    '<div class="tt-ca-n">2</div>' +
                    '<div class="tt-ca-stepbody">' +
                        '<label class="tt-ca-stitle" for="tt-ca-key">粘贴 API Key</label>' +
                        '<input id="tt-ca-key" class="tt-ca-input" type="password" autocomplete="off" spellcheck="false" placeholder="">' +
                    '</div>' +
                '</div>' +

                '<details class="tt-ca-adv">' +
                    '<summary>高级：接口地址 / 模型（已自动填好，一般不用改）</summary>' +
                    '<label>Base URL' +
                        '<input class="tt-ca-input" data-base type="text" autocomplete="off">' +
                    '</label>' +
                    '<label>模型 ID' +
                        '<input class="tt-ca-input" data-model type="text" autocomplete="off">' +
                    '</label>' +
                '</details>' +

                '<button type="button" class="tt-ca-primary" data-connect>一键填入并连接</button>' +
                '<button type="button" class="tt-ca-later" data-close>先看看，稍后自己设置</button>' +
                '<p class="tt-ca-msg" data-msg></p>' +
                '<p class="tt-ca-foot">没有 Key 也可先浏览界面；注册、实名、充值与 Key 保管均由你本人完成。</p>' +
            '</div>';

        document.body.appendChild(mask);

        $all('[data-p]', mask).forEach(function (btn) {
            btn.addEventListener('click', function () {
                current = btn.getAttribute('data-p') || 'qwen';
                syncProvider();
            });
        });

        $all('[data-close]', mask).forEach(function (btn) {
            btn.addEventListener('click', function () { close(true); });
        });

        $('[data-keyurl]', mask).addEventListener('click', function () {
            openExternal(cfg().keyUrl);
            setMessage('已尝试打开官方 Key 页，网址也已复制；若没跳转，请粘贴到浏览器。', true);
        });
        $('[data-copyurl]', mask).addEventListener('click', function () {
            copyText(cfg().keyUrl).then(function () {
                setMessage('Key 管理页网址已复制。', true);
            });
        });
        $('[data-helpurl]', mask).addEventListener('click', function () {
            openExternal(cfg().helpUrl);
        });

        var urlBox = $('.tt-ca-url', mask);
        if (urlBox) {
            urlBox.addEventListener('click', function () {
                openExternal(cfg().keyUrl);
                setMessage('已尝试打开官方 Key 页，网址也已复制。', true);
            });
        }

        $('[data-connect]', mask).addEventListener('click', onConnect);

        syncProvider();
    }

    // 按 SillyTavern 真实控件时序写入并触发连接。source 切换后表单需要一点
    // 渲染时间，因此分步等待；任何一步缺失都给出可见提示而不是静默失败。
    async function applyAndConnect(c, key) {
        if (!$('#chat_completion_source')) {
            throw new Error('表单尚未就绪');
        }

        // 打开 API 抽屉，让用户能看到连接过程与原生报错。
        clickSelector('#API-status-top');
        await wait(500);

        setControlValue($('#chat_completion_source'), 'custom');
        await wait(650);

        var baseEl = $('[data-base]', mask);
        var modelEl = $('[data-model]', mask);
        var base = (baseEl && baseEl.value.trim()) || c.base;
        var model = (modelEl && modelEl.value.trim()) || c.model;

        setControlValue($('#custom_api_url_text'), base);
        setControlValue($('#api_key_custom'), key);
        setControlValue($('#custom_model_id'), model);

        // 新版同时存在“可用模型”下拉；若拉到了同名选项则一并选中。
        var modelSelect = $('#model_custom_select');
        if (modelSelect) {
            var hasOption = $all('option', modelSelect).some(function (o) { return o.value === model; });
            if (hasOption) setControlValue(modelSelect, model);
        }

        await wait(350);
        var clicked = clickSelector('#api_button_openai');
        if (!clicked) throw new Error('连接按钮未找到');
    }

    function collapseApiDrawer() {
        // 连接成功后把 API 设置抽屉收起来，回到聊天主界面；判断依据是 ST 标准
        // 的 closedDrawer 类，避免在已收起时反向点开。
        try {
            var block = $('#rm_api_block');
            if (block && !block.classList.contains('closedDrawer')) {
                clickSelector('#API-status-top');
            }
        } catch (e) { /* ignore */ }
    }

    function connectionTimeoutMs() {
        try {
            var v = new URLSearchParams(window.location.search).get('catimeout');
            if (v) {
                var n = parseInt(v, 10);
                if (n >= 1000 && n <= 60000) return n;
            }
        } catch (e) { /* ignore */ }
        return 15000;
    }

    // 把 HTTP 状态 / 平台错误文案映射成小白能看懂的一句话建议。
    function classifyConnectionError(httpStatus, rawMessage) {
        var m = String(rawMessage == null ? '' : rawMessage);
        if (httpStatus === 401 || httpStatus === 403 ||
            /invalid[ _-]?api[ _-]?key|invalid token|unauthorized|authentication failed|permission denied|access denied|鉴权失败|认证失败|api[ _-]?key[^。]*(无效|错误|不正确|失效)|密钥[^。]*(无效|错误|不正确|失效)/i.test(m)) {
            return { kind: 'auth', text: 'Key 无效、过期或没有权限。请确认复制完整、没有多余空格；必要时到官方页重新生成一个 Key 再试。' };
        }
        if (/enter an api key|请输入[^。]*key|missing api key|api key[^。]*(为空|未填|缺失)/i.test(m)) {
            return { kind: 'missing', text: '没有读到 Key。请先粘贴你在官方平台创建的 Key，再点连接。' };
        }
        if (httpStatus === 402 || /insufficient|balance|out of credit|quota|billing|arrears|余额|欠费|额度|充值|付费/i.test(m)) {
            return { kind: 'billing', text: '平台提示余额或额度不足。请先在官方平台充值，或确认免费额度已到账，再点重试。' };
        }
        if (httpStatus === 429 || /rate limit|too many requests|限流|请求过于频繁|稍后再试/i.test(m)) {
            return { kind: 'rate', text: '请求太频繁或触发了限流，请稍等一会儿再点重试。' };
        }
        if (httpStatus === 404 || /not found|model[^。]*(not exist|不存在|找不到)|invalid model|模型[^。]*(不存在|找不到|错误)/i.test(m)) {
            return { kind: 'model', text: '接口地址或模型名可能不匹配。可展开“高级”核对 Base URL / 模型 ID，或稍后重试（平台可能已更新模型名）。' };
        }
        if (/failed to fetch|networkerror|load failed|network request|cors|timeout|timed out|网络异常|连接超时|无法连接|跨域/i.test(m)) {
            return { kind: 'network', text: '连不上平台：可能是网络波动、接口地址有误或跨域限制。请检查网络后重试；国内网络优先选通义千问。' };
        }
        if (httpStatus >= 500) {
            return { kind: 'server', text: '平台服务器暂时异常（HTTP ' + httpStatus + '），可稍等片刻再重试。' };
        }
        return {
            kind: 'unknown',
            text: '暂时没能确认连接结果' + (httpStatus ? '（HTTP ' + httpStatus + '）' : '') + '。' +
                (m ? m.replace(/\s+/g, ' ').slice(0, 120) : '')
        };
    }

    // 观察一次连接的真实结果。custom 源在 ST 前端默认 bypass 状态校验、失败也
    // 不弹 toast，因此这里直接读取它发出的 status 请求响应，并辅以模型下拉填充
    // 与原生 toastr 错误；任何一路明确即结束，超时则降级为“可进聊天试一句”。
    function watchConnection(timeoutMs) {
        var settled = false;
        var timer = null;
        var observer = null;
        var fetchHooked = false;
        var toastHooked = false;
        var origFetch = window.fetch;
        var origToastError = null;
        var resolveRef;
        var promise = new Promise(function (res) { resolveRef = res; });

        function cleanup() {
            if (timer) { clearTimeout(timer); timer = null; }
            if (observer) { try { observer.disconnect(); } catch (e) {} observer = null; }
            if (fetchHooked) { try { window.fetch = origFetch; } catch (e) {} fetchHooked = false; }
            if (toastHooked && window.toastr) {
                try { window.toastr.error = origToastError; } catch (e) {}
                toastHooked = false;
            }
        }

        function finish(result) {
            if (settled) return;
            settled = true;
            cleanup();
            resolveRef(result);
        }

        if (typeof origFetch === 'function') {
            var hookedFetch = function (input) {
                var url = '';
                try { url = typeof input === 'string' ? input : ((input && input.url) || ''); } catch (e) {}
                var p = origFetch.apply(this, arguments);

                if (url.indexOf('/api/backends/chat-completions/status') !== -1) {
                    p.then(function (resp) {
                        var status = resp.status || 0;
                        if (!resp.ok) {
                            resp.clone().text().then(function (txt) {
                                if (status === 404 || status === 501 || /<!doctype|<html/i.test(txt || '')) {
                                    finish({ state: 'uncertain', reason: 'no-validator' });
                                    return;
                                }
                                var msg = txt || '';
                                try {
                                    var j = JSON.parse(txt);
                                    msg = j.message || (typeof j.error === 'string' ? j.error : '') || msg;
                                } catch (e) { /* 非 JSON 错误页，保留原文 */ }
                                finish({ state: 'error', info: classifyConnectionError(status, msg) });
                            }).catch(function () {
                                finish({ state: 'error', info: classifyConnectionError(status, '') });
                            });
                        } else {
                            resp.clone().json().then(function (j) {
                                if (!j || j.cancelled) return; // 被更新的请求取消，等最终响应或超时
                                if (j.error) {
                                    finish({
                                        state: 'error',
                                        info: classifyConnectionError(
                                            status,
                                            j.message || (typeof j.error === 'string' ? j.error : '')
                                        )
                                    });
                                } else if (Array.isArray(j.data) && j.data.length) {
                                    finish({ state: 'success', count: j.data.length });
                                } else if (j.bypass) {
                                    // 后端未实际校验：继续等模型下拉或超时，不提前报成功。
                                } else if (Array.isArray(j.data) && j.data.length === 0) {
                                    // 空模型列表不一定是 Key 错，交给超时/手动发消息验证。
                                } else {
                                    finish({ state: 'success' });
                                }
                            }).catch(function () {
                                finish({ state: 'uncertain', reason: 'bad-json' });
                            });
                        }
                    }).catch(function (e) {
                        if (e && e.name === 'AbortError') return;
                        finish({ state: 'error', info: classifyConnectionError(0, e && e.message) });
                    });
                }
                return p;
            };
            try { window.fetch = hookedFetch; fetchHooked = true; } catch (e) {}
        }

        try {
            if (window.toastr && typeof window.toastr.error === 'function') {
                origToastError = window.toastr.error;
                window.toastr.error = function (msg) {
                    try {
                        var text = String(msg || '');
                        if (/key|api|connect|connection|unauthor|forbidden|balance|quota|model|网络|连接|密钥|鉴权|余额|额度|模型/i.test(text)) {
                            finish({ state: 'error', info: classifyConnectionError(0, text) });
                        }
                    } catch (e) { /* ignore */ }
                    return origToastError.apply(this, arguments);
                };
                toastHooked = true;
            }
        } catch (e) { /* ignore */ }

        try {
            var sel = $('#model_custom_select');
            if (sel) {
                var countOpts = function () {
                    return $all('option', sel).filter(function (o) {
                        return !!(o.value && o.value.trim());
                    }).length;
                };
                var initial = countOpts();
                observer = new MutationObserver(function () {
                    if (countOpts() > initial) finish({ state: 'success', models: countOpts() });
                });
                observer.observe(sel, { childList: true, subtree: true });
            }
        } catch (e) { /* ignore */ }

        timer = setTimeout(function () { finish({ state: 'uncertain', reason: 'timeout' }); }, timeoutMs);

        return {
            promise: promise,
            cancel: function () { if (!settled) { settled = true; cleanup(); } }
        };
    }

    async function onConnect() {
        if (busy) return;
        var keyInput = $('#tt-ca-key', mask);
        var key = keyInput ? keyInput.value.trim() : '';
        var btn = $('[data-connect]', mask);

        if (!key) {
            setMessage('请先粘贴你在官方平台创建的 API Key。', 'err');
            if (keyInput) keyInput.focus();
            return;
        }

        busy = true;
        if (btn) { btn.disabled = true; btn.textContent = '正在连接并验证…'; }
        setMessage('正在自动填写，并请平台验证 Key，通常只需几秒…', 'warn');

        var watcher = watchConnection(connectionTimeoutMs());
        try {
            await applyAndConnect(cfg(), key);
        } catch (e) {
            watcher.cancel();
            busy = false;
            if (btn) { btn.disabled = false; btn.textContent = '重新检测并连接'; }
            setMessage('自动填写没成功（界面可能还在加载）。请稍等几秒重试，或展开高级区手动填写。', 'err');
            return;
        }

        var result = await watcher.promise;
        busy = false;

        if (result.state === 'success') {
            var n = result.count || result.models;
            setMessage(n ? ('连接成功，已获取 ' + n + ' 个模型，正在进入…') : '连接成功，正在进入…', 'ok');
            markSeen();
            collapseApiDrawer();
            await wait(1100);
            close(false);
            return;
        }

        if (btn) { btn.disabled = false; btn.textContent = '重新检测并连接'; }
        if (result.state === 'error' && result.info) {
            setMessage(result.info.text, 'err');
        } else {
            setMessage('Key 已填好。部分平台要发出第一条消息才会真正校验——可点“先看看”进入聊天试一句；若报错，再回到这里重试或检查 Key 与余额。', 'warn');
        }
    }

    function markSeen() {
        var s = storage();
        if (s) { try { s.setItem(SEEN_KEY, '1'); } catch (e) {} }
    }

    function open() {
        try {
            buildDom();
            mask.hidden = false;
            mask.style.display = 'flex';
            syncProvider();
            var keyInput = $('#tt-ca-key', mask);
            if (keyInput) setTimeout(function () { keyInput.focus(); }, 250);
        } catch (e) { /* 连接助手自身异常不得影响主应用 */ }
    }

    function close(mark) {
        if (mark) markSeen();
        if (mask) {
            mask.hidden = true;
            mask.style.display = 'none';
        }
    }

    function ensureEntry() {
        var holder = $('#top-settings-holder');
        if (!holder || document.getElementById(ENTRY_ID)) return;
        var wrap = document.createElement('div');
        wrap.className = 'drawer';
        wrap.id = ENTRY_ID;
        wrap.innerHTML =
            '<div class="drawer-toggle drawer-header" role="button" tabindex="0" ' +
            'aria-label="打开一键连接助手"><span class="tt-sm-chip tt-ca-chip">一键连接</span></div>';
        var toggle = $('.drawer-toggle', wrap);
        if (toggle) {
            toggle.addEventListener('click', function (e) {
                e.preventDefault();
                open();
            });
        }
        holder.appendChild(wrap);
    }

    function shouldAutoOpen() {
        var force = null;
        try { force = new URLSearchParams(window.location.search).get('connect'); } catch (e) {}
        if (force === '0') return false;
        if (force === '1') return true;
        var s = storage();
        return !(s && s.getItem(SEEN_KEY));
    }

    function boot() {
        try {
            window.TTConnectAssistant = { open: open, close: function () { close(true); } };

            var tries = 0;
            var timer = setInterval(function () {
                tries++;
                ensureEntry();
                var ready = $('#chat_completion_source') || $('#API-status-top');
                if (ready || tries > 40) {
                    clearInterval(timer);
                    if (ready && shouldAutoOpen()) {
                        setTimeout(open, 1300);
                    }
                }
            }, 500);
        } catch (e) { /* 永不影响主应用 */ }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
