(() => {
  if (window.__TECH101_WIDGET_LOADED__) return;
  window.__TECH101_WIDGET_LOADED__ = true;

  const currentScript =
    document.currentScript ||
    Array.from(document.scripts).find((s) => (s.src || "").includes("widget.js"));

  function ensureInterFont() {
    if (!document.head || document.querySelector('link[data-tech101-font="inter"]')) return;
    const existing = Array.from(document.querySelectorAll('link[rel="stylesheet"]')).some((l) =>
      (l.href || "").includes("fonts.googleapis.com/css2?family=Inter")
    );
    if (existing) return;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap";
    link.setAttribute("data-tech101-font", "inter");
    document.head.appendChild(link);
  }

  function resolveApiBase() {
    const attrBase = currentScript?.dataset?.apiBase;
    if (attrBase) return attrBase.replace(/\/+$/, "");

    const fromQuery = new URLSearchParams(window.location.search).get("api");
    if (fromQuery) return fromQuery.replace(/\/+$/, "");

    if (currentScript?.src) {
      try {
        const scriptUrl = new URL(currentScript.src, window.location.href);
        if (scriptUrl.protocol === "http:" || scriptUrl.protocol === "https:") {
          return scriptUrl.origin.replace(/\/+$/, "");
        }
      } catch {
        // Fallback below
      }
    }

    if (window.location.protocol === "file:") return "http://127.0.0.1:8000";
    return window.location.origin.replace(/\/+$/, "");
  }

  const API_BASE = resolveApiBase();
  const BOT_TITLE = currentScript?.dataset?.title || "Tech101 Assistant";
  const BOT_GREETING = currentScript?.dataset?.greeting || "How can I help today?";
  const BOT_SUBTITLE =
    currentScript?.dataset?.subtitle || "Ask about Tech101 services, pricing, or just say hello.";
  const FAB_TOOLTIP = currentScript?.dataset?.tooltip || "Ask Tech101";
  const POSITION = currentScript?.dataset?.position === "bottom-left" ? "bottom-left" : "bottom-right";
  const TURNSTILE_SITE_KEY = (currentScript?.dataset?.turnstileSitekey || "").trim();

  const SESSION_KEY = `tech101_guest_session:${API_BASE}`;
  const WIDGET_OPEN_KEY = `tech101_widget_open:${API_BASE}`;
  const MAX_PROMPT_LENGTH = 2000;
  const COUNTER_SHOW_THRESHOLD = 1500;

  const TECH101_MARK_SVG = `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="-94 0 780 774" aria-hidden="true">
      <g>
        <path fill="#26a9e0" d="M202.35 235.39 13.93 186.03V10l188.42 90.75z" />
        <path fill="#26a9e0" d="m326.21 269.26-107.16-28.41V108.37l107.16 50.69z" />
        <path fill="#26a9e0" d="m400.47 288.27-61.06-15.86V165.7l61.06 29.51z" />
        <path fill="#26a9e0" d="m400.47 384.47-61.06-1.35v-99.9l61.06 13.56z" />
        <path fill="#26a9e0" d="m400.47 476.69-61.06 15.12v-97.15l61.06-.98z" />
        <path fill="#26a9e0" d="m400.47 577.69-61.06 28.46V502.07l61.06-16.36z" />
        <path fill="#26a9e0" d="m326.21 383.12-107.16-2.26V254.69l107.16 24.22z" />
        <path fill="#26a9e0" d="m326.21 495.4-107.16 24.61V398.5l107.16-3.84z" />
        <path fill="#26a9e0" d="m326.21 612.3-107.16 52.3V533.86l107.16-28.07z" />
        <path fill="#26a9e0" d="M202.35 673.06 13.93 763.8V587.69l188.42-49.22z" />
        <path fill="#26a9e0" d="m424.22 292.72 42.79 9.42v61.89h-42.79z" />
        <path fill="#26a9e0" d="m505.76 284.65 26.64 6.18v39.83h-26.64z" />
        <path fill="#26a9e0" d="m482.88 359.72 33.37 8.88v47.63h-33.37z" />
        <path fill="#ee4023" d="m202.35 380.86-188.42-4.75V206.56l188.42 42.84z" />
        <path fill="#ee4023" d="m202.35 523.86-188.42 44.6V403.12l188.42-4.62z" />
        <path fill="#ee4023" d="m554.73 332 22.87 5.39v32.29h-22.87z" />
        <path fill="#ee4023" d="M426.37 387.98h42.79v57.58l-42.79 10.49z" />
        <path fill="#ee4023" d="m194.73 685.53 141.33-66.08v43.39L194.73 734.5z" />
      </g>
    </svg>
  `.trim();

  const WIDGET_STYLES = `
    :host {
      all: initial;
      font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color-scheme: light;
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
    }

    *, *::before, *::after {
      box-sizing: border-box;
    }

    /* Guarantee HTML hidden overrides author display rules (flex/grid) inside Shadow DOM */
    [hidden] {
      display: none !important;
    }

    .widget-root {
      position: fixed;
      ${POSITION === "bottom-left" ? "left: 24px;" : "right: 24px;"}
      bottom: 24px;
      z-index: 2147483000;
      display: flex;
      flex-direction: column;
      align-items: ${POSITION === "bottom-left" ? "flex-start" : "flex-end"};
      font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #0f172a;
    }

    /* Circular Launcher + Hover Tooltip */
    .fab-wrap {
      position: relative;
      display: flex;
      align-items: center;
      gap: 10px;
      flex-direction: ${POSITION === "bottom-left" ? "row-reverse" : "row"};
    }

    .fab-tooltip {
      padding: 7px 12px;
      border-radius: 9999px;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      box-shadow: 0 10px 24px -8px rgba(15, 23, 42, 0.16), 0 2px 6px rgba(15, 23, 42, 0.05);
      color: #0f172a;
      font-size: 12.5px;
      font-weight: 500;
      line-height: 1;
      white-space: nowrap;
      pointer-events: none;
      opacity: 0;
      transform: translateX(${POSITION === "bottom-left" ? "-6px" : "6px"});
      transition: opacity 0.16s ease, transform 0.16s ease;
    }

    .fab-wrap:hover .fab-tooltip,
    .fab-wrap:focus-within .fab-tooltip {
      opacity: 1;
      transform: translateX(0);
    }

    .fab-wrap.is-open .fab-tooltip {
      opacity: 0 !important;
      pointer-events: none;
    }

    .chat-fab {
      position: relative;
      width: 60px;
      height: 60px;
      border-radius: 9999px;
      border: 1px solid #e2e8f0;
      background: #ffffff;
      color: #0f172a;
      box-shadow: 0 12px 30px -6px rgba(15, 23, 42, 0.16), 0 3px 10px -2px rgba(15, 23, 42, 0.07);
      display: grid;
      place-items: center;
      cursor: pointer;
      padding: 0;
      outline: none;
      transition: box-shadow 0.18s ease, border-color 0.15s ease;
    }

    .chat-fab:hover,
    .chat-fab:focus-visible {
      border-color: #cbd5e1;
      box-shadow: 0 16px 36px -8px rgba(15, 23, 42, 0.22), 0 0 0 3px rgba(15, 23, 42, 0.06);
    }

    .fab-logo {
      width: 38px;
      height: 38px;
      display: grid;
      place-items: center;
      transition: opacity 0.16s ease;
    }

    .fab-logo svg {
      width: 38px;
      height: 38px;
      display: block;
    }

    .fab-close {
      position: absolute;
      opacity: 0;
      transition: opacity 0.16s ease;
    }

    .chat-fab.is-open .fab-logo {
      opacity: 0;
    }

    .chat-fab.is-open .fab-close {
      opacity: 1;
    }

    .fab-status {
      position: absolute;
      top: 2px;
      right: 2px;
      width: 12px;
      height: 12px;
      border-radius: 9999px;
      border: 2.5px solid #ffffff;
      background: #f59e0b;
      transition: background-color 0.2s ease, opacity 0.15s ease;
    }

    .fab-status.online { background: #10b981; }
    .fab-status.offline { background: #ef4444; }
    .chat-fab.is-open .fab-status { opacity: 0; }

    /* Open Chat Panel */
    .chat-panel {
      position: fixed;
      ${POSITION === "bottom-left" ? "left: 24px;" : "right: 24px;"}
      bottom: 96px;
      width: min(392px, calc(100vw - 32px));
      height: min(580px, calc(100dvh - 116px));
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 20px;
      box-shadow: 0 24px 56px -14px rgba(15, 23, 42, 0.16), 0 4px 16px -4px rgba(15, 23, 42, 0.06);
      display: flex;
      flex-direction: column;
      overflow: hidden;
      transform-origin: ${POSITION === "bottom-left" ? "bottom left" : "bottom right"};
    }

    /* Header */
    .chat-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 13px 16px;
      background: #ffffff;
      border-bottom: 1px solid #f1f5f9;
      flex-shrink: 0;
    }

    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
    }

    .brand-mark {
      width: 34px;
      height: 34px;
      border-radius: 9999px;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      display: grid;
      place-items: center;
      box-shadow: 0 2px 6px rgba(15, 23, 42, 0.04);
      overflow: hidden;
      flex-shrink: 0;
    }

    .brand-mark svg {
      width: 22px;
      height: 22px;
      display: block;
    }

    .brand-copy h1 {
      margin: 0;
      font-size: 14.5px;
      font-weight: 600;
      line-height: 1.2;
      letter-spacing: -0.015em;
      color: #0f172a;
    }

    .status-row {
      display: flex;
      align-items: center;
      gap: 5px;
      margin-top: 2px;
    }

    .status-dot {
      width: 6.5px;
      height: 6.5px;
      border-radius: 9999px;
      background: #f59e0b;
      transition: background-color 0.2s ease;
    }

    .status-dot.online { background: #10b981; }
    .status-dot.offline { background: #ef4444; }

    .status-text {
      font-size: 11.5px;
      line-height: 1.2;
      color: #64748b;
    }

    .icon-btn {
      width: 30px;
      height: 30px;
      border-radius: 8px;
      border: 1px solid transparent;
      background: transparent;
      color: #64748b;
      display: grid;
      place-items: center;
      cursor: pointer;
      padding: 0;
      outline: none;
      transition: background-color 0.14s ease, color 0.14s ease;
    }

    .header-actions {
      display: flex;
      align-items: center;
      gap: 4px;
    }

    .icon-btn:hover:not(:disabled),
    .icon-btn:focus-visible:not(:disabled) {
      background: #f1f5f9;
      color: #0f172a;
    }

    .icon-btn.danger:hover:not(:disabled),
    .icon-btn.danger:focus-visible:not(:disabled) {
      background: #fef2f2;
      color: #dc2626;
    }

    .icon-btn:disabled {
      opacity: 0.38;
      cursor: not-allowed;
    }

    /* In-Panel Delete Confirmation Overlay */
    .confirm-overlay {
      position: absolute;
      inset: 0;
      z-index: 20;
      background: rgba(15, 23, 42, 0.24);
      backdrop-filter: blur(2px);
      display: grid;
      place-items: center;
      padding: 20px;
      animation: fadeIn 0.14s ease-out;
    }

    .confirm-card {
      width: 100%;
      max-width: 288px;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 16px;
      padding: 18px;
      box-shadow: 0 20px 44px -12px rgba(15, 23, 42, 0.22);
    }

    .confirm-card h3 {
      margin: 0 0 6px;
      font-size: 15px;
      font-weight: 600;
      line-height: 1.3;
      color: #0f172a;
    }

    .confirm-card p {
      margin: 0 0 16px;
      font-size: 13px;
      line-height: 1.45;
      color: #475569;
    }

    .confirm-actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
    }

    .confirm-btn {
      height: 32px;
      padding: 0 13px;
      border-radius: 9px;
      border: 1px solid #e2e8f0;
      background: #ffffff;
      color: #0f172a;
      font-family: inherit;
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
      transition: background-color 0.14s ease, border-color 0.14s ease;
    }

    .confirm-btn:hover:not(:disabled) {
      background: #f8fafc;
      border-color: #cbd5e1;
    }

    .confirm-btn.danger {
      background: #dc2626;
      border-color: #dc2626;
      color: #ffffff;
    }

    .confirm-btn.danger:hover:not(:disabled) {
      background: #b91c1c;
      border-color: #b91c1c;
    }

    .confirm-btn:disabled {
      opacity: 0.55;
      cursor: not-allowed;
    }

    @keyframes fadeIn {
      from { opacity: 0; }
      to { opacity: 1; }
    }

    /* Message Stream */
    .messages-area {
      flex: 1;
      overflow-y: auto;
      overscroll-behavior: contain;
      padding: 16px 16px 8px;
      background: #ffffff;
      scroll-behavior: smooth;
    }

    .messages-area::-webkit-scrollbar { width: 5px; }
    .messages-area::-webkit-scrollbar-thumb {
      background: #e2e8f0;
      border-radius: 9999px;
    }

    /* Compact Welcome Screen */
    .empty-state {
      min-height: 100%;
      display: flex;
      flex-direction: column;
      justify-content: center;
      padding: 16px 4px;
    }

    .empty-intro {
      margin-bottom: 18px;
    }

    .empty-state h2 {
      margin: 0 0 5px;
      font-size: 18px;
      font-weight: 600;
      line-height: 1.25;
      letter-spacing: -0.02em;
      color: #0f172a;
    }

    .empty-state p {
      margin: 0;
      font-size: 13px;
      line-height: 1.45;
      color: #64748b;
    }

    .starter-grid {
      display: flex;
      flex-direction: column;
      gap: 7px;
      width: 100%;
    }

    .starter-chip {
      width: 100%;
      text-align: left;
      padding: 10px 13px;
      border-radius: 12px;
      border: 1px solid #e2e8f0;
      background: #f8fafc;
      color: #0f172a;
      font-family: inherit;
      font-size: 13px;
      font-weight: 500;
      line-height: 1.3;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      outline: none;
      transition: border-color 0.14s ease, background-color 0.14s ease, transform 0.12s ease;
    }

    .starter-chip:hover,
    .starter-chip:focus-visible {
      background: #ffffff;
      border-color: #cbd5e1;
      transform: translateY(-1px);
    }

    .starter-arrow {
      color: #94a3b8;
      flex-shrink: 0;
      transition: transform 0.14s ease, color 0.14s ease;
    }

    .starter-chip:hover .starter-arrow {
      color: #0f172a;
      transform: translateX(2px);
    }

    /* Message Rows */
    .message-list {
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding-bottom: 4px;
    }

    .msg-row {
      display: flex;
      flex-direction: column;
    }

    .msg-row.is-new {
      animation: fadeUp 0.16s ease-out;
    }

    .msg-row.user {
      align-items: flex-end;
    }

    .msg-row.model {
      align-items: flex-start;
    }

    .bubble {
      max-width: 86%;
      padding: 10px 13.5px;
      border-radius: 16px;
      font-size: 13.75px;
      line-height: 1.52;
      word-wrap: break-word;
      overflow-wrap: anywhere;
    }

    .msg-row.user .bubble {
      background: #0f172a;
      color: #ffffff;
      border-bottom-right-radius: 5px;
      white-space: pre-wrap;
    }

    .msg-row.model .bubble {
      background: #f8fafc;
      color: #0f172a;
      border: 1px solid #e2e8f0;
      border-bottom-left-radius: 5px;
    }

    .bubble p { margin: 0 0 6px; }
    .bubble p:last-child { margin-bottom: 0; }
    .bubble ul, .bubble ol { margin: 4px 0; padding-left: 18px; }
    .bubble li + li { margin-top: 3px; }
    .bubble code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 12.5px;
      background: #e2e8f0;
      padding: 1px 5px;
      border-radius: 5px;
    }
    .bubble pre {
      margin: 6px 0;
      padding: 9px 11px;
      border-radius: 10px;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      overflow-x: auto;
    }
    .bubble pre code {
      background: transparent;
      padding: 0;
      font-size: 12px;
    }
    .bubble a {
      color: #2563eb;
      text-decoration: underline;
      text-underline-offset: 2px;
    }
    .bubble .md-table-wrap {
      margin: 6px 0;
      overflow-x: auto;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      background: #ffffff;
    }
    .bubble table {
      width: 100%;
      border-collapse: collapse;
      font-size: 12.5px;
      line-height: 1.4;
      text-align: left;
    }
    .bubble th,
    .bubble td {
      padding: 6px 9px;
      border-bottom: 1px solid #f1f5f9;
      vertical-align: top;
    }
    .bubble th {
      background: #f8fafc;
      font-weight: 600;
      color: #0f172a;
      border-bottom-color: #e2e8f0;
    }
    .bubble tr:last-child td {
      border-bottom: none;
    }

    .msg-meta {
      display: flex;
      align-items: center;
      margin-top: 3px;
      padding-left: 2px;
      opacity: 0;
      transition: opacity 0.14s ease;
    }

    .msg-row.model:hover .msg-meta,
    .msg-row.model:focus-within .msg-meta {
      opacity: 1;
    }

    @media (hover: none) {
      .msg-meta {
        opacity: 0.8;
      }
      .fab-tooltip {
        display: none;
      }
    }

    .copy-btn {
      border: none;
      background: transparent;
      color: #64748b;
      font-family: inherit;
      font-size: 11px;
      font-weight: 500;
      cursor: pointer;
      padding: 2px 6px;
      border-radius: 5px;
      transition: background-color 0.14s ease, color 0.14s ease;
    }

    .copy-btn:hover {
      color: #0f172a;
      background: #f1f5f9;
    }

    /* Typing Indicator */
    .typing-dots {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 4px 2px;
    }

    .typing-dots span {
      width: 6px;
      height: 6px;
      border-radius: 9999px;
      background: #94a3b8;
      animation: bounce 1.2s infinite ease-in-out;
    }

    .typing-dots span:nth-child(2) { animation-delay: 0.15s; }
    .typing-dots span:nth-child(3) { animation-delay: 0.3s; }

    /* Error Banner */
    .error-banner {
      margin: 0 14px 8px;
      padding: 8px 12px;
      border-radius: 10px;
      background: #fef2f2;
      border: 1px solid #fecaca;
      color: #b91c1c;
      font-size: 12.5px;
      line-height: 1.4;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-shrink: 0;
    }

    .error-dismiss {
      border: none;
      background: transparent;
      color: inherit;
      font-size: 17px;
      line-height: 1;
      cursor: pointer;
      padding: 0 4px;
    }

    /* Uncluttered Composer Pill */
    .composer-wrap {
      padding: 10px 14px 14px;
      background: #ffffff;
      border-top: 1px solid #f1f5f9;
      flex-shrink: 0;
    }

    .composer {
      display: flex;
      align-items: flex-end;
      gap: 8px;
      padding: 8px 8px 8px 14px;
      border-radius: 16px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      transition: border-color 0.14s ease, background-color 0.14s ease, box-shadow 0.14s ease;
    }

    .composer:focus-within {
      background: #ffffff;
      border-color: #cbd5e1;
      box-shadow: 0 0 0 3px rgba(15, 23, 42, 0.05);
    }

    .prompt-input {
      flex: 1;
      display: block;
      min-width: 0;
      border: none;
      outline: none;
      resize: none;
      overflow-y: hidden;
      background: transparent;
      color: #0f172a;
      font-family: inherit;
      font-size: 16px;
      line-height: 22px;
      min-height: 32px;
      height: 32px;
      max-height: 112px;
      margin: 0;
      padding: 5px 0;
    }

    .prompt-input::placeholder { color: #94a3b8; }

    .composer-controls {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }

    .char-count {
      font-size: 11px;
      color: #94a3b8;
      font-variant-numeric: tabular-nums;
    }

    .char-count.warn {
      color: #d97706;
      font-weight: 500;
    }

    .send-btn {
      width: 32px;
      height: 32px;
      border-radius: 11px;
      border: 1px solid transparent;
      background: #0f172a;
      color: #ffffff;
      box-shadow: 0 4px 10px -2px rgba(15, 23, 42, 0.24);
      display: grid;
      place-items: center;
      cursor: pointer;
      padding: 0;
      outline: none;
      transition: transform 0.14s ease, background-color 0.15s ease, box-shadow 0.15s ease, border-color 0.15s ease;
    }

    .send-btn svg {
      transform: translateX(0.5px);
      transition: transform 0.16s cubic-bezier(0.22, 1, 0.36, 1);
    }

    .send-btn:hover:not(:disabled),
    .send-btn:focus-visible:not(:disabled) {
      transform: translateY(-1px);
      background: #1e293b;
      box-shadow: 0 6px 14px -3px rgba(15, 23, 42, 0.3);
    }

    .send-btn:hover:not(:disabled) svg {
      transform: translate(1.5px, -0.5px);
    }

    .send-btn:disabled {
      background: #f1f5f9;
      border-color: #e2e8f0;
      color: #94a3b8;
      box-shadow: none;
      cursor: not-allowed;
    }

    @keyframes fadeUp {
      from { opacity: 0; transform: translateY(4px); }
      to { opacity: 1; transform: translateY(0); }
    }

    @keyframes bounce {
      0%, 80%, 100% { transform: translateY(0); opacity: 0.45; }
      40% { transform: translateY(-4px); opacity: 1; }
    }

    @media (max-width: 520px) {
      .widget-root {
        ${POSITION === "bottom-left" ? "left: 16px;" : "right: 16px;"}
        bottom: 16px;
      }

      .chat-panel {
        right: 12px;
        left: 12px;
        width: auto;
        bottom: 86px;
        height: calc(100svh - 102px);
      }

      .fab-tooltip {
        display: none;
      }
    }
  `;

  function escapeHtml(text) {
    return text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatInlineMarkdown(rawLine) {
    const inlineCodes = [];
    const withCodeTokens = rawLine.replace(/`([^`]+)`/g, (_, code) => {
      const idx = inlineCodes.length;
      inlineCodes.push(`<code>${escapeHtml(code)}</code>`);
      return `@@INLINECODE_${idx}@@`;
    });

    const formatted = escapeHtml(withCodeTokens)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*\n]+)\*/g, "<em>$1</em>")
      .replace(
        /\[([^\]]+)\]\(((?:https?:\/\/|mailto:|tel:)[^\s)]+)\)/gi,
        (_, label, url) => {
          const isHttp = /^https?:\/\//i.test(url);
          return isHttp
            ? `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`
            : `<a href="${url}">${label}</a>`;
        }
      );

    return formatted.replace(
      /@@INLINECODE_(\d+)@@/g,
      (match, idx) => inlineCodes[Number(idx)] ?? match
    );
  }

  function splitTableRow(line) {
    let normalized = line.trim();
    if (normalized.startsWith("|")) normalized = normalized.slice(1);
    if (normalized.endsWith("|")) normalized = normalized.slice(0, -1);
    return normalized.split("|").map((cell) => cell.trim());
  }

  function isTableSeparatorLine(line) {
    return /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(line.trim());
  }

  function renderSafeMarkdown(rawText) {
    const codeBlocks = [];
    const withPlaceholders = rawText.replace(/```[\w-]*\n?([\s\S]*?)```/g, (_, code) => {
      const idx = codeBlocks.length;
      codeBlocks.push(`<pre><code>${escapeHtml(code.trimEnd())}</code></pre>`);
      return `\n@@CODEBLOCK_${idx}@@\n`;
    });

    const lines = withPlaceholders.split(/\r?\n/);
    const parts = [];
    let listType = null;

    const closeList = () => {
      if (listType) {
        parts.push(`</${listType}>`);
        listType = null;
      }
    };

    for (let i = 0; i < lines.length; i += 1) {
      const trimmed = lines[i].trim();
      const blockMatch = /^@@CODEBLOCK_(\d+)@@$/.exec(trimmed);
      if (blockMatch && codeBlocks[Number(blockMatch[1])] !== undefined) {
        closeList();
        parts.push(codeBlocks[Number(blockMatch[1])]);
        continue;
      }

      if (trimmed.includes("|") && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
        closeList();
        const headers = splitTableRow(trimmed);
        const bodyRows = [];
        i += 2;
        while (i < lines.length) {
          const rowLine = lines[i].trim();
          if (!rowLine || !rowLine.includes("|")) {
            i -= 1;
            break;
          }
          bodyRows.push(splitTableRow(rowLine));
          i += 1;
        }
        const ths = headers.map((h) => `<th>${formatInlineMarkdown(h)}</th>`).join("");
        const trs = bodyRows
          .map((cells) => {
            const padded = headers.map((_, idx) => `<td>${formatInlineMarkdown(cells[idx] ?? "")}</td>`);
            return `<tr>${padded.join("")}</tr>`;
          })
          .join("");
        parts.push(`<div class="md-table-wrap"><table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div>`);
        continue;
      }

      const bulletMatch = /^[-*]\s+(.+)$/.exec(trimmed);
      const orderedMatch = /^\d+\.\s+(.+)$/.exec(trimmed);
      const headingMatch = /^#{1,4}\s+(.+)$/.exec(trimmed);

      if (bulletMatch) {
        if (listType !== "ul") {
          closeList();
          listType = "ul";
          parts.push("<ul>");
        }
        parts.push(`<li>${formatInlineMarkdown(bulletMatch[1])}</li>`);
      } else if (orderedMatch) {
        if (listType !== "ol") {
          closeList();
          listType = "ol";
          parts.push("<ol>");
        }
        parts.push(`<li>${formatInlineMarkdown(orderedMatch[1])}</li>`);
      } else if (headingMatch) {
        closeList();
        parts.push(`<p><strong>${formatInlineMarkdown(headingMatch[1])}</strong></p>`);
      } else if (!trimmed) {
        closeList();
      } else {
        closeList();
        parts.push(`<p>${formatInlineMarkdown(trimmed)}</p>`);
      }
    }

    closeList();
    return parts.join("") || `<p>${escapeHtml(rawText)}</p>`;
  }

  function mountWidget() {
    if (document.querySelector("tech101-chat-widget")) return;
    ensureInterFont();

    const host = document.createElement("tech101-chat-widget");
    const shadow = host.attachShadow({ mode: "open" });

    const starterArrowSvg = `
      <svg class="starter-arrow" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M5 12h14" />
        <path d="M13 6l6 6-6 6" />
      </svg>
    `;

    shadow.innerHTML = `
      <style>${WIDGET_STYLES}</style>
      <div class="widget-root">
        <section
          id="chat-panel"
          class="chat-panel"
          role="dialog"
          aria-label="${escapeHtml(BOT_TITLE)}"
          aria-hidden="true"
          hidden
        >
          <header class="chat-header">
            <div class="brand">
              <div class="brand-mark" aria-hidden="true">${TECH101_MARK_SVG}</div>
              <div class="brand-copy">
                <h1>${escapeHtml(BOT_TITLE)}</h1>
                <div class="status-row">
                  <span id="status-dot" class="status-dot" aria-hidden="true"></span>
                  <span id="status-text" class="status-text">Connecting...</span>
                </div>
              </div>
            </div>
            <div class="header-actions">
              <button
                id="delete-chat-btn"
                class="icon-btn danger"
                type="button"
                title="Delete chat"
                aria-label="Delete chat"
                hidden
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M3 6h18" />
                  <path d="M8 6V4h8v2" />
                  <path d="M19 6l-1 14H6L5 6" />
                </svg>
              </button>
              <button id="close-panel-btn" class="icon-btn" type="button" title="Minimize chat" aria-label="Minimize chat">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </button>
            </div>
          </header>

          <section id="messages-area" class="messages-area" aria-live="polite" aria-label="Conversation messages">
            <div id="empty-state" class="empty-state">
              <div class="empty-intro">
                <h2>${escapeHtml(BOT_GREETING)}</h2>
                <p>${escapeHtml(BOT_SUBTITLE)}</p>
              </div>
              <div class="starter-grid" role="group" aria-label="Suggested prompts">
                <button class="starter-chip" type="button" data-prompt="Hello! How can you help me?">
                  <span>Say hello</span>${starterArrowSvg}
                </button>
                <button class="starter-chip" type="button" data-prompt="What services and pricing do you offer?">
                  <span>Services &amp; pricing</span>${starterArrowSvg}
                </button>
                <button class="starter-chip" type="button" data-prompt="How can I contact your team?">
                  <span>Contact &amp; office hours</span>${starterArrowSvg}
                </button>
              </div>
            </div>
            <div id="message-list" class="message-list" hidden></div>
          </section>

          <div id="error-banner" class="error-banner" role="alert" hidden>
            <span id="error-message"></span>
            <button id="error-dismiss" class="error-dismiss" type="button" aria-label="Dismiss error">&times;</button>
          </div>

          <footer class="composer-wrap">
            <form id="chat-form" class="composer" novalidate>
              <textarea
                id="prompt-input"
                class="prompt-input"
                rows="1"
                maxlength="${MAX_PROMPT_LENGTH}"
                placeholder="Ask anything..."
                aria-label="Message input"
              ></textarea>
              <div class="composer-controls">
                <span id="char-count" class="char-count" aria-hidden="true" hidden></span>
                <button id="send-btn" class="send-btn" type="submit" aria-label="Send message" disabled>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M3.478 2.404a.75.75 0 0 0-.926.941l2.432 7.905H13.5a.75.75 0 0 1 0 1.5H4.984l-2.432 7.905a.75.75 0 0 0 .926.94 60.519 60.519 0 0 0 18.445-8.986.75.75 0 0 0 0-1.218A60.517 60.517 0 0 0 3.478 2.404Z" />
                  </svg>
                </button>
              </div>
            </form>
          </footer>

          <div id="confirm-overlay" class="confirm-overlay" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" hidden>
            <div class="confirm-card">
              <h3 id="confirm-title">Delete this chat?</h3>
              <p>This will permanently delete your current conversation history.</p>
              <div class="confirm-actions">
                <button id="confirm-cancel-btn" class="confirm-btn" type="button">Cancel</button>
                <button id="confirm-delete-btn" class="confirm-btn danger" type="button">Delete</button>
              </div>
            </div>
          </div>
        </section>

        <div id="fab-wrap" class="fab-wrap">
          <span class="fab-tooltip" aria-hidden="true">${escapeHtml(FAB_TOOLTIP)}</span>
          <button
            id="chat-launcher"
            class="chat-fab"
            type="button"
            aria-label="Open ${escapeHtml(BOT_TITLE)}"
            aria-expanded="false"
            aria-controls="chat-panel"
          >
            <span id="fab-status-dot" class="fab-status" aria-hidden="true"></span>
            <span class="fab-logo">${TECH101_MARK_SVG}</span>
            <svg class="fab-close" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M18 6L6 18" />
              <path d="M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(host);

    const els = {
      chatPanel: shadow.getElementById("chat-panel"),
      fabWrap: shadow.getElementById("fab-wrap"),
      chatLauncher: shadow.getElementById("chat-launcher"),
      deleteChatBtn: shadow.getElementById("delete-chat-btn"),
      closePanelBtn: shadow.getElementById("close-panel-btn"),
      fabStatusDot: shadow.getElementById("fab-status-dot"),
      statusDot: shadow.getElementById("status-dot"),
      statusText: shadow.getElementById("status-text"),
      messagesArea: shadow.getElementById("messages-area"),
      emptyState: shadow.getElementById("empty-state"),
      messageList: shadow.getElementById("message-list"),
      errorBanner: shadow.getElementById("error-banner"),
      errorMessage: shadow.getElementById("error-message"),
      errorDismiss: shadow.getElementById("error-dismiss"),
      chatForm: shadow.getElementById("chat-form"),
      promptInput: shadow.getElementById("prompt-input"),
      charCount: shadow.getElementById("char-count"),
      sendBtn: shadow.getElementById("send-btn"),
      confirmOverlay: shadow.getElementById("confirm-overlay"),
      confirmCancelBtn: shadow.getElementById("confirm-cancel-btn"),
      confirmDeleteBtn: shadow.getElementById("confirm-delete-btn"),
    };

    const state = {
      isOpen: false,
      statusKind: "connecting",
      sessionToken: null,
      guestId: null,
      messages: [],
      isSending: false,
      isDeleting: false,
    };

    function scrollToBottom() {
      requestAnimationFrame(() => {
        els.messagesArea.scrollTop = els.messagesArea.scrollHeight;
      });
    }

    function setWidgetOpen(open) {
      state.isOpen = Boolean(open);
      els.chatPanel.hidden = !state.isOpen;
      els.chatPanel.setAttribute("aria-hidden", String(!state.isOpen));
      els.fabWrap.classList.toggle("is-open", state.isOpen);
      els.chatLauncher.classList.toggle("is-open", state.isOpen);
      els.chatLauncher.setAttribute("aria-expanded", String(state.isOpen));
      els.chatLauncher.setAttribute(
        "aria-label",
        state.isOpen ? `Close ${BOT_TITLE}` : `Open ${BOT_TITLE}`
      );

      try {
        sessionStorage.setItem(WIDGET_OPEN_KEY, state.isOpen ? "1" : "0");
      } catch {
        // Ignore storage errors
      }

      if (state.isOpen) {
        updateComposerState();
        if (state.statusKind !== "online") {
          checkHealth();
        }
        scrollToBottom();
        if (window.matchMedia("(hover: hover) and (pointer: fine) and (min-width: 521px)").matches) {
          els.promptInput.focus();
        }
      }
    }

    function setStatus(kind, label) {
      state.statusKind = kind;
      els.statusDot.className = `status-dot ${kind}`.trim();
      els.fabStatusDot.className = `fab-status ${kind}`.trim();
      els.statusText.textContent = label;
    }

    function showError(msg) {
      els.errorMessage.textContent = msg;
      els.errorBanner.hidden = false;
    }

    function clearError() {
      els.errorBanner.hidden = true;
      els.errorMessage.textContent = "";
    }

    function saveSession(token, guestId) {
      state.sessionToken = token;
      state.guestId = guestId;
      try {
        sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token, guestId }));
      } catch {
        // Ignore storage failures
      }
    }

    function loadSavedSession() {
      try {
        const raw = sessionStorage.getItem(SESSION_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.token === "string" && parsed.token) {
          return parsed;
        }
      } catch {
        // Ignore corrupt storage
      }
      return null;
    }

    function clearSavedSession() {
      state.sessionToken = null;
      state.guestId = null;
      try {
        sessionStorage.removeItem(SESSION_KEY);
      } catch {
        // Ignore storage failures
      }
    }

    async function parseErrorDetail(res) {
      if (res.status === 429) {
        return "Too many messages right now. Please wait a moment and try again.";
      }
      try {
        const data = await res.json();
        if (typeof data.detail === "string" && data.detail) return data.detail;
        if (typeof data.error === "string" && data.error) return data.error;
      } catch {
        // Non-JSON response
      }
      return `Request failed (${res.status})`;
    }

    function buildMessageRow(msg, animate) {
      const row = document.createElement("div");
      row.className = `msg-row ${msg.role}${animate ? " is-new" : ""}`;

      const bubble = document.createElement("div");
      bubble.className = "bubble";
      if (msg.role === "user") {
        bubble.textContent = msg.text;
      } else {
        bubble.innerHTML = renderSafeMarkdown(msg.text);
      }
      row.appendChild(bubble);

      if (msg.role === "model") {
        const meta = document.createElement("div");
        meta.className = "msg-meta";

        const copyBtn = document.createElement("button");
        copyBtn.className = "copy-btn";
        copyBtn.type = "button";
        copyBtn.textContent = "Copy";
        copyBtn.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(msg.text);
            copyBtn.textContent = "Copied";
            setTimeout(() => {
              copyBtn.textContent = "Copy";
            }, 1400);
          } catch {
            copyBtn.textContent = "Copy";
          }
        });
        meta.appendChild(copyBtn);
        row.appendChild(meta);
      }

      return row;
    }

    function syncVisibility() {
      const hasMessages = state.messages.length > 0 || state.isSending;
      els.emptyState.hidden = hasMessages;
      els.messageList.hidden = !hasMessages;
      els.deleteChatBtn.hidden = state.messages.length === 0;
      els.deleteChatBtn.disabled = state.isSending || state.isDeleting || state.messages.length === 0;
    }

    function renderAllMessages() {
      syncVisibility();
      els.messageList.innerHTML = "";
      for (const msg of state.messages) {
        els.messageList.appendChild(buildMessageRow(msg, false));
      }
      if (state.isSending) {
        appendTypingRow();
      }
      scrollToBottom();
    }

    function appendMessageRow(msg) {
      syncVisibility();
      els.messageList.appendChild(buildMessageRow(msg, true));
      scrollToBottom();
    }

    function appendTypingRow() {
      removeTypingRow();
      syncVisibility();
      const row = document.createElement("div");
      row.className = "msg-row model is-new";
      row.setAttribute("data-typing", "true");
      const bubble = document.createElement("div");
      bubble.className = "bubble";
      bubble.innerHTML = `<div class="typing-dots" aria-label="Assistant is typing"><span></span><span></span><span></span></div>`;
      row.appendChild(bubble);
      els.messageList.appendChild(row);
      scrollToBottom();
    }

    function removeTypingRow() {
      const typing = els.messageList.querySelector('[data-typing="true"]');
      if (typing) typing.remove();
    }

    function updateComposerState() {
      const value = els.promptInput.value;
      const len = value.length;
      if (len >= COUNTER_SHOW_THRESHOLD) {
        els.charCount.hidden = false;
        els.charCount.textContent = `${len}/${MAX_PROMPT_LENGTH}`;
        els.charCount.classList.toggle("warn", len >= 1850);
      } else {
        els.charCount.hidden = true;
      }

      els.sendBtn.disabled = state.isSending || state.isDeleting || !value.trim();

      if (!value) {
        els.promptInput.style.height = "32px";
        els.promptInput.style.overflowY = "hidden";
      } else if (!els.chatPanel.hidden) {
        els.promptInput.style.height = "32px";
        const scrollH = els.promptInput.scrollHeight;
        const nextH = Math.max(32, Math.min(scrollH || 32, 112));
        els.promptInput.style.height = `${nextH}px`;
        els.promptInput.style.overflowY = scrollH > 112 ? "auto" : "hidden";
      }
    }

    async function checkHealth() {
      const probe = async (path) => {
        const res = await fetch(`${API_BASE}${path}`);
        if (!res.ok) return { status: res.status, online: false };
        const ctype = (res.headers.get("content-type") || "").toLowerCase();
        if (!ctype.includes("application/json")) return { status: res.status, online: false };
        const data = await res.json();
        return { status: res.status, online: data?.status === "online" };
      };

      try {
        let result = await probe("/health");
        if (result.status === 404) {
          result = await probe("/");
        }
        if (result.online) {
          setStatus("online", "Online");
          return true;
        }
      } catch {
        // Server unreachable
      }
      setStatus("offline", "Offline");
      return false;
    }

    let turnstileApiPromise = null;

    function loadTurnstileApi() {
      if (window.turnstile) return Promise.resolve(window.turnstile);
      if (turnstileApiPromise) return turnstileApiPromise;

      turnstileApiPromise = new Promise((resolve, reject) => {
        const existing = document.querySelector('script[src*="challenges.cloudflare.com/turnstile"]');
        if (existing && window.turnstile) {
          resolve(window.turnstile);
          return;
        }
        const script = document.createElement("script");
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        script.onload = () => {
          if (window.turnstile) resolve(window.turnstile);
          else reject(new Error("Turnstile script loaded without API."));
        };
        script.onerror = () => {
          turnstileApiPromise = null;
          reject(new Error("Failed to load bot verification challenge."));
        };
        document.head.appendChild(script);
      });

      return turnstileApiPromise;
    }

    async function executeTurnstileChallenge() {
      const turnstile = await loadTurnstileApi();
      const container = document.createElement("div");
      container.style.cssText =
        "position:fixed;width:0;height:0;overflow:hidden;opacity:0;pointer-events:none;";
      document.body.appendChild(container);

      let widgetId = null;
      try {
        return await new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            reject(new Error("Bot verification timed out. Please try again."));
          }, 12000);

          widgetId = turnstile.render(container, {
            sitekey: TURNSTILE_SITE_KEY,
            execution: "execute",
            appearance: "interaction-only",
            callback: (token) => {
              clearTimeout(timer);
              resolve(token);
            },
            "error-callback": () => {
              clearTimeout(timer);
              reject(new Error("Bot verification failed. Please retry."));
            },
            "expired-callback": () => {
              clearTimeout(timer);
              reject(new Error("Bot verification expired. Please retry."));
            },
          });
          turnstile.execute(container, widgetId);
        });
      } finally {
        if (widgetId !== null && typeof turnstile.remove === "function") {
          try {
            turnstile.remove(widgetId);
          } catch {
            // Ignore cleanup failure
          }
        }
        container.remove();
      }
    }

    async function mintGuestSession() {
      const payload = TURNSTILE_SITE_KEY
        ? { turnstile_token: await executeTurnstileChallenge() }
        : {};

      const res = await fetch(`${API_BASE}/public/session`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        throw new Error(await parseErrorDetail(res));
      }

      const data = await res.json();
      saveSession(data.session_token, data.guest_id);
      setStatus("online", "Online");
      return data.session_token;
    }

    async function ensureSession() {
      if (state.sessionToken) return state.sessionToken;
      return mintGuestSession();
    }

    async function loadHistory() {
      const saved = loadSavedSession();
      if (!saved) return;

      saveSession(saved.token, saved.guestId);
      try {
        const res = await fetch(`${API_BASE}/public/chat/history`, {
          headers: { Authorization: `Bearer ${saved.token}` },
        });

        if (res.status === 401 || res.status === 403) {
          clearSavedSession();
          return;
        }

        if (res.ok) {
          const data = await res.json();
          state.messages = (data.messages || []).map((m) => ({
            role: m.role,
            text: m.text,
          }));
          renderAllMessages();
        }
      } catch {
        // Keep widget functional if initial history fails
      }
    }

    async function postWithGuestAuth(path, cleanedPrompt, extraHeaders = {}) {
      let token = await ensureSession();
      const sendOnce = (authToken) =>
        fetch(`${API_BASE}${path}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${authToken}`,
            ...extraHeaders,
          },
          body: JSON.stringify({ prompt: cleanedPrompt }),
        });

      let res = await sendOnce(token);
      if (res.status === 401 || res.status === 403) {
        clearSavedSession();
        token = await mintGuestSession();
        res = await sendOnce(token);
      }
      return res;
    }

    async function consumeSseResponse(res, callbacks) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      const processBlock = (block) => {
        const lines = block.split(/\r?\n/);
        let eventName = "message";
        const dataLines = [];

        for (const line of lines) {
          if (line.startsWith("event:")) {
            eventName = line.slice(6).trim();
          } else if (line.startsWith("data:")) {
            dataLines.push(line.slice(5).trimStart());
          }
        }

        if (dataLines.length === 0) return;
        let payload;
        try {
          payload = JSON.parse(dataLines.join("\n"));
        } catch {
          return;
        }

        if (eventName === "delta" && typeof payload.text === "string") {
          callbacks.onDelta(payload.text);
        } else if (eventName === "replace" && typeof payload.reply === "string") {
          callbacks.onReplace(payload.reply);
        } else if (eventName === "done") {
          callbacks.onDone(payload);
        } else if (eventName === "error") {
          const streamErr = new Error(payload.detail || "Unable to complete response.");
          streamErr.isApiStreamError = true;
          throw streamErr;
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (value) {
          buffer += decoder.decode(value, { stream: !done });
          const blocks = buffer.split(/\r?\n\r?\n/);
          buffer = blocks.pop() ?? "";
          for (const block of blocks) {
            if (block.trim()) processBlock(block);
          }
        }
        if (done) {
          buffer += decoder.decode();
          if (buffer.trim()) processBlock(buffer);
          break;
        }
      }
    }

    async function sendMessage(promptText) {
      const cleaned = promptText.trim();
      if (!cleaned || state.isSending || state.isDeleting) return;

      if (!state.isOpen) setWidgetOpen(true);

      clearError();
      const baseLength = state.messages.length;
      const userMsg = { role: "user", text: cleaned };
      state.messages.push(userMsg);
      els.promptInput.value = "";
      state.isSending = true;
      updateComposerState();
      appendMessageRow(userMsg);
      appendTypingRow();

      let delivered = false;
      let botMsg = null;
      let streamBubble = null;
      let renderRaf = null;

      const ensureStreamRow = () => {
        if (botMsg) return;
        removeTypingRow();
        botMsg = { role: "model", text: "" };
        state.messages.push(botMsg);
        syncVisibility();
        const row = buildMessageRow(botMsg, true);
        streamBubble = row.querySelector(".bubble");
        els.messageList.appendChild(row);
        scrollToBottom();
      };

      const flushMarkdown = () => {
        renderRaf = null;
        if (botMsg && streamBubble) {
          streamBubble.innerHTML = renderSafeMarkdown(botMsg.text);
          scrollToBottom();
        }
      };

      const scheduleFlush = () => {
        if (renderRaf !== null) return;
        renderRaf = requestAnimationFrame(flushMarkdown);
      };

      try {
        let res = await postWithGuestAuth("/public/chat/stream", cleaned, {
          Accept: "text/event-stream",
        });

        if (res.status === 404 || res.status === 405) {
          res = await postWithGuestAuth("/public/chat", cleaned);
        }

        if (!res.ok) {
          const detail = await parseErrorDetail(res);
          if (res.status >= 500) setStatus("offline", "Service unavailable");
          showError(detail);
          return;
        }

        const contentType = (res.headers.get("content-type") || "").toLowerCase();
        if (contentType.includes("text/event-stream") && res.body) {
          setStatus("online", "Online");
          await consumeSseResponse(res, {
            onDelta: (piece) => {
              ensureStreamRow();
              botMsg.text += piece;
              scheduleFlush();
            },
            onReplace: (replacement) => {
              ensureStreamRow();
              botMsg.text = replacement;
              if (renderRaf !== null) {
                cancelAnimationFrame(renderRaf);
                renderRaf = null;
              }
              flushMarkdown();
            },
            onDone: (payload) => {
              ensureStreamRow();
              if (typeof payload.reply === "string" && payload.reply) {
                botMsg.text = payload.reply;
              }
              if (renderRaf !== null) {
                cancelAnimationFrame(renderRaf);
                renderRaf = null;
              }
              flushMarkdown();
              delivered = true;
            },
          });

          if (!delivered && botMsg && botMsg.text) {
            delivered = true;
          }
          if (!delivered) {
            throw new Error("Empty response from chatbot server.");
          }
        } else {
          const data = await res.json();
          delivered = true;
          setStatus("online", "Online");
          removeTypingRow();
          const finalMsg = { role: "model", text: data.reply };
          state.messages.push(finalMsg);
          appendMessageRow(finalMsg);
        }
      } catch (err) {
        if (renderRaf !== null) {
          cancelAnimationFrame(renderRaf);
          renderRaf = null;
        }
        if (err && err.isApiStreamError) {
          setStatus("online", "Online");
        } else {
          setStatus("offline", "Connection error");
        }
        showError(err instanceof Error ? err.message : "Could not reach chatbot server.");
      } finally {
        if (renderRaf !== null) cancelAnimationFrame(renderRaf);
        removeTypingRow();
        if (!delivered) {
          while (state.messages.length > baseLength) {
            state.messages.pop();
          }
          if (!els.promptInput.value) {
            els.promptInput.value = cleaned;
          }
          renderAllMessages();
        }
        state.isSending = false;
        updateComposerState();
        syncVisibility();
        if (state.isOpen) els.promptInput.focus();
      }
    }

    function openDeleteConfirm() {
      if (state.isSending || state.isDeleting || state.messages.length === 0) return;
      els.confirmOverlay.hidden = false;
      els.confirmCancelBtn.focus();
    }

    function closeDeleteConfirm() {
      if (state.isDeleting) return;
      els.confirmOverlay.hidden = true;
      if (state.isOpen) els.promptInput.focus();
    }

    async function performDeleteChat() {
      if (state.isSending || state.isDeleting) return;

      state.isDeleting = true;
      els.confirmCancelBtn.disabled = true;
      els.confirmDeleteBtn.disabled = true;
      els.confirmDeleteBtn.textContent = "Deleting...";
      updateComposerState();
      syncVisibility();
      clearError();

      try {
        if (state.sessionToken) {
          const res = await fetch(`${API_BASE}/public/chat/history`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${state.sessionToken}` },
          });
          if (res.status === 401 || res.status === 403) {
            clearSavedSession();
          } else if (!res.ok) {
            showError(await parseErrorDetail(res));
            return;
          }
        }

        state.messages = [];
        renderAllMessages();
      } catch (err) {
        showError(err instanceof Error ? err.message : "Could not delete chat history.");
      } finally {
        state.isDeleting = false;
        els.confirmCancelBtn.disabled = false;
        els.confirmDeleteBtn.disabled = false;
        els.confirmDeleteBtn.textContent = "Delete";
        els.confirmOverlay.hidden = true;
        updateComposerState();
        syncVisibility();
        if (state.isOpen) els.promptInput.focus();
      }
    }

    els.chatLauncher.addEventListener("click", () => setWidgetOpen(!state.isOpen));
    els.closePanelBtn.addEventListener("click", () => setWidgetOpen(false));
    els.deleteChatBtn.addEventListener("click", openDeleteConfirm);
    els.confirmCancelBtn.addEventListener("click", closeDeleteConfirm);
    els.confirmDeleteBtn.addEventListener("click", performDeleteChat);
    els.confirmOverlay.addEventListener("click", (e) => {
      if (e.target === els.confirmOverlay) closeDeleteConfirm();
    });

    const onDocumentKeyDown = (e) => {
      if (e.key === "Escape" && state.isOpen) {
        if (!els.confirmOverlay.hidden) {
          closeDeleteConfirm();
          return;
        }
        setWidgetOpen(false);
      }
    };
    document.addEventListener("keydown", onDocumentKeyDown);

    function destroyWidget() {
      document.removeEventListener("keydown", onDocumentKeyDown);
      if (host.parentNode) host.remove();
      delete window.__TECH101_WIDGET_LOADED__;
      delete window.Tech101Chat;
    }

    host.__tech101Cleanup = destroyWidget;

    els.promptInput.addEventListener("input", () => {
      if (!els.errorBanner.hidden) clearError();
      updateComposerState();
    });

    els.promptInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        if (!els.sendBtn.disabled) {
          sendMessage(els.promptInput.value);
        }
      }
    });

    els.chatForm.addEventListener("submit", (e) => {
      e.preventDefault();
      sendMessage(els.promptInput.value);
    });

    els.errorDismiss.addEventListener("click", clearError);

    shadow.querySelectorAll(".starter-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        const prompt = btn.getAttribute("data-prompt");
        if (prompt) sendMessage(prompt);
      });
    });

    window.Tech101Chat = {
      open: () => setWidgetOpen(true),
      close: () => setWidgetOpen(false),
      toggle: () => setWidgetOpen(!state.isOpen),
      destroy: destroyWidget,
    };

    let startOpen = currentScript?.dataset?.open === "true";
    try {
      const savedOpen = sessionStorage.getItem(WIDGET_OPEN_KEY);
      if (savedOpen !== null) startOpen = savedOpen === "1";
    } catch {
      // Ignore storage errors
    }

    updateComposerState();
    renderAllMessages();
    setWidgetOpen(startOpen);
    checkHealth();
    loadHistory();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountWidget, { once: true });
  } else {
    mountWidget();
  }
})();
