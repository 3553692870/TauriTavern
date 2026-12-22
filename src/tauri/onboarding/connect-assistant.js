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

    function setMessage(text, ok) {
        var msg = mask && $('.tt-ca-msg', mask);
        if (!msg) return;
        msg.textContent = text || '';
        msg.className = 'tt-ca-msg' + (ok ? ' ok' : '');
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

    async function onConnect() {
        var keyInput = $('#tt-ca-key', mask);
        var key = keyInput ? keyInput.value.trim() : '';
        var btn = $('[data-connect]', mask);

        if (!key) {
            setMessage('请先粘贴你在官方平台创建的 API Key。');
            if (keyInput) keyInput.focus();
            return;
        }

        if (btn) { btn.disabled = true; btn.textContent = '正在自动填写并连接…'; }
        setMessage('');

        try {
            await applyAndConnect(cfg(), key);
            markSeen();
            // 稍等片刻让原生连接面板接管反馈，再收起卡片，避免遮挡报错。
            await wait(700);
            close(false);
        } catch (e) {
            if (btn) { btn.disabled = false; btn.textContent = '一键填入并连接'; }
            setMessage('自动填写没成功（界面可能还在加载）。请稍等几秒重试，或展开高级区手动填写。');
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
