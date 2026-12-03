(() => {
  const API_BASE = (() => {
    const fromQuery = new URLSearchParams(window.location.search).get("api");
    if (fromQuery) return fromQuery.replace(/\/+$/, "");
    if (window.location.protocol === "file:") return "http://127.0.0.1:8000";
    return window.location.origin.replace(/\/+$/, "");
  })();

  const ADMIN_CREDENTIALS = window.location.origin === API_BASE ? "same-origin" : "include";
  const MAX_MD_CHARS = 300000;

  const els = {
    authLoadingView: document.getElementById("auth-loading-view"),
    loginView: document.getElementById("login-view"),
    workspaceView: document.getElementById("workspace-view"),
    loginStatusDot: document.getElementById("login-status-dot"),
    loginStatusText: document.getElementById("login-status-text"),
    loginForm: document.getElementById("login-form"),
    loginUsername: document.getElementById("login-username"),
    loginPassword: document.getElementById("login-password"),
    togglePasswordBtn: document.getElementById("toggle-password-btn"),
    loginSubmitBtn: document.getElementById("login-submit-btn"),
    loginError: document.getElementById("login-error"),
    loginErrorText: document.getElementById("login-error-text"),
    changePasswordBtn: document.getElementById("change-password-btn"),
    logoutBtn: document.getElementById("logout-btn"),
    workspaceBanner: document.getElementById("workspace-banner"),
    workspaceBannerText: document.getElementById("workspace-banner-text"),
    workspaceBannerDismiss: document.getElementById("workspace-banner-dismiss"),
    modePreviewBtn: document.getElementById("mode-preview-btn"),
    modeEditBtn: document.getElementById("mode-edit-btn"),
    dirtyIndicator: document.getElementById("dirty-indicator"),
    mdFileInput: document.getElementById("md-file-input"),
    uploadMdBtn: document.getElementById("upload-md-btn"),
    deleteKbBtn: document.getElementById("delete-kb-btn"),
    saveKbBtn: document.getElementById("save-kb-btn"),
    editorDropzone: document.getElementById("editor-dropzone"),
    mdEditor: document.getElementById("md-editor"),
    mdPreview: document.getElementById("md-preview"),
    confirmModal: document.getElementById("confirm-modal"),
    confirmTitle: document.getElementById("confirm-title"),
    confirmBody: document.getElementById("confirm-body"),
    confirmCancelBtn: document.getElementById("confirm-cancel-btn"),
    confirmAcceptBtn: document.getElementById("confirm-accept-btn"),
    passwordModal: document.getElementById("password-modal"),
    passwordError: document.getElementById("password-error"),
    passwordErrorText: document.getElementById("password-error-text"),
    passwordForm: document.getElementById("password-form"),
    currentPasswordInput: document.getElementById("current-password-input"),
    newPasswordInput: document.getElementById("new-password-input"),
    confirmPasswordInput: document.getElementById("confirm-password-input"),
    passwordCancelBtn: document.getElementById("password-cancel-btn"),
    passwordSubmitBtn: document.getElementById("password-submit-btn"),
  };

  const state = {
    accessToken: null,
    username: null,
    role: null,
    savedDoc: null,
    mode: "edit", // "edit" | "preview"
    isBusy: false,
    refreshPromise: null,
    widgetMounted: false,
  };

  function setLoginStatus(kind, label) {
    els.loginStatusDot.className = `status-dot ${kind}`.trim();
    els.loginStatusText.textContent = label;
  }

  async function checkApiHealth() {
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
        setLoginStatus("online", "API Online");
        return true;
      }
    } catch {
      // Unreachable
    }
    setLoginStatus("offline", "API Offline");
    return false;
  }

  function showView(viewName) {
    els.authLoadingView.hidden = viewName !== "loading";
    els.loginView.hidden = viewName !== "login";
    els.workspaceView.hidden = viewName !== "workspace";
  }

  function saveAdminSession(data) {
    state.accessToken = data.access_token;
    state.username = data.username || state.username;
    state.role = data.role || state.role || "admin";
  }

  function clearAdminSession() {
    state.accessToken = null;
    state.username = null;
    state.role = null;
    state.savedDoc = null;
  }

  async function extractErrorMessage(res) {
    if (res.status === 429) {
      return "Too many attempts right now. Please wait a minute and try again.";
    }
    try {
      const data = await res.json();
      if (typeof data.detail === "string" && data.detail) return data.detail;
      if (Array.isArray(data.detail) && data.detail[0]?.msg) return data.detail[0].msg;
      if (typeof data.error === "string" && data.error) return data.error;
    } catch {
      // Non-JSON error
    }
    return `Request failed (${res.status})`;
  }

  function showLoginError(msg) {
    els.loginErrorText.textContent = msg;
    els.loginError.hidden = false;
  }

  function clearLoginError() {
    els.loginError.hidden = true;
    els.loginErrorText.textContent = "";
  }

  function showBanner(kind, msg) {
    els.workspaceBanner.className = `alert ${kind}`.trim();
    els.workspaceBannerText.textContent = msg;
    els.workspaceBanner.hidden = false;
  }

  function clearBanner() {
    els.workspaceBanner.hidden = true;
    els.workspaceBannerText.textContent = "";
  }

  // Single-flight refresh mutex prevents double-spending a one-time HttpOnly JTI refresh cookie
  async function refreshAdminTokens() {
    if (state.refreshPromise) return state.refreshPromise;

    state.refreshPromise = (async () => {
      try {
        const res = await fetch(`${API_BASE}/admin/refresh`, {
          method: "POST",
          credentials: ADMIN_CREDENTIALS,
        });
        if (!res.ok) return false;
        const data = await res.json();
        saveAdminSession(data);
        return true;
      } catch {
        return false;
      } finally {
        state.refreshPromise = null;
      }
    })();

    return state.refreshPromise;
  }

  async function adminFetch(path, options = {}) {
    const { getBody, ...baseOptions } = options;
    const isAdminRoute = path.startsWith("/admin");
    const resolveOpts = () => {
      const headers = new Headers(baseOptions.headers || {});
      if (state.accessToken) {
        headers.set("Authorization", `Bearer ${state.accessToken}`);
      }
      const body = typeof getBody === "function" ? getBody() : baseOptions.body;
      return {
        ...baseOptions,
        headers,
        body,
        ...(isAdminRoute ? { credentials: ADMIN_CREDENTIALS } : {}),
      };
    };

    let res = await fetch(`${API_BASE}${path}`, resolveOpts());
    if (res.status === 401) {
      const refreshed = await refreshAdminTokens();
      if (refreshed && state.accessToken) {
        res = await fetch(`${API_BASE}${path}`, resolveOpts());
      }
    }
    return res;
  }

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
    if (!rawText.trim()) {
      return '<p class="preview-empty">No knowledge base uploaded yet. Click Upload .md or switch to Edit.</p>';
    }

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

      if (/^[-*_]{3,}$/.test(trimmed)) {
        closeList();
        parts.push("<hr />");
        continue;
      }

      const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
      const quoteMatch = /^>\s?(.*)$/.exec(trimmed);
      const bulletMatch = /^[-*]\s+(.+)$/.exec(trimmed);
      const orderedMatch = /^\d+\.\s+(.+)$/.exec(trimmed);

      if (headingMatch) {
        closeList();
        const lvl = headingMatch[1].length;
        parts.push(`<h${lvl}>${formatInlineMarkdown(headingMatch[2])}</h${lvl}>`);
      } else if (quoteMatch) {
        closeList();
        parts.push(`<blockquote>${formatInlineMarkdown(quoteMatch[1])}</blockquote>`);
      } else if (bulletMatch) {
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
      } else if (!trimmed) {
        closeList();
      } else {
        closeList();
        parts.push(`<p>${formatInlineMarkdown(trimmed)}</p>`);
      }
    }

    closeList();
    return parts.join("");
  }

  function isEditorDirty() {
    const savedText = state.savedDoc ? state.savedDoc.knowledge_md_text : "";
    return els.mdEditor.value !== savedText;
  }

  function setMode(mode) {
    state.mode = mode === "preview" ? "preview" : "edit";
    const isPreview = state.mode === "preview";

    els.modePreviewBtn.classList.toggle("active", isPreview);
    els.modeEditBtn.classList.toggle("active", !isPreview);
    els.modePreviewBtn.setAttribute("aria-selected", String(isPreview));
    els.modeEditBtn.setAttribute("aria-selected", String(!isPreview));

    els.mdEditor.hidden = isPreview;
    els.mdPreview.hidden = !isPreview;

    if (isPreview) {
      els.mdPreview.innerHTML = renderSafeMarkdown(els.mdEditor.value);
    } else {
      els.mdEditor.focus();
    }
  }

  function syncUI() {
    const text = els.mdEditor.value;
    const trimmed = text.trim();
    const dirty = isEditorDirty();
    const overLimit = text.length > MAX_MD_CHARS;

    els.dirtyIndicator.hidden = !dirty;
    if (overLimit) {
      els.dirtyIndicator.textContent = `Too large (${text.length.toLocaleString()}/${MAX_MD_CHARS.toLocaleString()} chars)`;
      els.dirtyIndicator.hidden = false;
    } else {
      els.dirtyIndicator.textContent = "Unsaved";
    }
    els.deleteKbBtn.hidden = !state.savedDoc;
    els.deleteKbBtn.disabled = state.isBusy || !state.savedDoc;
    els.saveKbBtn.disabled = state.isBusy || !trimmed || !dirty || overLimit;
    els.uploadMdBtn.disabled = state.isBusy;

    if (state.mode === "preview") {
      els.mdPreview.innerHTML = renderSafeMarkdown(text);
    }
  }

  function setBusy(busy) {
    state.isBusy = busy;
    syncUI();
  }

  async function fetchKnowledgeFromDb() {
    clearBanner();
    setBusy(true);
    try {
      const res = await adminFetch("/knowledge/", { method: "GET" });
      if (res.status === 401 || res.status === 403) {
        handleSessionExpired("Your admin session expired. Please sign in again.");
        return;
      }
      if (res.status === 404) {
        state.savedDoc = null;
        els.mdEditor.value = "";
        setMode("edit");
        return;
      }
      if (!res.ok) {
        showBanner("error", await extractErrorMessage(res));
        return;
      }

      const doc = await res.json();
      state.savedDoc = doc;
      els.mdEditor.value = doc.knowledge_md_text || "";
      setMode("preview");
    } catch {
      showBanner("error", "Could not reach backend API.");
    } finally {
      setBusy(false);
    }
  }

  async function saveKnowledgeToDb() {
    const content = els.mdEditor.value;
    if (!content.trim() || state.isBusy || !isEditorDirty()) return;
    if (content.length > MAX_MD_CHARS) {
      showBanner("error", `Knowledge base cannot exceed ${MAX_MD_CHARS.toLocaleString()} characters.`);
      return;
    }

    clearBanner();
    els.saveKbBtn.textContent = "Saving...";
    setBusy(true);
    try {
      const res = await adminFetch("/knowledge/", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ knowledge_md_text: content }),
      });

      if (res.status === 401 || res.status === 403) {
        handleSessionExpired("Your admin session expired. Please sign in again.");
        return;
      }
      if (!res.ok) {
        showBanner("error", await extractErrorMessage(res));
        return;
      }

      const saved = await res.json();
      state.savedDoc = saved;
      els.mdEditor.value = saved.knowledge_md_text;
      showBanner("success", "Knowledge base updated.");
    } catch {
      showBanner("error", "Failed to save knowledge document.");
    } finally {
      els.saveKbBtn.textContent = "Save";
      setBusy(false);
    }
  }

  async function deleteKnowledgeFromDb() {
    if (!state.savedDoc || state.isBusy) return;

    clearBanner();
    setBusy(true);
    try {
      const res = await adminFetch("/knowledge/", { method: "DELETE" });
      if (res.status === 401 || res.status === 403) {
        handleSessionExpired("Your admin session expired. Please sign in again.");
        return;
      }
      if (!res.ok && res.status !== 404) {
        showBanner("error", await extractErrorMessage(res));
        return;
      }

      state.savedDoc = null;
      els.mdEditor.value = "";
      setMode("edit");
      showBanner("success", "Knowledge base deleted.");
    } catch {
      showBanner("error", "Failed to delete knowledge document.");
    } finally {
      setBusy(false);
    }
  }

  function handleSessionExpired(message) {
    clearAdminSession();
    unmountTestWidget();
    showView("login");
    showLoginError(message);
  }

  function openDeleteConfirmModal() {
    return new Promise((resolve) => {
      els.confirmModal.hidden = false;

      const cleanup = (result) => {
        els.confirmModal.hidden = true;
        els.confirmCancelBtn.removeEventListener("click", onCancel);
        els.confirmAcceptBtn.removeEventListener("click", onAccept);
        els.confirmModal.removeEventListener("click", onBackdrop);
        document.removeEventListener("keydown", onEsc);
        resolve(result);
      };

      const onCancel = () => cleanup(false);
      const onAccept = () => cleanup(true);
      const onBackdrop = (e) => {
        if (e.target === els.confirmModal) cleanup(false);
      };
      const onEsc = (e) => {
        if (e.key === "Escape") cleanup(false);
      };

      els.confirmCancelBtn.addEventListener("click", onCancel);
      els.confirmAcceptBtn.addEventListener("click", onAccept);
      els.confirmModal.addEventListener("click", onBackdrop);
      document.addEventListener("keydown", onEsc);
      els.confirmCancelBtn.focus();
    });
  }

  function mountTestWidget() {
    if (state.widgetMounted || document.querySelector("tech101-chat-widget")) return;
    state.widgetMounted = true;
    const script = document.createElement("script");
    script.src = "./widget.js";
    script.setAttribute("data-api-base", API_BASE);
    script.defer = true;
    document.body.appendChild(script);
  }

  function unmountTestWidget() {
    if (typeof window.Tech101Chat?.destroy === "function") {
      window.Tech101Chat.destroy();
    } else {
      const widget = document.querySelector("tech101-chat-widget");
      if (widget) {
        if (typeof widget.__tech101Cleanup === "function") widget.__tech101Cleanup();
        else widget.remove();
      }
      delete window.__TECH101_WIDGET_LOADED__;
      delete window.Tech101Chat;
    }
    const widgetScript = Array.from(document.scripts).find((s) =>
      (s.src || "").includes("widget.js")
    );
    if (widgetScript) widgetScript.remove();
    state.widgetMounted = false;
  }

  async function enterWorkspace() {
    showView("workspace");
    mountTestWidget();
    await fetchKnowledgeFromDb();
  }

  async function verifyExistingSession() {
    try {
      const refreshed = await refreshAdminTokens();
      if (!refreshed || !state.accessToken) {
        clearAdminSession();
        showView("login");
        return;
      }
      await enterWorkspace();
    } catch {
      clearAdminSession();
      showView("login");
    }
  }

  async function performLogout() {
    try {
      await adminFetch("/admin/logout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
    } catch {
      // Clear local session regardless of network error
    } finally {
      clearAdminSession();
      unmountTestWidget();
      els.mdEditor.value = "";
      clearBanner();
      showView("login");
      els.loginPassword.value = "";
    }
  }

  async function loadUploadedFile(file) {
    if (!file) return;
    if (!/\.(md|markdown|txt)$/i.test(file.name) && !file.type.startsWith("text/")) {
      showBanner("error", "Please select a .md, .markdown, or text file.");
      return;
    }
    const text = await file.text();
    if (!text.trim()) {
      showBanner("error", `'${file.name}' is empty.`);
      return;
    }
    if (text.length > MAX_MD_CHARS) {
      showBanner(
        "error",
        `'${file.name}' is ${text.length.toLocaleString()} characters (max ${MAX_MD_CHARS.toLocaleString()}).`
      );
      return;
    }
    els.mdEditor.value = text;
    syncUI();
    showBanner("neutral", `Loaded '${file.name}'. Click Save to update the knowledge base.`);
  }

  function showPasswordError(msg) {
    els.passwordErrorText.textContent = msg;
    els.passwordError.hidden = false;
  }

  function clearPasswordError() {
    els.passwordError.hidden = true;
    els.passwordErrorText.textContent = "";
  }

  function openPasswordModal() {
    clearPasswordError();
    els.passwordForm.reset();
    els.passwordModal.hidden = false;
    els.currentPasswordInput.focus();
  }

  function closePasswordModal() {
    if (els.passwordSubmitBtn.disabled) return;
    els.passwordModal.hidden = true;
    els.passwordForm.reset();
    clearPasswordError();
  }

  // Events
  els.togglePasswordBtn.addEventListener("click", () => {
    const isPassword = els.loginPassword.type === "password";
    els.loginPassword.type = isPassword ? "text" : "password";
    els.togglePasswordBtn.textContent = isPassword ? "Hide" : "Show";
  });

  els.loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearLoginError();

    const username = els.loginUsername.value.trim();
    const password = els.loginPassword.value;

    if (username.length < 3) {
      showLoginError("Username must be at least 3 characters.");
      return;
    }
    if (password.length < 6) {
      showLoginError("Password must be at least 6 characters.");
      return;
    }

    els.loginSubmitBtn.disabled = true;
    els.loginSubmitBtn.textContent = "Signing in...";

    try {
      const res = await fetch(`${API_BASE}/admin/login`, {
        method: "POST",
        credentials: ADMIN_CREDENTIALS,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });

      if (!res.ok) {
        showLoginError(await extractErrorMessage(res));
        return;
      }

      const data = await res.json();
      setLoginStatus("online", "API Online");
      saveAdminSession(data);
      els.loginPassword.value = "";
      await enterWorkspace();
    } catch {
      setLoginStatus("offline", "API Offline");
      showLoginError("Could not reach backend server.");
    } finally {
      els.loginSubmitBtn.disabled = false;
      els.loginSubmitBtn.textContent = "Sign in";
    }
  });

  els.changePasswordBtn.addEventListener("click", openPasswordModal);
  els.passwordCancelBtn.addEventListener("click", closePasswordModal);
  els.passwordModal.addEventListener("click", (e) => {
    if (e.target === els.passwordModal) closePasswordModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !els.passwordModal.hidden) {
      closePasswordModal();
    }
  });

  els.passwordForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearPasswordError();

    const currentPassword = els.currentPasswordInput.value;
    const newPassword = els.newPasswordInput.value;
    const confirmPassword = els.confirmPasswordInput.value;

    if (!currentPassword) {
      showPasswordError("Enter your current password.");
      return;
    }
    if (newPassword.length < 12) {
      showPasswordError("New password must be at least 12 characters.");
      return;
    }
    if (new TextEncoder().encode(newPassword).length > 72) {
      showPasswordError("New password cannot exceed 72 UTF-8 bytes.");
      return;
    }
    if (newPassword !== confirmPassword) {
      showPasswordError("New password and confirmation do not match.");
      return;
    }
    if (currentPassword === newPassword) {
      showPasswordError("New password must be different from your current password.");
      return;
    }

    els.passwordSubmitBtn.disabled = true;
    els.passwordCancelBtn.disabled = true;
    els.passwordSubmitBtn.textContent = "Updating...";

    try {
      const res = await adminFetch("/admin/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
        }),
      });

      if (res.status === 401 || res.status === 403) {
        els.passwordSubmitBtn.disabled = false;
        els.passwordCancelBtn.disabled = false;
        closePasswordModal();
        handleSessionExpired("Your admin session expired. Please sign in again.");
        return;
      }
      if (!res.ok) {
        showPasswordError(await extractErrorMessage(res));
        return;
      }

      const data = await res.json();
      saveAdminSession(data);
      els.passwordSubmitBtn.disabled = false;
      els.passwordCancelBtn.disabled = false;
      closePasswordModal();
      showBanner("success", "Password updated. Other sessions have been signed out.");
    } catch {
      showPasswordError("Could not reach backend server.");
    } finally {
      els.passwordSubmitBtn.disabled = false;
      els.passwordCancelBtn.disabled = false;
      els.passwordSubmitBtn.textContent = "Update password";
    }
  });

  els.logoutBtn.addEventListener("click", performLogout);
  els.workspaceBannerDismiss.addEventListener("click", clearBanner);

  els.modePreviewBtn.addEventListener("click", () => setMode("preview"));
  els.modeEditBtn.addEventListener("click", () => setMode("edit"));

  els.mdEditor.addEventListener("input", syncUI);
  els.mdEditor.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      saveKnowledgeToDb();
    }
  });

  els.uploadMdBtn.addEventListener("click", () => {
    els.mdFileInput.value = "";
    els.mdFileInput.click();
  });

  els.mdFileInput.addEventListener("change", (e) => {
    loadUploadedFile(e.target.files?.[0]);
  });

  els.editorDropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    els.editorDropzone.classList.add("drag-active");
  });

  els.editorDropzone.addEventListener("dragleave", () => {
    els.editorDropzone.classList.remove("drag-active");
  });

  els.editorDropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    els.editorDropzone.classList.remove("drag-active");
    loadUploadedFile(e.dataTransfer?.files?.[0]);
  });

  els.saveKbBtn.addEventListener("click", saveKnowledgeToDb);

  els.deleteKbBtn.addEventListener("click", async () => {
    const confirmed = await openDeleteConfirmModal();
    if (confirmed) await deleteKnowledgeFromDb();
  });

  window.addEventListener("beforeunload", (e) => {
    if (!els.workspaceView.hidden && isEditorDirty()) {
      e.preventDefault();
    }
  });

  // Init
  (async function init() {
    showView("loading");
    await checkApiHealth();
    await verifyExistingSession();
  })();
})();
