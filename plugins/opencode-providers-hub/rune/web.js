// Browser-side assets inlined into the Rune embed document.
// Plain strings only: no backticks, no template substitutions, so the outer
// template literals stay intact.

const css = `
html, body { margin: 0; padding: 0; height: 100%; background: transparent; overflow: hidden; }
body { color: var(--dsw-alias-label-primary, #e6e8eb); font-family: var(--jh-font, "Segoe UI", "Microsoft YaHei", system-ui, sans-serif); color-scheme: dark; }
#root { height: 100%; }
.dim-jh-panelHost { box-sizing: border-box; height: 100%; min-height: 0; padding: 14px 16px 12px !important; }
.dim-jh-panelHost > .dim-jh-page { flex: 1 1 auto; min-height: 0; }
.dim-jh-railScroll::-webkit-scrollbar, .dim-jh-modalBody::-webkit-scrollbar, .dim-jh-mainScroll::-webkit-scrollbar { width: 8px; height: 8px; }
.dim-jh-railScroll::-webkit-scrollbar-thumb, .dim-jh-modalBody::-webkit-scrollbar-thumb, .dim-jh-mainScroll::-webkit-scrollbar-thumb { background: var(--dsw-alias-border-l2, #30343b); border-radius: 4px; }
.dim-jh-railScroll::-webkit-scrollbar-track, .dim-jh-modalBody::-webkit-scrollbar-track, .dim-jh-mainScroll::-webkit-scrollbar-track { background: transparent; }
`;

// Runs after the React runtime and before the vendor bundle. Installs the
// module loader the vendor client registers with, plus the two primitives it
// imports from the DSH design system.
const prelude = `(function () {
  var RT = globalThis.__JH_RUNTIME__;
  if (!RT) throw new Error("React runtime missing");
  var h = RT.react.createElement;
  function Menu(props) {
    if (!props.open) return props.anchor || null;
    var list = h("div", { className: "dim-jh-menuList", role: "menu" },
      (props.items || []).map(function (item) {
        return h("button", {
          key: item.id,
          type: "button",
          role: "menuitem",
          className: "dim-jh-menuItem",
          "data-selected": item.id === props.selectedId,
          onClick: function () {
            if (props.onClose) props.onClose();
            if (props.onSelect) props.onSelect(item.id);
          }
        }, item.label);
      }));
    if (props.anchor && typeof props.anchor === "object") {
      return h("div", { className: "dim-jh-menuAnchor" }, props.anchor, list);
    }
    return list;
  }
  function IconChevronDownOutlineRegular(props) {
    return h("svg", {
      className: props && props.className,
      width: 12, height: 12, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true"
    }, h("path", {
      d: "M3.8 6.2 8 10.4l4.2-4.2",
      stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round"
    }));
  }
  var externals = {
    react: RT.react,
    "react-dom": RT["react-dom"],
    "@deepseek-ai/dsh-client-ui-primitives": {
      Menu: Menu,
      IconChevronDownOutlineRegular: IconChevronDownOutlineRegular
    }
  };
  window.__JH_ENTRY__ = null;
  window.__JH_LOAD_ERROR__ = null;
  window.__ModuleLoader__ = {
    load: function (entry) {
      try {
        window.__JH_ENTRY__ = entry.factory(function (id) {
          if (Object.prototype.hasOwnProperty.call(externals, id)) return externals[id];
          throw new Error("unknown module: " + id);
        });
      } catch (error) {
        window.__JH_LOAD_ERROR__ = String((error && error.stack) || error);
      }
    }
  };
})();`;

// Runs after the vendor bundle registered itself. Bridges the page to the Rune
// plugin (RPC, open external, save-as, pick-file, theme), then mounts the
// original Jet Hub main panel into #root.
const boot = `(function () {
  var RT = globalThis.__JH_RUNTIME__;
  if (!RT) { document.body.textContent = "React runtime missing"; return; }
  var React = RT.react;
  var ReactDOMClient = RT["react-dom/client"];
  var noop = function () {};
  var pending = {};
  var outbox = [];
  var flushTimer = null;
  var seq = 0;

  function flush() {
    if (!(window.opencode && typeof window.opencode.postMessage === "function")) return false;
    while (outbox.length > 0) {
      var message = outbox[0];
      try {
        window.opencode.postMessage(message);
      } catch (error) {
        return false;
      }
      outbox.shift();
    }
    return true;
  }
  function post(message) {
    outbox.push(message);
    if (!flush() && flushTimer === null) {
      flushTimer = setInterval(function () {
        if (flush()) { clearInterval(flushTimer); flushTimer = null; }
      }, 100);
    }
    return true;
  }
  function send(kind, extra) {
    return new Promise(function (resolve, reject) {
      var id = "r" + (++seq);
      var timer = setTimeout(function () {
        if (pending[id]) { delete pending[id]; reject(new Error("操作超时")); }
      }, 180000);
      pending[id] = { resolve: resolve, reject: reject, timer: timer };
      var message = { kind: kind, id: id };
      if (extra) {
        for (var key in extra) {
          if (Object.prototype.hasOwnProperty.call(extra, key)) message[key] = extra[key];
        }
      }
      post(message);
    });
  }
  function settle(id, ok, value, error) {
    var item = pending[id];
    if (!item) return;
    delete pending[id];
    clearTimeout(item.timer);
    if (ok) item.resolve(value);
    else item.reject(new Error(error || "操作失败"));
  }

  function showDialog(message, withCancel) {
    return new Promise(function (resolve) {
      var overlay = document.createElement("div");
      overlay.style.cssText = "position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,0.5);";
      var card = document.createElement("div");
      card.style.cssText = "width:min(460px,100%);max-height:70vh;display:flex;flex-direction:column;gap:14px;padding:18px 20px;border-radius:12px;background:var(--dsw-alias-bg-layer-1,#1c1f24);border:1px solid var(--dsw-alias-border-default,#30343b);color:var(--dsw-alias-label-primary,#e6e8eb);box-shadow:0 18px 50px rgba(0,0,0,0.45);";
      var text = document.createElement("div");
      text.style.cssText = "white-space:pre-wrap;font-size:13px;line-height:20px;overflow:auto;";
      text.textContent = String(message == null ? "" : message);
      var row = document.createElement("div");
      row.style.cssText = "display:flex;gap:8px;justify-content:flex-end;";
      function makeButton(label, primary, value) {
        var button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.style.cssText = "appearance:none;cursor:pointer;font:inherit;font-size:13px;padding:6px 14px;border-radius:8px;border:1px solid " + (primary ? "transparent" : "var(--dsw-alias-border-default,#30343b)") + ";background:" + (primary ? "var(--dsw-alias-brand-primary,#4f8cff)" : "var(--dsw-alias-bg-layer-2,#22262c)") + ";color:" + (primary ? "var(--dsw-alias-label-primary-foreground,#ffffff)" : "var(--dsw-alias-label-primary,#e6e8eb)") + ";";
        button.addEventListener("click", function () { cleanup(); resolve(value); });
        return button;
      }
      function onKey(event) {
        if (event.key === "Escape") { cleanup(); resolve(false); }
      }
      function cleanup() {
        window.removeEventListener("keydown", onKey, true);
        overlay.remove();
      }
      if (withCancel) row.appendChild(makeButton("取消", false, false));
      row.appendChild(makeButton(withCancel ? "确定" : "知道了", true, true));
      card.appendChild(text);
      card.appendChild(row);
      overlay.appendChild(card);
      overlay.addEventListener("click", function (event) {
        if (event.target === overlay) { cleanup(); resolve(false); }
      });
      window.addEventListener("keydown", onKey, true);
      document.body.appendChild(overlay);
      setTimeout(function () { var last = row.lastChild; if (last && last.focus) last.focus(); }, 0);
    });
  }
  window.__jhConfirm = function (message) { return showDialog(message, true); };
  window.__jhAlert = function (message) { return showDialog(message, false).then(function () { return undefined; }); };
  window.__jhOpen = function (url) {
    var target = String(url || "");
    if (/^https?:\\/\\//i.test(target)) post({ kind: "openExternal", url: target });
    return { closed: false, close: function () { this.closed = true; }, focus: noop };
  };

  window.addEventListener("opencode:message", function (event) {
    var message = event && event.detail;
    if (!message || typeof message !== "object") return;
    if (message.kind === "theme") {
      var style = document.getElementById("jh-theme");
      if (!style) {
        style = document.createElement("style");
        style.id = "jh-theme";
        document.head.appendChild(style);
      }
      if (typeof message.css === "string") style.textContent = message.css;
      return;
    }
    if (message.kind === "rpcReply") {
      settle(message.id, message.ok === true, message.value, message.error);
      return;
    }
    if (message.kind === "saveReply") {
      settle(message.id, true, message.ok === true, null);
      return;
    }
    if (message.kind === "pickReply") {
      if (message.cancelled) settle(message.id, true, { cancelled: true }, null);
      else settle(message.id, message.ok === true, { cancelled: false, name: message.name, text: message.text }, message.error);
    }
  });

  function rpcCall(method, payload) {
    return send("rpc", { method: String(method), payload: payload == null ? {} : payload });
  }

  // Route CSV/JSON exports through the host's Save-As dialog: a blob anchor's
  // synthetic click has no download shelf inside the embed.
  document.addEventListener("click", function (event) {
    var target = event.target;
    if (!target || typeof target.closest !== "function") return;
    var anchor = target.closest("a[download]");
    if (anchor) {
      var href = anchor.getAttribute("href") || "";
      if (href.indexOf("blob:") !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      var name = anchor.getAttribute("download") || "export.csv";
      fetch(href).then(function (response) { return response.arrayBuffer(); }).then(function (buffer) {
        var content = new TextDecoder("utf-8", { ignoreBOM: true }).decode(buffer);
        return send("save", { name: name, content: content });
      }).catch(function (error) { console.error("[providers-hub] save failed", error); });
      return;
    }
    var link = target.closest("a[href]");
    if (link) {
      var linkHref = link.getAttribute("href") || "";
      if (/^https?:\\/\\//i.test(linkHref)) {
        event.preventDefault();
        event.stopPropagation();
        post({ kind: "openExternal", url: linkHref });
      }
    }
  }, true);

  // The vendored backup importer clicks a hidden file input. Route that through
  // the host's native picker and hand the input a real File so its onChange
  // parses the backup exactly as before.
  document.addEventListener("click", function (event) {
    var target = event.target;
    if (!target || target.tagName !== "INPUT" || target.type !== "file") return;
    var input = target;
    event.preventDefault();
    event.stopImmediatePropagation();
    send("pickFile", { extensions: ["json"], title: "选择 Jet Hub 备份文件" }).then(function (result) {
      if (!result || result.cancelled) return;
      var picked = new File([result.text], result.name || "backup.json", { type: "application/json" });
      var transfer = new DataTransfer();
      transfer.items.add(picked);
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }).catch(function (error) { console.error("[providers-hub] pick failed", error); });
  }, true);

  function installCompat() {
    if (typeof window.matchMedia !== "function") {
      window.matchMedia = function () {
        return { matches: false, media: "", addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop, dispatchEvent: function () { return false; } };
      };
    }
  }
  function loadEntry() {
    if (window.__JH_LOAD_ERROR__) throw new Error(window.__JH_LOAD_ERROR__);
    if (!window.__JH_ENTRY__ || typeof window.__JH_ENTRY__.apply !== "function") throw new Error("vendor bundle did not register");
    return window.__JH_ENTRY__;
  }
  function createContext(entry) {
    var registrations = [];
    var snapshot = { current: null };
    var store = { getSnapshot: function () { return snapshot; }, subscribe: function () { return noop; } };
    var directory = { store: store, load: function () { return Promise.resolve(); } };
    var connection = {
      rpc: { call: function (_mount, _endpoint, body) { return rpcCall(body && body.method, body && body.payload); } },
      fetch: { register: noop }
    };
    var ctx = {
      slots: {
        register: function (options, component) {
          registrations.push({ options: options, component: component });
          return noop;
        },
        inject: function (_name, callback) {
          try { callback(); } catch (error) { console.error("[providers-hub] slot inject failed", error); }
          return noop;
        }
      },
      connection: connection,
      effect: function (fn) {
        try { fn(); } catch (error) { console.error("[providers-hub] effect failed", error); }
        return noop;
      },
      inject: function (_deps, callback) {
        try { callback({}); } catch (error) {}
        return noop;
      },
      get: function () { return undefined; },
      modelDirectories: { directoryFor: function () { return directory; } },
      sessions: {},
      remote: {},
      logger: {
        info: noop,
        warn: function () { console.warn.apply(console, arguments); },
        error: function () { console.error.apply(console, arguments); }
      }
    };
    entry.apply(ctx);
    var main = registrations.filter(function (item) {
      return item.options && item.options.name === "main" && item.options.key === "jet-hub";
    })[0];
    if (!main) throw new Error("Jet Hub panel was not registered");
    return main;
  }
  function mount() {
    installCompat();
    var entry = loadEntry();
    var main = createContext(entry);
    var root = ReactDOMClient.createRoot(document.getElementById("root"));
    var props = typeof main.options.inject === "function" ? main.options.inject() : {};
    root.render(React.createElement(main.component, props));
    setTimeout(function () { post({ kind: "ready" }); }, 0);
  }
  window.addEventListener("error", function (event) {
    post({ kind: "log", level: "error", message: String(event.message || "script error") });
  });
  try {
    mount();
  } catch (error) {
    console.error("[providers-hub] mount failed", error);
    var host = document.getElementById("root");
    if (host) host.textContent = "Providers Hub 界面加载失败：" + String((error && error.message) || error);
    post({ kind: "log", level: "error", message: String((error && error.stack) || error) });
  }
})();`;

module.exports = { css, prelude, boot };
