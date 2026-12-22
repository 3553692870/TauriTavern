/**
 * TauriTavern 应用内新手引导（开箱定制）
 * ------------------------------------------------------------------
 * 纯 DOM + 原生 JS，无外部依赖。通过高亮真实控件 + 气泡分步带操作，
 * 替代“跳出 App 读文档”。不内置、不代填任何 API Key。
 *
 * 调试 / 重放：
 *   - URL 加 ?guide=1 强制开始；?guide=0 关闭自动弹出
 *   - 控制台：window.TTInAppGuide.start() / .reset()
 *
 * 选择器对应上游 SillyTavern 1.19.x 连接面板：
 *   #API-status-top            顶部“API 连接”插头入口
 *   #chat_completion_source    聊天补全来源下拉（custom = OpenAI 兼容）
 *   #custom_form               Custom 来源的 Base URL 表单
 *   #custom_api_url_text       Base URL 输入框
 *   #api_key_openai            API Key 输入框
 *   #model_openai_select       模型选择
 *   #api_button_openai         连接按钮
 *   #rightNavDrawerIcon        角色管理入口
 *
 * 故事卡通过 TauriTavern 兼容接口 POST /api/characters/import 一键导入，
 * multipart 文件字段为 avatar（见 character-import-route.js）。
 */

// 不能直接 `import ... from './story-weaver.json'`：Tauri 安卓 WebView 对模块
// 脚本强制 MIME 校验，application/json 会被拒绝并拖垮整个 tauri-main 入口。
// 改用由 JSON 包装生成的 ESM 数据模块（AGPL-3.0 衍生修改，源码一并公开）。
import STORY_WEAVER_CARD from './story-weaver-card.js';

(function () {
  'use strict';

  var STORAGE_KEY = 'tt_inapp_guide_done_v1';
  var QWEN_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
  var QWEN_MODEL = 'qwen-plus-character';

  function safeStorage() {
    try { return window.localStorage; } catch (e) { return null; }
  }
  function isDone() {
    var ls = safeStorage();
    return !!(ls && ls.getItem(STORAGE_KEY));
  }
  function setDone(v) {
    var ls = safeStorage();
    if (ls) { try { ls.setItem(STORAGE_KEY, v ? '1' : ''); } catch (e) {} }
  }
  function param(name) {
    try {
      return new URLSearchParams(window.location.search).get(name);
    } catch (e) { return null; }
  }

  function $(sel) { return document.querySelector(sel); }
  function visible(el) {
    if (!el) return false;
    var r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    var st = window.getComputedStyle(el);
    return st.display !== 'none' && st.visibility !== 'hidden' && st.opacity !== '0';
  }

  // 优先用 jQuery 触发框架事件，保证 select2 / 内部状态联动；否则原生兜底。
  function setControlValue(el, value) {
    if (!el) return false;
    try {
      if (window.jQuery) {
        var $el = window.jQuery(el);
        $el.val(value);
        $el.trigger('change');
        $el.trigger('input');
        return true;
      }
    } catch (e) {}
    try {
      var proto = el.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
      var setter = Object.getOwnPropertyDescriptor(proto, 'value');
      if (setter && setter.set) setter.set.call(el, value);
      else el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    } catch (e) {
      el.value = value;
      return true;
    }
  }

  function clickEl(el) {
    if (!el) return false;
    try { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
    // 延迟一点再点，等滚动 / 抽屉动画。
    setTimeout(function () {
      try { el.click(); } catch (e) {}
      try {
        if (window.jQuery) window.jQuery(el).trigger('click');
      } catch (e) {}
    }, 250);
    return true;
  }

  var STORY_IMPORT_KEY = 'tt_story_weaver_imported_v1';

  function storyImported() {
    try { return window.localStorage.getItem(STORY_IMPORT_KEY) === '1'; } catch (e) { return false; }
  }
  function markStoryImported() {
    try { window.localStorage.setItem(STORY_IMPORT_KEY, '1'); } catch (e) {}
  }

  // 走 TauriTavern 兼容的角色导入路由；字段名必须是 avatar，文件类型 json。
  // 任何失败都向上抛，由按钮层降级为“手动导入”提示，绝不阻塞引导。
  function importStoryWeaver() {
    if (storyImported()) return Promise.resolve({ reused: true });
    var blob = new Blob([JSON.stringify(STORY_WEAVER_CARD)], { type: 'application/json' });
    var form = new FormData();
    form.append('avatar', blob, 'story-weaver.json');
    form.append('file_type', 'json');
    return fetch('/api/characters/import', {
      method: 'POST',
      body: form,
      credentials: 'same-origin',
      cache: 'no-store'
    }).then(function (resp) {
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      markStoryImported();
      return resp.json().catch(function () { return null; });
    });
  }

  /**
   * 步骤定义：
   *   target   高亮选择器（找不到时降级为居中说明）
   *   opener   目标不可见时，尝试点击的入口
   *   title/body
   *   action   可选便捷动作 { label, run }
   *   next     主按钮文案
   */
  var STEPS = [
    {
      title: '欢迎使用酒馆',
      body: '接下来用 1 分钟，把 App 连上你自己的 AI 模型。跟着高亮走即可，随时可以跳过。',
      next: '开始连接'
    },
    {
      target: '#API-status-top',
      title: '第 1 步 · 打开连接面板',
      body: '点顶部这个<strong>插头图标</strong>进入 API 连接配置。也可以让我直接帮你打开。',
      action: {
        label: '帮我打开连接面板',
        run: function () { clickEl($('#API-status-top')); }
      },
      next: '已打开，下一步'
    },
    {
      target: '#chat_completion_source',
      opener: '#API-status-top',
      title: '第 2 步 · 选择接口类型',
      body: 'API 类型保持<strong>聊天补全</strong>，“聊天补全来源”选择 <strong>Custom (OpenAI-compatible)</strong>（自定义兼容）。千问、DeepSeek、GLM 和大多数中转站都走这一项。',
      action: {
        label: '自动选择 Custom 兼容模式',
        run: function () { setControlValue($('#chat_completion_source'), 'custom'); }
      },
      next: '选好了，下一步'
    },
    {
      target: '#custom_api_url_text',
      opener: '#chat_completion_source',
      waitFor: '#custom_form',
      title: '第 3 步 · 填接口地址（Base URL）',
      body: '在 <strong>Custom Endpoint (Base URL)</strong> 填入模型平台的兼容地址。默认推荐千问，可一键填入；用 DeepSeek / GLM / 中转站时换成对应地址。',
      action: {
        label: '填入千问地址',
        run: function () { setControlValue($('#custom_api_url_text'), QWEN_BASE_URL); }
      },
      next: '下一步'
    },
    {
      target: '#api_key_custom',
      title: '第 4 步 · 粘贴你自己的 API Key',
      body: '确认上方来源是 <strong>Custom (OpenAI-compatible)</strong>，在这个 Key 输入框粘贴你在模型平台申请的密钥。<strong>Key 只保存在你本机，不会被打包方收集或代填。</strong>没有 Key 时可先跳过，稍后在同一面板填写。',
      next: '下一步'
    },
    {
      target: '#custom_model_id',
      title: '第 5 步 · 填写模型 ID',
      body: '在“Enter a Model ID”输入框填写模型名，千问角色扮演推荐 <strong>' + QWEN_MODEL + '</strong>；也可从下方可用模型下拉选择。DeepSeek / GLM 请改用对应模型名。',
      action: {
        label: '填入千问模型名',
        run: function () { setControlValue($('#custom_model_id'), QWEN_MODEL); }
      },
      next: '下一步'
    },
    {
      target: '#api_button_openai',
      title: '第 6 步 · 连接测试',
      body: '点 <strong>连接（Connect）</strong>，按钮旁状态变绿或提示可用即成功。若报 401 是 Key 错误，402 是余额不足，超时则检查网络或地址结尾。',
      action: {
        label: '帮我点连接',
        run: function () { clickEl($('#api_button_openai')); }
      },
      next: '连接完成'
    },
    {
      target: '#rightNavDrawerIcon',
      title: '最后 · 选一种玩法',
      body: '不想自己捏角色，就一键导入内置的<strong>《故事织机》</strong>：发一句话或回复数字，就能生成带分支选项的故事。想玩别的角色，也可以打开角色列表自行挑选或导入角色卡。',
      actions: [
        {
          label: '一键导入「故事织机」',
          primary: true,
          loadingLabel: '正在导入…',
          doneLabel: '已导入 ✓ 在角色列表点选它',
          errorLabel: '自动导入没成功，可手动导入 characters 里的故事卡',
          run: function () {
            return importStoryWeaver().then(function () {
              // 稍等导入落盘与列表失效刷新，再打开右侧角色面板。
              setTimeout(function () { clickEl($('#rightNavDrawerIcon')); }, 700);
            });
          }
        },
        {
          label: '只打开角色管理',
          run: function () { clickEl($('#rightNavDrawerIcon')); }
        }
      ],
      next: '完成，开始玩'
    }
  ];

  var Guide = {
    idx: 0,
    root: null,
    highlight: null,
    bubble: null,
    raf: 0,

    injectStyle: function () {
      if (document.getElementById('tt-inapp-guide-style')) return;
      var css = '' +
        '.ttg-hl{position:fixed;z-index:2147483646;border-radius:14px;pointer-events:none;' +
        'box-shadow:0 0 0 9999px rgba(5,8,16,.66),0 0 0 2px rgba(139,92,246,.9),0 0 22px rgba(110,139,255,.55);' +
        'transition:all .28s cubic-bezier(.2,.7,.3,1);}' +
        '.ttg-bubble{position:fixed;z-index:2147483647;width:min(380px,calc(100vw - 24px));' +
        'background:linear-gradient(165deg,rgba(24,30,48,.98),rgba(13,17,30,.98));' +
        'border:1px solid rgba(255,255,255,.14);border-radius:18px;padding:18px 18px 14px;' +
        'color:#eef2fc;box-shadow:0 24px 60px rgba(0,0,0,.55);backdrop-filter:blur(16px);' +
        'font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;' +
        'line-height:1.6;-webkit-text-size-adjust:100%;}' +
        '.ttg-eyebrow{font-size:12px;color:#aebfe6;margin-bottom:6px;letter-spacing:.4px;}' +
        '.ttg-title{font-size:18px;font-weight:800;margin:0 0 8px;}' +
        '.ttg-body{font-size:14px;color:#c6d0e4;margin:0 0 14px;}' +
        '.ttg-body strong{color:#fff;}' +
        '.ttg-code{font-family:ui-monospace,Consolas,monospace;font-size:12.5px;color:#cfe0ff;' +
        'background:rgba(110,139,255,.14);border:1px solid rgba(110,139,255,.25);border-radius:6px;padding:1px 6px;}' +
        '.ttg-action{width:100%;margin:0 0 10px;padding:11px 12px;border-radius:11px;cursor:pointer;' +
        'border:1px solid rgba(110,139,255,.45);background:rgba(110,139,255,.14);color:#dbe6ff;' +
        'font-size:13.5px;font-weight:600;}' +
        '.ttg-action:active{transform:translateY(1px);}' +
        '.ttg-action-primary{border-color:rgba(139,92,246,.75);color:#fff;' +
        'background:linear-gradient(135deg,rgba(110,139,255,.34),rgba(168,85,247,.34));' +
        'box-shadow:0 8px 20px rgba(110,139,255,.22);}' +
        '.ttg-row{display:flex;align-items:center;gap:10px;}' +
        '.ttg-dots{flex:1;display:flex;gap:5px;flex-wrap:wrap;}' +
        '.ttg-dot{width:7px;height:7px;border-radius:50%;background:rgba(255,255,255,.22);}' +
        '.ttg-dot.on{background:linear-gradient(135deg,#6e8bff,#a855f7);box-shadow:0 0 8px rgba(139,92,246,.7);}' +
        '.ttg-btn{border:none;border-radius:11px;padding:11px 18px;font-size:14.5px;font-weight:700;cursor:pointer;}' +
        '.ttg-next{background:linear-gradient(135deg,#6e8bff,#8b5cf6 55%,#a855f7);color:#fff;' +
        'box-shadow:0 10px 24px rgba(110,139,255,.35);min-width:104px;}' +
        '.ttg-next:active{transform:translateY(1px);}' +
        '.ttg-skip{background:transparent;color:#93a1bd;font-weight:600;padding:10px 8px;}' +
        '@media (max-width:640px){' +
        '.ttg-bubble{left:12px!important;right:12px!important;bottom:calc(14px + env(safe-area-inset-bottom));' +
        'top:auto!important;width:auto;max-height:46vh;overflow:auto;}' +
        '}';
      var style = document.createElement('style');
      style.id = 'tt-inapp-guide-style';
      style.textContent = css;
      document.head.appendChild(style);
    },

    buildDom: function () {
      this.highlight = document.createElement('div');
      this.highlight.className = 'ttg-hl';
      this.highlight.style.display = 'none';

      this.bubble = document.createElement('div');
      this.bubble.className = 'ttg-bubble';

      this.root = document.createElement('div');
      this.root.id = 'tt-inapp-guide-root';
      this.root.appendChild(this.highlight);
      this.root.appendChild(this.bubble);
      document.body.appendChild(this.root);

      window.addEventListener('resize', this.reposition.bind(this));
      window.addEventListener('scroll', this.reposition.bind(this), true);
    },

    currentTarget: function (step) {
      if (!step.target) return null;
      var el = $(step.target);
      if (visible(el)) return el;
      // 目标不可见：尝试展开前置（抽屉 / 折叠 / 来源表单）。
      if (step.opener) {
        var op = $(step.opener);
        if (op) {
          // 折叠头需要点其可点击容器；直接点 opener 本身通常也能触发。
          if (!op.getAttribute('data-ttg-tried')) {
            op.setAttribute('data-ttg-tried', '1');
            clickEl(op);
          }
        }
      }
      if (step.waitFor) {
        var w = $(step.waitFor);
        if (w && !visible(w)) {
          var wop = $(step.target);
          if (wop && !wop.getAttribute('data-ttg-tried')) {
            wop.setAttribute('data-ttg-tried', '1');
            clickEl(wop);
          }
        }
      }
      return visible(el) ? el : null;
    },

    render: function () {
      var self = this;
      var step = STEPS[this.idx];
      if (!step) return this.finish();

      var total = STEPS.length;
      var dots = '';
      for (var i = 0; i < total; i++) {
        dots += '<span class="ttg-dot' + (i === this.idx ? ' on' : '') + '"></span>';
      }

      var actions = step.actions || (step.action ? [step.action] : []);
      var actionHtml = actions.map(function (act, i) {
        var cls = 'ttg-action' + (act.primary ? ' ttg-action-primary' : '');
        return '<button class="' + cls + '" data-act="' + i + '">' + act.label + '</button>';
      }).join('');

      this.bubble.innerHTML =
        '<div class="ttg-eyebrow">酒馆新手引导 · ' + (this.idx + 1) + ' / ' + total + '</div>' +
        '<div class="ttg-title">' + step.title + '</div>' +
        '<div class="ttg-body">' + step.body + '</div>' +
        actionHtml +
        '<div class="ttg-row">' +
          '<button class="ttg-skip" data-skip="1">跳过</button>' +
          '<div class="ttg-dots">' + dots + '</div>' +
          (this.idx > 0 ? '<button class="ttg-skip" data-prev="1">上一步</button>' : '') +
          '<button class="ttg-btn ttg-next" data-next="1">' + (step.next || '下一步') + '</button>' +
        '</div>';

      this.bubble.querySelector('[data-next]').addEventListener('click', function () { self.next(); });
      this.bubble.querySelector('[data-skip]').addEventListener('click', function () { self.finish(); });
      var prevBtn = this.bubble.querySelector('[data-prev]');
      if (prevBtn) prevBtn.addEventListener('click', function () { self.prev(); });
      var actBtns = this.bubble.querySelectorAll('[data-act]');
      Array.prototype.forEach.call(actBtns, function (btn) {
        btn.addEventListener('click', function () {
          if (btn.dataset.busy === '1') return;
          var idx = Number(btn.getAttribute('data-act')) || 0;
          var act = actions[idx];
          if (!act || typeof act.run !== 'function') return;
          var original = btn.textContent;
          var ret;
          btn.dataset.busy = '1';
          btn.disabled = true;
          if (act.loadingLabel) btn.textContent = act.loadingLabel;
          try {
            ret = act.run();
          } catch (e) {
            ret = Promise.reject(e);
          }
          Promise.resolve(ret).then(function () {
            btn.textContent = act.doneLabel || '完成 ✓';
            setTimeout(self.reposition.bind(self), 500);
          }).catch(function () {
            btn.disabled = false;
            btn.dataset.busy = '0';
            btn.textContent = act.errorLabel || '自动操作没成功，可按提示手动完成';
            setTimeout(function () { btn.textContent = original; }, 2600);
          });
        });
      });

      // 清除上一步的“已尝试自动展开”标记，允许本步再试。
      STEPS.forEach(function (s) {
        [s.target, s.opener, s.waitFor].forEach(function (sel) {
          if (!sel) return;
          var n = $(sel);
          if (n) n.removeAttribute('data-ttg-tried');
        });
      });

      // 进入 Custom 表单相关步骤时，若用户漏切来源则自动切到 Custom，
      // 否则 Base URL / Key / 模型字段处于隐藏状态，高亮会落空。
      var customFields = ['#custom_api_url_text', '#api_key_custom', '#custom_model_id', '#model_custom_select'];
      if (step.target && customFields.indexOf(step.target) !== -1) {
        var sourceSel = $('#chat_completion_source');
        if (sourceSel && sourceSel.value !== 'custom') {
          setControlValue(sourceSel, 'custom');
        }
      }

      this.reposition();
      // 抽屉 / 动画可能延迟，稍后再定位一次。
      setTimeout(this.reposition.bind(this), 420);
    },

    reposition: function () {
      if (!this.bubble) return;
      var step = STEPS[this.idx];
      var el = step ? this.currentTarget(step) : null;
      var isNarrow = window.matchMedia && window.matchMedia('(max-width:640px)').matches;

      if (!el) {
        this.highlight.style.display = 'none';
        if (!isNarrow) {
          this.bubble.style.top = '50%';
          this.bubble.style.left = '50%';
          this.bubble.style.transform = 'translate(-50%,-50%)';
        } else {
          this.bubble.style.transform = 'none';
        }
        return;
      }

      try { el.scrollIntoView({ block: 'center' }); } catch (e) {}
      var r = el.getBoundingClientRect();
      var pad = 7;
      this.highlight.style.display = 'block';
      this.highlight.style.left = (r.left - pad) + 'px';
      this.highlight.style.top = (r.top - pad) + 'px';
      this.highlight.style.width = (r.width + pad * 2) + 'px';
      this.highlight.style.height = (r.height + pad * 2) + 'px';

      if (isNarrow) {
        this.bubble.style.transform = 'none';
        return;
      }

      var bw = this.bubble.offsetWidth || 360;
      var bh = this.bubble.offsetHeight || 200;
      var gap = 16;
      var left = Math.min(Math.max(r.left, 12), window.innerWidth - bw - 12);
      var top = r.bottom + gap;
      if (top + bh > window.innerHeight - 12) {
        top = r.top - bh - gap;
      }
      if (top < 12) top = 12;
      this.bubble.style.left = left + 'px';
      this.bubble.style.top = top + 'px';
      this.bubble.style.transform = 'none';
    },

    start: function () {
      try {
        if (!this.root) {
          this.injectStyle();
          this.buildDom();
        }
        this.idx = 0;
        this.root.style.display = 'block';
        this.render();
      } catch (e) { /* 引导失败绝不影响主应用 */ }
    },

    next: function () {
      if (this.idx >= STEPS.length - 1) return this.finish();
      this.idx++;
      this.render();
    },
    prev: function () {
      if (this.idx > 0) { this.idx--; this.render(); }
    },
    finish: function () {
      setDone(true);
      if (this.root) this.root.style.display = 'none';
    },
    reset: function () {
      setDone(false);
      this.start();
    }
  };

  function boot() {
    try {
      window.TTInAppGuide = Guide;
      var force = param('guide');
      if (force === '0') return;
      if (force === '1') { setTimeout(function () { Guide.start(); }, 1200); return; }
      if (isDone()) return;

      // 等主界面顶部入口渲染；最多等约 15 秒，避免异常环境空转。
      var tries = 0;
      var timer = setInterval(function () {
        tries++;
        var ready = $('#API-status-top') || $('#chat_completion_source');
        if (ready || tries > 30) {
          clearInterval(timer);
          if (ready) setTimeout(function () { Guide.start(); }, 900);
        }
      }, 500);
    } catch (e) {}
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
