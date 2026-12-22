/**
 * 开箱极简模式（TauriTavern 二次打包 / AGPL-3.0 衍生修改）
 * ------------------------------------------------------------------
 * 默认只保留“API 连接”和“角色管理”两个顶层入口，其余低频抽屉收纳；
 * 用户可通过顶栏胶囊一键回到完整高级界面。不删除任何功能，也保留
 * 开源许可与对应源码获取入口。
 *
 * 调试：
 *   window.TTSimpleMode.enable() / .disable() / .toggle()
 *   URL 加 ?simple=1 强制极简，?simple=0 强制完整模式
 *   localStorage 键：tt_simple_mode_v1（'0' = 高级，其余/缺省 = 极简）
 *
 * 说明：iOS 宿主原生抽屉栏（data-tt-drawer-bar）不在本项目发货范围；
 * 安卓使用系统 WebView 渲染本页顶栏，本模块在安卓生效。
 */

(function () {
  'use strict';

  var STORAGE_KEY = 'tt_simple_mode_v1';
  var REPO_URL = 'https://github.com/3553692870/TauriTavern';

  // 低频顶层抽屉的稳定标识（id 或 font-awesome 类片段）。
  // 保留：#API-status-top（连接）、#rightNavDrawerIcon（角色）。
  var HIDE_ICON_SELECTORS = [
    '#leftNavDrawerIcon', // AI 响应配置 / 生成参数
    '#WIDrawerIcon',      // 世界书
    '.fa-font',           // AI 响应格式化
    '.fa-user-cog',       // 用户设置
    '.fa-panorama',       // 背景图片
    '.fa-cubes',          // 扩展
    '.fa-face-smile'      // 用户人设 Persona
  ];

  function safeStorage() {
    try { return window.localStorage; } catch (e) { return null; }
  }

  function urlParam(name) {
    try {
      return new URLSearchParams(window.location.search).get(name);
    } catch (e) {
      return null;
    }
  }

  // 与 index.html <head> 内联防闪烁脚本保持同一判定。
  function initialSimple() {
    var forced = urlParam('simple');
    var ls = safeStorage();
    if (forced === '0') {
      if (ls) { try { ls.setItem(STORAGE_KEY, '0'); } catch (e) {} }
      return false;
    }
    if (forced === '1') {
      if (ls) { try { ls.setItem(STORAGE_KEY, '1'); } catch (e) {} }
      return true;
    }
    var saved = ls ? ls.getItem(STORAGE_KEY) : null;
    return saved !== '0'; // 缺省即极简
  }

  var simple = initialSimple();
  var switchLabelEl = null;

  function applyDocumentClass() {
    document.documentElement.classList.toggle('tt-simple', simple);
  }

  function persist() {
    var ls = safeStorage();
    if (ls) {
      try { ls.setItem(STORAGE_KEY, simple ? '1' : '0'); } catch (e) {}
    }
  }

  function updateSwitchLabel() {
    if (switchLabelEl) {
      switchLabelEl.textContent = simple ? '高级设置' : '极简模式';
    }
  }

  // 给低频顶层抽屉外壳打标记，作为 CSS :has() 之外的旧 WebView 兜底。
  function markHiddenDrawers() {
    if (!simple) return;
    var holder = document.getElementById('top-settings-holder');
    if (!holder) return;

    HIDE_ICON_SELECTORS.forEach(function (selector) {
      var icons;
      try {
        icons = holder.querySelectorAll(selector);
      } catch (e) {
        return;
      }
      Array.prototype.forEach.call(icons, function (icon) {
        var drawer = null;
        if (icon.closest) {
          drawer = icon.closest('#top-settings-holder > .drawer');
        } else {
          var node = icon.parentElement;
          while (node && node.parentElement !== holder) node = node.parentElement;
          drawer = node;
        }
        if (drawer && drawer.classList) drawer.classList.add('tt-sm-hide');
      });
    });
  }

  function setSimple(value) {
    simple = !!value;
    applyDocumentClass();
    persist();
    updateSwitchLabel();
    if (simple) markHiddenDrawers();
  }

  function openAbout() {
    if (document.getElementById('tt-sm-about-mask')) return;

    var mask = document.createElement('div');
    mask.id = 'tt-sm-about-mask';
    mask.innerHTML =
      '<div class="tt-sm-about" role="dialog" aria-modal="true" aria-label="关于">' +
        '<h3>关于本应用</h3>' +
        '<p>基于开源项目 TauriTavern（兼容 SillyTavern）二次打包，' +
          '按 AGPL-3.0 许可开放修改后的对应源代码。</p>' +
        '<p>本应用不内置、不共享、不代购任何 API Key；模型服务与费用由你自行向服务商申请和承担。</p>' +
        '<p>源代码地址：<a href="' + REPO_URL + '" target="_blank" rel="noopener noreferrer">' +
          REPO_URL + '</a></p>' +
        '<div class="tt-sm-row">' +
          '<button type="button" class="tt-sm-btn-ghost" data-close>关闭</button>' +
          '<button type="button" class="tt-sm-btn-primary" data-advanced>进入高级设置</button>' +
        '</div>' +
      '</div>';

    document.body.appendChild(mask);

    mask.addEventListener('click', function (event) {
      if (event.target === mask ||
          (event.target && event.target.hasAttribute && event.target.hasAttribute('data-close'))) {
        if (mask.parentNode) mask.parentNode.removeChild(mask);
      }
    });

    var advancedBtn = mask.querySelector('[data-advanced]');
    if (advancedBtn) {
      advancedBtn.addEventListener('click', function () {
        setSimple(false);
        if (mask.parentNode) mask.parentNode.removeChild(mask);
      });
    }
  }

  function makeChip(text, quiet) {
    var chip = document.createElement('span');
    chip.className = 'tt-sm-chip' + (quiet ? ' tt-sm-chip-quiet' : '');
    chip.textContent = text;
    return chip;
  }

  function buildEntry(id, chip, onClick) {
    var drawer = document.createElement('div');
    drawer.className = 'drawer';
    drawer.id = id;

    var toggle = document.createElement('div');
    toggle.className = 'drawer-toggle drawer-header';
    toggle.setAttribute('role', 'button');
    toggle.setAttribute('tabindex', '0');
    toggle.appendChild(chip);

    toggle.addEventListener('click', onClick);
    toggle.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        onClick();
      }
    });

    drawer.appendChild(toggle);
    return drawer;
  }

  function buildSwitch() {
    var holder = document.getElementById('top-settings-holder');
    if (!holder || document.getElementById('tt-sm-switch')) return;

    switchLabelEl = makeChip(simple ? '高级设置' : '极简模式', false);
    var switchDrawer = buildEntry('tt-sm-switch', switchLabelEl, function () {
      setSimple(!simple);
    });

    var aboutChip = makeChip('关于', true);
    var aboutDrawer = buildEntry('tt-sm-about-entry', aboutChip, openAbout);

    holder.appendChild(switchDrawer);
    holder.appendChild(aboutDrawer);
  }

  var holderObserver = null;

  function observeHolder() {
    var holder = document.getElementById('top-settings-holder');
    if (!holder || holderObserver || typeof MutationObserver === 'undefined') return;

    var scheduled = false;
    holderObserver = new MutationObserver(function () {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(function () {
        scheduled = false;
        markHiddenDrawers();
      });
    });
    // 扩展可能异步新增顶层抽屉，监听直接子节点与图标 class 变化即可。
    holderObserver.observe(holder, { childList: true, subtree: false });
  }

  function boot() {
    applyDocumentClass();

    var tries = 0;
    var timer = setInterval(function () {
      tries++;
      var holder = document.getElementById('top-settings-holder');
      if (holder) {
        clearInterval(timer);
        markHiddenDrawers();
        buildSwitch();
        observeHolder();
      } else if (tries > 40) {
        clearInterval(timer);
      }
    }, 300);
  }

  window.TTSimpleMode = {
    enable: function () { setSimple(true); },
    disable: function () { setSimple(false); },
    toggle: function () { setSimple(!simple); },
    isSimple: function () { return simple; }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
