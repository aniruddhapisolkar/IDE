/* Lattice — zero-dependency vanilla JS frontend aligned with CONTRACT.md */
(function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // 1. Providers & State
  // ---------------------------------------------------------------------------
  // Any OpenAI-compatible endpoint works. Presets only fill in the base URL and
  // a suggested model; every field stays editable, so providers that are not
  // listed here are supported through "Custom / other".
  const PROVIDERS = [
    { id: 'openrouter', name: 'OpenRouter', base: 'https://openrouter.ai/api/v1', model: '', note: 'One key for most models. Create a key at openrouter.ai/keys' },
    { id: 'openai', name: 'OpenAI', base: 'https://api.openai.com/v1', model: '', note: 'Key from platform.openai.com/api-keys' },
    { id: 'anthropic', name: 'Anthropic (Claude)', base: 'https://api.anthropic.com/v1', model: '', note: 'Claude through the OpenAI-compatible endpoint. Key from console.anthropic.com' },
    { id: 'google', name: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', model: '', note: 'Key from aistudio.google.com/apikey' },
    { id: 'opencode', name: 'OpenCode (Console)', base: 'https://opencode.ai/inference/openai/v1', model: '', note: 'OpenCode Console gateway. Key from opencode.ai/console' },
    { id: 'groq', name: 'Groq', base: 'https://api.groq.com/openai/v1', model: '', note: 'Very fast inference. Key from console.groq.com/keys' },
    { id: 'mistral', name: 'Mistral', base: 'https://api.mistral.ai/v1', model: '', note: 'Key from console.mistral.ai' },
    { id: 'deepseek', name: 'DeepSeek', base: 'https://api.deepseek.com/v1', model: '', note: 'Key from platform.deepseek.com' },
    { id: 'xai', name: 'xAI (Grok)', base: 'https://api.x.ai/v1', model: '', note: 'Key from console.x.ai' },
    { id: 'together', name: 'Together AI', base: 'https://api.together.xyz/v1', model: '', note: 'Key from api.together.ai/settings/api-keys' },
    { id: 'fireworks', name: 'Fireworks', base: 'https://api.fireworks.ai/inference/v1', model: '', note: 'Key from fireworks.ai/account/api-keys' },
    { id: 'cerebras', name: 'Cerebras', base: 'https://api.cerebras.ai/v1', model: '', note: 'Key from cloud.cerebras.ai' },
    { id: 'perplexity', name: 'Perplexity', base: 'https://api.perplexity.ai', model: '', note: 'Key from perplexity.ai/settings/api' },
    { id: 'cohere', name: 'Cohere', base: 'https://api.cohere.ai/compatibility/v1', model: '', note: 'Key from dashboard.cohere.com/api-keys' },
    { id: 'custom', name: 'Custom / other (OpenAI-compatible)', base: '', model: '', note: 'Anything that speaks /chat/completions — enter its base URL and a model id.' },
    { id: '[redacted]', name: '[redacted] (local)', base: 'http://localhost:11434/v1', model: 'llama3.2', note: 'Local server, no key needed. Run: [redacted] serve' },
    { id: 'lmstudio', name: 'LM Studio (local)', base: 'http://localhost:1234/v1', model: '', note: 'Start the local server in LM Studio, then load models.' },
    { id: 'llamacpp', name: 'llama.cpp (local)', base: 'http://localhost:8080/v1', model: '', note: 'Start llama-server with --port 8080.' },
    { id: 'vllm', name: 'vLLM (local)', base: 'http://localhost:8000/v1', model: '', note: 'vLLM OpenAI-compatible server.' }
  ];

  const state = {
    settings: {
      aiEnabled: false,
      provider: '',
      apiBaseUrl: '',
      apiKey: '',
      model: '',
      theme: 'dark',
      fontSize: 13,
      lastFolder: '',
      recentFolders: [],
      runCommand: ''
    },
    folderPath: '',
    folderName: 'Lattice',
    recentFolders: [],

    sidebarOpen: true,
    sidebarTab: 'files',
    filterQuery: '',
    treeNodes: {},
    rootChildren: [],
    selectedPath: '',
    indexLoaded: false,
    indexFiles: [],
    search: { query: '', files: [], matches: [], truncated: false },

    openFile: null,
    editorVisible: false,

    ai: {
      open: false,
      chatId: null,
      title: '',
      messages: [],
      streaming: false,
      attach: false,
      lastPrompt: '',
      activeRequestId: null
    },
    chats: [],
    historyOpen: false,

    output: { open: false, running: false, runId: null, lines: [], exitCode: null, durationMs: null },

    paletteOpen: false,
    paletteIndex: 0,
    paletteItems: [],
    settingsOpen: false,
    foldersOpen: false,
    dialogOpen: false,
    dialogConfirmCb: null
  };

  let reqCounter = 0;
  const pendingRequests = new Map();
  let toastTimer = null;
  let filterTimer = null;
  let gutterTimer = null;
  let gutterLines = 0;
  let highlightTimer = null;
  let highlightedKey = '';
  let outputRaf = 0;
  let aiRaf = 0;

  // ---------------------------------------------------------------------------
  // 2. DOM Helpers
  // ---------------------------------------------------------------------------
  const $ = (id) => document.getElementById(id);

  const dom = {
    titlebar: $('titlebar'),
    btnFiles: $('btn-files'),
    btnPalette: $('btn-palette'),
    btnFolder: $('btn-folder'),
    folderName: $('folder-name'),
    btnAi: $('btn-ai'),
    btnOutput: $('btn-output'),
    btnSettings: $('btn-settings'),

    sidebar: $('sidebar'),
    sidebarResizer: $('sidebar-resizer'),
    tabFiles: $('tab-files'),
    tabSearch: $('tab-search'),
    btnNewFile: $('btn-new-file'),
    btnNewFolder: $('btn-new-folder'),
    filterInput: $('filter-input'),
    filterClear: $('filter-clear'),
    fileTree: $('file-tree'),

    editorPane: $('editor-pane'),
    editorDirty: $('editor-dirty'),
    editorPath: $('editor-path'),
    btnPreview: $('btn-preview'),
    btnAsk: $('btn-ask'),
    btnSave: $('btn-save'),
    btnCloseFile: $('btn-close-file'),
    editorBody: $('editor-body'),
    editorGutter: $('editor-gutter'),
    editorCode: $('editor-code'),
    editorHighlight: $('editor-highlight'),
    editorTextarea: $('editor-textarea'),
    editorPreview: $('editor-preview'),
    emptyState: $('empty-state'),
    emptyTitle: $('empty-title'),
    emptySub: $('empty-sub'),
    btnEmptyOpen: $('btn-empty-open'),

    aiPanel: $('ai-panel'),
    aiTitle: $('ai-title'),
    btnAiHistory: $('btn-ai-history'),
    btnAiNew: $('btn-ai-new'),
    btnAiClose: $('btn-ai-close'),
    aiScroll: $('ai-scroll'),
    aiEmpty: $('ai-empty'),
    aiEmptyHint: $('ai-empty-hint'),
    aiMessages: $('ai-messages'),
    aiComposer: $('ai-composer'),
    btnAttachFile: $('btn-attach-file'),
    attachLabel: $('attach-label'),
    aiInput: $('ai-input'),
    btnAiSend: $('btn-ai-send'),
    btnAiStop: $('btn-ai-stop'),
    aiHistory: $('ai-history'),
    btnAiHistoryClose: $('btn-ai-history-close'),
    aiHistoryList: $('ai-history-list'),

    outputDrawer: $('output-drawer'),
    outputResizer: $('output-resizer'),
    outputCmd: $('output-cmd'),
    outputStatus: $('output-status'),
    btnOutputRun: $('btn-output-run'),
    btnOutputStop: $('btn-output-stop'),
    btnOutputClear: $('btn-output-clear'),
    btnOutputClose: $('btn-output-close'),
    outputLog: $('output-log'),

    popoverFolders: $('popover-folders'),
    btnOpenFolder: $('btn-open-folder'),
    folderList: $('folder-list'),

    backdropPalette: $('backdrop-palette'),
    paletteInput: $('palette-input'),
    paletteResults: $('palette-results'),

    backdropSettings: $('backdrop-settings'),
    btnSettingsClose: $('btn-settings-close'),
    switchAi: $('switch-ai'),
    aiSettings: $('ai-settings'),
    settingProvider: $('setting-provider'),
    providerNote: $('provider-note'),
    settingBaseUrl: $('setting-base-url'),
    settingModel: $('setting-model'),
    modelList: $('model-list'),
    btnFetchModels: $('btn-fetch-models'),
    settingApiKey: $('setting-api-key'),
    btnKeyVis: $('btn-key-vis'),
    themeDark: $('theme-dark'),
    themeLight: $('theme-light'),
    settingFontSize: $('setting-font-size'),
    settingFontSizeVal: $('setting-font-size-val'),
    btnResetFont: $('btn-reset-font'),
    settingRunCmd: $('setting-run-cmd'),
    btnSettingsCancel: $('btn-settings-cancel'),
    btnSettingsSave: $('btn-settings-save'),

    backdropDialog: $('backdrop-dialog'),
    dialogTitle: $('dialog-title'),
    dialogField: $('dialog-field'),
    dialogLabel: $('dialog-label'),
    dialogInput: $('dialog-input'),
    dialogMessage: $('dialog-message'),
    btnDialogClose: $('btn-dialog-close'),
    btnDialogCancel: $('btn-dialog-cancel'),
    btnDialogConfirm: $('btn-dialog-confirm'),

    fileMenu: $('file-menu'),
    toast: $('toast')
  };

  // ---------------------------------------------------------------------------
  // 3. Swift <-> JS Bridge (CONTRACT.md §1)
  // ---------------------------------------------------------------------------
  function nextRequestId() {
    reqCounter += 1;
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'req-' + reqCounter + '-' + Date.now();
  }

  function hasNativeBridge() {
    return Boolean(
      window.webkit &&
      window.webkit.messageHandlers &&
      window.webkit.messageHandlers.lattice
    );
  }

  function sendToSwift(type, payload, onReply) {
    const id = nextRequestId();
    if (typeof onReply === 'function') {
      pendingRequests.set(id, onReply);
    }
    if (hasNativeBridge()) {
      window.webkit.messageHandlers.lattice.postMessage({
        id,
        type,
        payload: payload || {}
      });
    } else {
      if (type !== 'startWindowDrag' && type !== 'appReady') {
        showToast('Native Swift bridge unavailable in browser preview', true);
      }
      pendingRequests.delete(id);
    }
    return id;
  }

  // Must be defined synchronously BEFORE posting appReady (CONTRACT.md §1.2)
  window.latticeReceive = function (msg) {
    if (!msg || typeof msg !== 'object') return;
    const { id, type, ok, payload, error } = msg;
    const data = payload && typeof payload === 'object' ? payload : {};

    if (id && pendingRequests.has(id)) {
      const cb = pendingRequests.get(id);
      const isStreamEvent =
        type === 'commandStarted' ||
        type === 'commandOutput' ||
        type === 'chatStarted' ||
        type === 'chatDelta';
      if (!isStreamEvent) {
        pendingRequests.delete(id);
      }
      try {
        cb(msg);
      } catch (err) {
        console.error('Callback error for', type, err);
      }
    }

    if (!ok && error && type !== 'chatError') {
      showToast(error, true);
    }

    switch (type) {
      case 'settings':
        handleSettings(data);
        break;
      case 'folderOpened':
        if (ok) handleFolderOpened(data);
        break;
      case 'treeList':
        if (ok) handleTreeList(data);
        break;
      case 'fileContent':
        if (ok) handleFileContent(data);
        break;
      case 'fileSaved':
        if (ok) handleFileSaved(data);
        break;
      case 'searchResults':
        if (ok) handleSearchResults(data);
        break;
      case 'fileCreated':
      case 'folderCreated':
      case 'pathRenamed':
      case 'pathTrashed':
        if (ok) handleFsMutation(type, data);
        break;
      case 'commandStarted':
        handleCommandStarted(data);
        break;
      case 'commandOutput':
        handleCommandOutput(data);
        break;
      case 'commandExit':
        handleCommandExit(data);
        break;
      case 'commandStopped':
        if (ok) handleCommandStopped();
        break;
      case 'chatStarted':
        handleChatStarted(data, id);
        break;
      case 'chatDelta':
        handleChatDelta(data, id);
        break;
      case 'chatDone':
        handleChatDone(data, id);
        break;
      case 'chatError':
        handleChatError(data, error, id);
        break;
      case 'chatStopped':
        handleChatStopped();
        break;
      case 'chatsList':
        if (ok) handleChatsList(data);
        break;
      case 'chatLoaded':
        if (ok) handleChatLoaded(data);
        break;
      case 'chatDeleted':
        if (ok) handleChatDeleted(data);
        break;
      case 'menuAction':
        handleMenuAction(data);
        break;
      default:
        break;
    }
  };

  // ---------------------------------------------------------------------------
  // 4. Utilities & Markdown Renderer
  // ---------------------------------------------------------------------------
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(text, isError) {
    if (!text) return;
    dom.toast.textContent = text;
    dom.toast.classList.toggle('error', Boolean(isError));
    dom.toast.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => dom.toast.classList.remove('visible'), 2600);
  }

  function copyText(text, label) {
    const done = () => showToast(label || 'Copied');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, label));
    } else {
      fallbackCopy(text, label);
    }
  }

  function fallbackCopy(text, label) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast(label || 'Copied');
    } catch (_) {
      showToast('Copy failed', true);
    }
    document.body.removeChild(ta);
  }

  function autoGrow(el) {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 132) + 'px';
  }

  function formatInlineMarkdown(escapedText) {
    const codeSpans = [];
    let s = escapedText.replace(/`([^`\n]+)`/g, (_, code) => {
      codeSpans.push('<code class="inline-code">' + code + '</code>');
      return '\x00CODE' + (codeSpans.length - 1) + '\x00';
    });

    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
    return s.replace(/\x00CODE(\d+)\x00/g, (_, idx) => codeSpans[Number(idx)] || '');
  }

  function renderMarkdown(raw) {
    if (!raw) return '';
    const lines = String(raw).replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      const fence = line.match(/^\s*```([a-zA-Z0-9_+-]*)\s*$/);
      if (fence) {
        const lang = fence[1] || 'text';
        const codeLines = [];
        i += 1;
        while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
          codeLines.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) i += 1;
        const copyIcon = window.LatticeIcons ? window.LatticeIcons.iconSvg('copy') : '';
        out.push(
          '<div class="md-code-block">' +
            '<div class="md-code-header">' +
              '<span>' + escapeHtml(lang) + '</span>' +
              '<button type="button" class="md-code-copy" data-copy-code="1">' + copyIcon + '<span>Copy</span></button>' +
            '</div>' +
            '<pre><code>' + escapeHtml(codeLines.join('\n')) + '</code></pre>' +
          '</div>'
        );
        continue;
      }

      if (/^\s*$/.test(line)) {
        i += 1;
        continue;
      }

      if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
        out.push('<hr>');
        i += 1;
        continue;
      }

      const heading = line.match(/^(#{1,4})\s+(.+)$/);
      if (heading) {
        const lvl = heading[1].length;
        out.push('<h' + lvl + '>' + formatInlineMarkdown(escapeHtml(heading[2])) + '</h' + lvl + '>');
        i += 1;
        continue;
      }

      if (/^\s*>\s?/.test(line)) {
        const quoted = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          quoted.push(lines[i].replace(/^\s*>\s?/, ''));
          i += 1;
        }
        out.push('<blockquote>' + formatInlineMarkdown(escapeHtml(quoted.join('\n'))).replace(/\n/g, '<br>') + '</blockquote>');
        continue;
      }

      if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
        const cells = (row) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
        const headers = cells(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && !/^\s*$/.test(lines[i])) {
          rows.push(cells(lines[i]));
          i += 1;
        }
        let tbl = '<table><thead><tr>' +
          headers.map((h) => '<th>' + formatInlineMarkdown(escapeHtml(h)) + '</th>').join('') +
          '</tr></thead><tbody>';
        for (let r = 0; r < rows.length; r++) {
          tbl += '<tr>' + rows[r].map((c) => '<td>' + formatInlineMarkdown(escapeHtml(c)) + '</td>').join('') + '</tr>';
        }
        out.push(tbl + '</tbody></table>');
        continue;
      }

      if (/^\s*[-*+]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          items.push('<li>' + formatInlineMarkdown(escapeHtml(lines[i].replace(/^\s*[-*+]\s+/, ''))) + '</li>');
          i += 1;
        }
        out.push('<ul>' + items.join('') + '</ul>');
        continue;
      }

      if (/^\s*\d+\.\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push('<li>' + formatInlineMarkdown(escapeHtml(lines[i].replace(/^\s*\d+\.\s+/, ''))) + '</li>');
          i += 1;
        }
        out.push('<ol>' + items.join('') + '</ol>');
        continue;
      }

      const para = [];
      while (
        i < lines.length &&
        !/^\s*$/.test(lines[i]) &&
        !/^\s*```/.test(lines[i]) &&
        !/^(#{1,4})\s+/.test(lines[i]) &&
        !/^\s*>\s?/.test(lines[i]) &&
        !/^\s*[-*+]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i])
      ) {
        para.push(lines[i]);
        i += 1;
      }
      out.push('<p>' + formatInlineMarkdown(escapeHtml(para.join('\n'))).replace(/\n/g, '<br>') + '</p>');
    }

    return out.join('');
  }

  function relativeTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const sec = Math.floor((Date.now() - d.getTime()) / 1000);
    if (sec < 60) return 'just now';
    if (sec < 3600) return Math.floor(sec / 60) + 'm ago';
    if (sec < 86400) return Math.floor(sec / 3600) + 'h ago';
    return Math.floor(sec / 86400) + 'd ago';
  }

  function dirname(p) {
    if (!p) return '';
    const idx = p.lastIndexOf('/');
    return idx <= 0 ? p : p.slice(0, idx);
  }

  function basename(p) {
    if (!p) return '';
    const parts = p.split('/').filter(Boolean);
    return parts.length ? parts[parts.length - 1] : p;
  }

  // ---------------------------------------------------------------------------
  // 5. Settings, Theme & Providers
  // ---------------------------------------------------------------------------
  function providerById(id) {
    for (let i = 0; i < PROVIDERS.length; i++) {
      if (PROVIDERS[i].id === id) return PROVIDERS[i];
    }
    return null;
  }

  function fillProviderSelect() {
    let html = '<option value="">Choose a provider…</option>';
    for (let i = 0; i < PROVIDERS.length; i++) {
      html += '<option value="' + PROVIDERS[i].id + '">' + escapeHtml(PROVIDERS[i].name) + '</option>';
    }
    dom.settingProvider.innerHTML = html;
  }

  function applyTheme() {
    const theme = state.settings.theme === 'light' ? 'light' : 'dark';
    const fontSize = Math.min(20, Math.max(11, Number(state.settings.fontSize) || 13));
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.style.setProperty('--font-size', fontSize + 'px');
    dom.themeDark.classList.toggle('active', theme === 'dark');
    dom.themeLight.classList.toggle('active', theme === 'light');
    dom.settingFontSize.value = String(fontSize);
    dom.settingFontSizeVal.textContent = fontSize + 'px';
    scheduleHighlight();
  }

  function applyAIVisibility() {
    const on = Boolean(state.settings.aiEnabled);
    dom.btnAi.classList.toggle('hidden', !on);
    if (!on) {
      state.ai.open = false;
      state.historyOpen = false;
      dom.aiHistory.classList.add('hidden');
    }
    renderEditor();
    renderAI();
  }

  function handleSettings(data) {
    state.settings = Object.assign({}, state.settings, data);
    if (Array.isArray(data.recentFolders)) state.recentFolders = data.recentFolders;
    applyTheme();
    applyAIVisibility();
    if (state.settingsOpen) populateSettings();
  }

  function populateSettings() {
    fillProviderSelect();
    dom.switchAi.classList.toggle('on', Boolean(state.settings.aiEnabled));
    dom.switchAi.setAttribute('aria-checked', state.settings.aiEnabled ? 'true' : 'false');
    dom.aiSettings.classList.toggle('hidden', !state.settings.aiEnabled);
    dom.settingProvider.value = state.settings.provider || '';
    dom.settingBaseUrl.value = state.settings.apiBaseUrl || '';
    dom.settingModel.value = state.settings.model || '';
    dom.settingApiKey.value = state.settings.apiKey || '';
    dom.settingRunCmd.value = state.settings.runCommand || '';
    const p = providerById(state.settings.provider);
    dom.providerNote.textContent = p && p.note
      ? p.note
      : 'Pick a provider, then load its model list or type a model id.';
    applyTheme();
  }

  function openSettings() {
    closeFoldersPopover();
    closePalette();
    state.settingsOpen = true;
    populateSettings();
    dom.backdropSettings.classList.remove('hidden');
  }

  function closeSettings() {
    state.settingsOpen = false;
    dom.backdropSettings.classList.add('hidden');
  }

  function saveSettings(options) {
    const opts = options || {};
    const aiEnabled = dom.switchAi.classList.contains('on');
    const payload = {
      aiEnabled,
      provider: dom.settingProvider.value,
      apiBaseUrl: dom.settingBaseUrl.value.trim(),
      model: dom.settingModel.value.trim(),
      apiKey: dom.settingApiKey.value,
      runCommand: dom.settingRunCmd.value.trim(),
      theme: dom.themeLight.classList.contains('active') ? 'light' : 'dark',
      fontSize: Math.min(20, Math.max(11, parseInt(dom.settingFontSize.value, 10) || 13))
    };

    if (opts.validate !== false && aiEnabled) {
      if (!payload.apiBaseUrl) {
        showToast('Add the base URL of your AI provider', true);
        return false;
      }
      if (!payload.model) {
        showToast('Choose or type a model id', true);
        dom.settingModel.focus();
        return false;
      }
    }

    state.settings = Object.assign({}, state.settings, payload);
    applyTheme();
    applyAIVisibility();
    sendToSwift('saveSettings', payload);
    if (payload.runCommand) dom.outputCmd.value = payload.runCommand;

    if (opts.close !== false) {
      closeSettings();
      showToast('Settings saved');
    }
    return true;
  }

  function onProviderChange() {
    const p = providerById(dom.settingProvider.value);
    if (!p) {
      dom.providerNote.textContent = 'Pick a provider, then load its model list or type a model id.';
      return;
    }
    if (p.base) dom.settingBaseUrl.value = p.base;
    dom.settingModel.value = p.model || '';
    dom.providerNote.textContent = p.note || '';
  }

  function fetchModels() {
    if (!dom.settingBaseUrl.value.trim()) {
      showToast('Add a base URL first', true);
      dom.settingBaseUrl.focus();
      return;
    }
    saveSettings({ close: false, validate: false });
    dom.btnFetchModels.disabled = true;
    dom.btnFetchModels.textContent = 'Loading…';
    sendToSwift('listModels', {}, (msg) => {
      dom.btnFetchModels.disabled = false;
      dom.btnFetchModels.textContent = 'Load models';
      if (!msg.ok) {
        showToast(msg.error || 'Could not load models', true);
        return;
      }
      const models = (msg.payload && msg.payload.models) || [];
      if (!models.length) {
        showToast('No models returned — type the id instead', true);
        return;
      }
      dom.modelList.innerHTML = models.map((m) => '<option value="' + escapeHtml(m) + '"></option>').join('');
      dom.settingModel.focus();
      showToast(models.length + ' models available — start typing');
    });
  }

  function adjustFontSize(delta) {
    const next = delta === 0
      ? 13
      : Math.min(20, Math.max(11, (Number(state.settings.fontSize) || 13) + delta));
    state.settings.fontSize = next;
    applyTheme();
    sendToSwift('saveSettings', { fontSize: next });
  }

  // ---------------------------------------------------------------------------
  // 6. Workspace Folder & File Tree
  // ---------------------------------------------------------------------------
  function handleFolderOpened(data) {
    if (data.canceled) return;
    if (data.path) {
      state.folderPath = data.path;
      state.folderName = data.name || basename(data.path);
    }
    if (Array.isArray(data.recentFolders)) state.recentFolders = data.recentFolders;

    state.treeNodes = {};
    state.rootChildren = [];
    state.selectedPath = '';
    state.indexLoaded = false;
    state.indexFiles = [];

    dom.folderName.textContent = state.folderName;
    renderEditor();
    renderTree();
    sendToSwift('listTree', { path: state.folderPath, depth: 1 });
  }

  function handleTreeList(data) {
    const dirPath = data.path || state.folderPath;
    const entries = Array.isArray(data.entries) ? data.entries : [];

    if (data.rootPath && !state.folderPath) {
      state.folderPath = data.rootPath;
      state.folderName = basename(data.rootPath);
      dom.folderName.textContent = state.folderName;
    }

    function ingest(list) {
      const childPaths = [];
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        const existing = state.treeNodes[e.path];
        const nested = Array.isArray(e.children) && e.children.length ? ingest(e.children) : null;
        state.treeNodes[e.path] = {
          name: e.name,
          path: e.path,
          relativePath: e.relativePath || e.name,
          isDirectory: Boolean(e.isDirectory),
          size: e.size || 0,
          loaded: nested ? true : (existing ? existing.loaded : false),
          expanded: existing ? existing.expanded : false,
          children: nested || (existing ? existing.children : [])
        };
        childPaths.push(e.path);
      }
      return childPaths;
    }

    const childPaths = ingest(entries);
    if (dirPath === state.folderPath) {
      state.rootChildren = childPaths;
    } else if (state.treeNodes[dirPath]) {
      state.treeNodes[dirPath].children = childPaths;
      state.treeNodes[dirPath].loaded = true;
      state.treeNodes[dirPath].expanded = true;
    }

    renderTree();
    if (state.paletteOpen) renderPalette();
  }

  function toggleSidebar(force) {
    state.sidebarOpen = typeof force === 'boolean' ? force : !state.sidebarOpen;
    dom.sidebar.classList.toggle('collapsed', !state.sidebarOpen);
    dom.btnFiles.classList.toggle('active', state.sidebarOpen);
  }

  function setSidebarTab(tab) {
    state.sidebarTab = tab;
    dom.tabFiles.classList.toggle('active', tab === 'files');
    dom.tabSearch.classList.toggle('active', tab === 'search');
    dom.filterInput.placeholder = tab === 'files' ? 'Filter files…' : 'Search in files…';
    renderTree();
  }

  function loadIndex() {
    if (state.indexLoaded || !state.folderPath) return;
    state.indexLoaded = true;
    sendToSwift('searchFiles', {
      query: '',
      path: state.folderPath,
      mode: 'filename',
      maxResults: 400
    }, (msg) => {
      // A failed index load must not wedge Quick Open empty forever: the
      // loaded flag above is optimistic, so roll it back for a retry.
      if (!msg.ok) state.indexLoaded = false;
    });
  }

  function handleSearchResults(data) {
    if (data.query === '' && Array.isArray(data.files)) {
      state.indexFiles = data.files;
      if (state.paletteOpen) renderPalette();
      if (state.filterQuery.trim()) renderTree();
      return;
    }
    state.search = {
      query: data.query || '',
      files: Array.isArray(data.files) ? data.files : [],
      matches: Array.isArray(data.matches) ? data.matches : [],
      truncated: Boolean(data.truncated)
    };
    if (state.sidebarTab === 'search') renderSearch();
  }

  function runContentSearch(query) {
    if (!state.folderPath || !query) {
      state.search = { query: '', files: [], matches: [], truncated: false };
      renderTree();
      return;
    }
    sendToSwift('searchFiles', {
      query,
      path: state.folderPath,
      mode: 'all',
      caseSensitive: false,
      maxResults: 200
    });
  }

  function renderSearch() {
    if (!state.folderPath) {
      renderNoFolderTree();
      return;
    }
    const q = state.filterQuery.trim();
    if (!q) {
      dom.fileTree.innerHTML = '<div class="tree-empty"><span>Type to search across workspace files.</span></div>';
      return;
    }
    const matches = state.search.query === q ? state.search.matches : [];
    const files = state.search.query === q ? state.search.files : [];
    if (!files.length && !matches.length) {
      dom.fileTree.innerHTML = '<div class="tree-empty"><span>No matches for "' + escapeHtml(q) + '".</span></div>';
      return;
    }

    const groups = new Map();
    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
      if (!groups.has(m.path)) {
        groups.set(m.path, { relativePath: m.relativePath || m.path, items: [] });
      }
      groups.get(m.path).items.push(m);
    }

    let html = '';
    groups.forEach((group, filePath) => {
      html += '<div class="search-group">';
      html += '<div class="search-file" data-open-path="' + escapeHtml(filePath) + '">' +
        '<span class="tree-name">' + escapeHtml(group.relativePath) + '</span>' +
        '<span class="search-count">' + group.items.length + '</span>' +
      '</div>';
      for (let j = 0; j < group.items.length; j++) {
        const m = group.items[j];
        html += '<div class="search-line" data-open-path="' + escapeHtml(filePath) + '" data-line="' + m.line + '">' +
          '<span class="search-lnum">' + m.line + '</span>' +
          '<span>' + escapeHtml((m.preview || '').trim()) + '</span>' +
        '</div>';
      }
      html += '</div>';
    });

    if (files.length && groups.size === 0) {
      const icon = window.LatticeIcons.iconSvg('fileLines');
      for (let i = 0; i < files.length; i++) {
        html += '<div class="tree-row" style="padding-left:8px" data-open-path="' + escapeHtml(files[i].path) + '">' +
          '<span class="tree-file-icon">' + icon + '</span>' +
          '<span class="tree-name">' + escapeHtml(files[i].relativePath || files[i].name) + '</span>' +
        '</div>';
      }
    }

    dom.fileTree.innerHTML = html;
  }

  function renderNoFolderTree() {
    dom.fileTree.innerHTML = '<div class="tree-empty">' +
      '<span>No folder open.</span>' +
      '<button class="text-btn" type="button" data-open-folder="1">Open Folder… ⌘O</button>' +
    '</div>';
  }

  function renderTree() {
    if (state.sidebarTab === 'search') {
      renderSearch();
      return;
    }
    if (!state.folderPath) {
      renderNoFolderTree();
      return;
    }

    const q = state.filterQuery.trim().toLowerCase();
    if (q) {
      loadIndex();
      const seen = new Map();
      Object.values(state.treeNodes).forEach((n) => {
        if (!n.isDirectory) seen.set(n.path, n);
      });
      for (let i = 0; i < state.indexFiles.length; i++) {
        const f = state.indexFiles[i];
        if (!seen.has(f.path)) {
          seen.set(f.path, { name: f.name, path: f.path, relativePath: f.relativePath || f.name });
        }
      }
      const matched = [];
      seen.forEach((n) => {
        if ((n.relativePath || n.name).toLowerCase().includes(q)) matched.push(n);
      });
      if (!matched.length) {
        dom.fileTree.innerHTML = '<div class="tree-empty"><span>No files match "' + escapeHtml(state.filterQuery.trim()) + '".</span></div>';
        return;
      }
      const icon = window.LatticeIcons.iconSvg('fileLines');
      dom.fileTree.innerHTML = matched.slice(0, 200).map((n) => {
        const sel = state.openFile && state.openFile.path === n.path ? ' selected' : '';
        return '<div class="tree-row' + sel + '" style="padding-left:8px" data-path="' + escapeHtml(n.path) + '">' +
          '<span class="tree-file-icon">' + icon + '</span>' +
          '<span class="tree-name" title="' + escapeHtml(n.relativePath) + '">' + escapeHtml(n.relativePath) + '</span>' +
        '</div>';
      }).join('');
      return;
    }

    const rows = [];
    const chevron = window.LatticeIcons.iconSvg('chevron');
    const fileIcon = window.LatticeIcons.iconSvg('fileLines');

    function walk(paths, depth) {
      for (let i = 0; i < paths.length; i++) {
        const node = state.treeNodes[paths[i]];
        if (!node) continue;
        const pad = 6 + depth * 13;
        const selected = (state.openFile && state.openFile.path === node.path) || state.selectedPath === node.path;
        const cls = 'tree-row' + (node.isDirectory ? ' is-dir' : '') + (selected ? ' selected' : '');

        if (node.isDirectory) {
          rows.push(
            '<div class="' + cls + '" style="padding-left:' + pad + 'px" data-path="' + escapeHtml(node.path) + '" data-dir="1">' +
              '<span class="tree-chevron' + (node.expanded ? ' expanded' : '') + '">' + chevron + '</span>' +
              '<span class="tree-name">' + escapeHtml(node.name) + '</span>' +
            '</div>'
          );
          if (node.expanded && node.children.length) walk(node.children, depth + 1);
        } else {
          rows.push(
            '<div class="' + cls + '" style="padding-left:' + (pad + 14) + 'px" data-path="' + escapeHtml(node.path) + '">' +
              '<span class="tree-file-icon">' + fileIcon + '</span>' +
              '<span class="tree-name">' + escapeHtml(node.name) + '</span>' +
            '</div>'
          );
        }
      }
    }

    walk(state.rootChildren, 0);
    dom.fileTree.innerHTML = rows.length
      ? rows.join('')
      : '<div class="tree-empty"><span>Empty folder</span></div>';
  }

  function activateTreeRow(path) {
    const node = state.treeNodes[path];
    state.selectedPath = path;
    if (node && node.isDirectory) {
      if (node.expanded) {
        node.expanded = false;
        renderTree();
      } else if (node.loaded) {
        node.expanded = true;
        renderTree();
      } else {
        sendToSwift('listTree', { path: node.path, depth: 1 });
      }
    } else {
      openFilePath(path);
    }
  }

  function refreshTree() {
    if (!state.folderPath) return;
    sendToSwift('listTree', { path: state.folderPath, depth: 1 });
    Object.values(state.treeNodes).forEach((n) => {
      if (n.isDirectory && n.expanded) {
        sendToSwift('listTree', { path: n.path, depth: 1 });
      }
    });
  }

  function handleFsMutation(type, data) {
    if (type === 'pathTrashed' && state.openFile && state.openFile.path === data.path) {
      closeFile();
    }
    if (type === 'pathRenamed' && state.openFile && state.openFile.path === data.oldPath) {
      state.openFile.path = data.newPath;
      state.openFile.relativePath = data.relativePath || basename(data.newPath);
      state.openFile.name = basename(data.newPath);
      renderEditor();
    }
    refreshTree();
    state.indexLoaded = false;
    if (type === 'fileCreated' && data.path) openFilePath(data.path);
  }

  // ---------------------------------------------------------------------------
  // 7. Editor
  // ---------------------------------------------------------------------------
  // Syntax highlighting: a tiny built-in tokenizer. No vendored bundle, no
  // WASM grammar engine, nothing fetched at runtime. One regex pass colors
  // comments, strings, numbers, keywords, calls and Capitalized types;
  // token colors live in CSS (tok-* classes), so a theme switch recolors
  // instantly with no re-tokenizing. Comment syntax follows the file
  // family, so `#fff` in CSS is a color, not a Python comment.
  // shortcut: whole-file highlighting is debounced and capped, so pasting a
  // huge file past this size renders plain until the file is small again.
  const HIGHLIGHT_LIMIT = 1000000;

  const KEYWORD_WORDS =
    'and as async await begin bool break case catch char class const continue def default defer delete del do double else ' +
    'elif elsif end enum except export extends extern fallthrough false finally float fn for foreach from func function ' +
    'global go guard if impl implements import in indirect instanceof int interface internal is lambda lazy let local long ' +
    'loop match module mut namespace new nil nonlocal not null object of or out override package pass private protected ' +
    'protocol pub public range ref repeat rescue return sealed signed static string struct super switch then this throw ' +
    'throws trait true try type typealias typeof undefined unless unsafe until use using var virtual void volatile when ' +
    'while with yield echo include require sizeof True False None Self self';
  const KEYWORDS = new Set(KEYWORD_WORDS.split(' '));
  const SQL_KEYWORDS = new Set((KEYWORD_WORDS + ' select insert update delete from where join inner left right outer full ' +
    'cross group order by limit offset having union intersect except distinct into create table drop alter index view ' +
    'primary key foreign references constraint unique between like exists asc desc top window over partition returning ' +
    'truncate explain analyze values on').split(' '));

  const HASH_EXTS = new Set(['py', 'rb', 'sh', 'bash', 'zsh', 'pl', 'pm', 'r', 'jl', 'yaml', 'yml', 'toml', 'ps1', 'psm1']);
  const SLASH_EXTS = new Set(['js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'mts', 'cts', 'json', 'jsonc', 'swift', 'go', 'rs',
    'java', 'c', 'h', 'cpp', 'cc', 'cxx', 'hpp', 'hh', 'cs', 'php', 'kt', 'kts', 'scala', 'sc', 'dart', 'groovy', 'gradle',
    'diff', 'patch', 'vue']);

  function familyForFile(name) {
    const lower = (name || '').toLowerCase();
    if (lower === 'dockerfile' || lower === 'makefile') return 'hash';
    const dot = lower.lastIndexOf('.');
    if (dot < 0) return '';
    const ext = lower.slice(dot + 1);
    if (HASH_EXTS.has(ext)) return 'hash';
    if (SLASH_EXTS.has(ext)) return ext === 'vue' ? 'markup' : 'slash';
    if (ext === 'ini') return 'ini';
    if (ext === 'css') return 'css';
    if (ext === 'scss' || ext === 'less') return 'slashcss';
    if (ext === 'md' || ext === 'markdown') return 'md';
    if (ext === 'html' || ext === 'htm' || ext === 'xml' || ext === 'svg') return 'markup';
    if (ext === 'sql') return 'sql';
    if (ext === 'lua') return 'lua';
    if (ext === 'hs' || ext === 'lhs') return 'dash';
    return '';
  }

  // One capturing group per piece; the group index picks the token class.
  const TOK = {
    comBlock: String.raw`(\/\*[\s\S]*?(?:\*\/|(?![\s\S])))`,
    comHtml: String.raw`(<!--[\s\S]*?(?:-->|(?![\s\S])))`,
    comSlash: String.raw`(\/\/[^\n]*)`,
    comHash: String.raw`(#[^\n]*)`,
    comDash: String.raw`(--[^\n]*)`,
    comLua: String.raw`(--\[\[[\s\S]*?(?:\]\]|(?![\s\S]))|--[^\n]*)`,
    comBrace: String.raw`(\{-[\s\S]*?(?:-\}|(?![\s\S]))|--[^\n]*)`,
    comIni: String.raw`((?:#[^\n]*|;[^\n]*))`,
    str: '(' + String.raw`"""[\s\S]*?(?:"""|(?![\s\S]))|'''[\s\S]*?(?:'''|(?![\s\S]))|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\x60(?:\\.|[^\x60\\])*\x60` + ')',
    strLua: String.raw`(\[\[[\s\S]*?(?:\]\]|(?![\s\S])))`,
    codeSpan: String.raw`(\x60[^\n\x60]*\x60)`,
    num: String.raw`(0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)[fFlLuU]*\b)`,
    hex: String.raw`(#[\da-fA-F]{3,8}\b)`,
    tag: String.raw`(<\/?[A-Za-z][\w-]*)`,
    heading: String.raw`(^#{1,6}[^\n]*)`,
    iniSection: String.raw`(^\[[^\]\n]*\])`,
    word: String.raw`([A-Za-z_$][\w$]*)`
  };

  const FAMILIES = {
    slash: [['tok-com', TOK.comBlock], ['tok-com', TOK.comSlash], ['tok-str', TOK.str], ['tok-num', TOK.num], ['word', TOK.word]],
    slashcss: [['tok-com', TOK.comBlock], ['tok-com', TOK.comSlash], ['tok-str', TOK.str], ['tok-num', TOK.hex], ['tok-num', TOK.num], ['word', TOK.word]],
    css: [['tok-com', TOK.comBlock], ['tok-str', TOK.str], ['tok-num', TOK.hex], ['tok-num', TOK.num]],
    hash: [['tok-com', TOK.comHash], ['tok-str', TOK.str], ['tok-num', TOK.num], ['word', TOK.word]],
    sql: [['tok-com', TOK.comBlock], ['tok-com', TOK.comDash], ['tok-str', TOK.str], ['tok-num', TOK.num], ['word', TOK.word]],
    lua: [['tok-com', TOK.comLua], ['tok-str', TOK.strLua], ['tok-str', TOK.str], ['tok-num', TOK.num], ['word', TOK.word]],
    dash: [['tok-com', TOK.comBrace], ['tok-str', TOK.str], ['tok-num', TOK.num], ['word', TOK.word]],
    ini: [['tok-com', TOK.comIni], ['tok-kw', TOK.iniSection], ['tok-str', TOK.str], ['tok-num', TOK.num]],
    markup: [['tok-com', TOK.comHtml], ['tok-kw', TOK.tag], ['tok-str', TOK.str]],
    md: [['tok-kw', TOK.heading], ['tok-str', TOK.codeSpan]]
  };
  const highlightRes = {};

  function highlightRegex(family) {
    let re = highlightRes[family];
    if (!re) {
      re = new RegExp(FAMILIES[family].map((p) => p[1]).join('|'), 'gm');
      highlightRes[family] = re;
    }
    return re;
  }

  function classifyWord(word, family, code, end) {
    const kw = family === 'sql' ? SQL_KEYWORDS : KEYWORDS;
    if (kw.has(word)) return 'tok-kw';
    // ALL-CAPS spellings of keywords (SELECT, TRUE) stay keywords, while a
    // Capitalized name (String, Int) is a type, not its lowercase keyword.
    if (word.length > 1 && word === word.toUpperCase() && kw.has(word.toLowerCase())) return 'tok-kw';
    const c = word.charCodeAt(0);
    if (c >= 65 && c <= 90) return code.charAt(end) === '(' ? 'tok-fn' : 'tok-typ';
    if (kw.has(word.toLowerCase())) return 'tok-kw';
    if (code.charAt(end) === '(') return 'tok-fn';
    return null;
  }

  function highlightCode(code, family) {
    const parts = FAMILIES[family];
    const re = highlightRegex(family);
    re.lastIndex = 0;
    let out = '';
    let last = 0;
    let m;
    while ((m = re.exec(code)) !== null) {
      if (m.index > last) out += escapeHtml(code.slice(last, m.index));
      let cls = null;
      for (let i = 0; i < parts.length; i++) {
        if (m[i + 1] !== undefined) { cls = parts[i][0]; break; }
      }
      const text = m[0];
      if (cls === 'word') cls = classifyWord(text, family, code, m.index + text.length);
      out += cls
        ? '<span class="' + cls + '">' + escapeHtml(text) + '</span>'
        : escapeHtml(text);
      last = m.index + text.length;
      if (text.length === 0) re.lastIndex++;
    }
    if (last < code.length) out += escapeHtml(code.slice(last));
    if (code.endsWith('\n')) out += ' ';
    return out;
  }

  function updateHighlight() {
    const layer = dom.editorHighlight;
    const f = state.openFile;
    if (!layer || !f || f.isBinary || f.previewMd) return;
    const key = f.path + '|' + f.content;
    if (key === highlightedKey) return;
    highlightedKey = key;
    const code = f.content;
    const family = familyForFile(f.name);
    if (!family || code.length > HIGHLIGHT_LIMIT) {
      layer.textContent = code;
      return;
    }
    try {
      layer.innerHTML = highlightCode(code, family);
    } catch (err) {
      layer.textContent = code;
    }
  }

  function scheduleHighlight() {
    clearTimeout(highlightTimer);
    highlightTimer = setTimeout(updateHighlight, 120);
  }

  function syncHighlightScroll() {
    if (dom.editorHighlight) {
      dom.editorHighlight.scrollTop = dom.editorTextarea.scrollTop;
      dom.editorHighlight.scrollLeft = dom.editorTextarea.scrollLeft;
    }
  }

  function openFilePath(path, line) {
    if (!path) return;
    sendToSwift('readFile', { path }, (msg) => {
      if (msg.ok && line) {
        setTimeout(() => scrollToLine(line), 30);
      }
    });
  }

  function handleFileContent(data) {
    state.openFile = {
      path: data.path,
      relativePath: data.relativePath || data.name || basename(data.path),
      name: data.name || basename(data.path),
      content: data.content || '',
      savedContent: data.content || '',
      isBinary: Boolean(data.isBinary),
      truncated: Boolean(data.truncated),
      isMarkdown: /\.(md|markdown)$/i.test(data.name || data.path || ''),
      previewMd: false
    };
    state.selectedPath = data.path;
    gutterLines = -1;
    renderEditor();
    renderTree();
    if (!state.openFile.isBinary) {
      dom.editorTextarea.focus();
    }
  }

  function updateEmptyState() {
    if (state.folderPath) {
      dom.emptyTitle.textContent = 'No file open';
      dom.emptySub.textContent = 'Pick a file in the sidebar · ⌘K quick open';
      dom.btnEmptyOpen.classList.add('hidden');
    } else {
      dom.emptyTitle.textContent = 'Open a folder to start';
      dom.emptySub.textContent = '⌘O open folder · ⌘K quick open';
      dom.btnEmptyOpen.classList.remove('hidden');
    }
  }

  function renderEditor() {
    const f = state.openFile;
    dom.btnAsk.classList.toggle('hidden', !state.settings.aiEnabled || !f || f.isBinary);

    if (!f) {
      dom.editorBody.classList.add('hidden');
      dom.emptyState.classList.remove('hidden');
      dom.editorPath.textContent = state.folderPath ? '' : '';
      dom.editorDirty.classList.add('hidden');
      dom.btnPreview.classList.add('hidden');
      dom.btnSave.classList.add('hidden');
      dom.btnCloseFile.classList.add('hidden');
      updateEmptyState();
      return;
    }

    dom.emptyState.classList.add('hidden');
    dom.editorBody.classList.remove('hidden');
    dom.btnSave.classList.remove('hidden');
    dom.btnCloseFile.classList.remove('hidden');
    dom.btnPreview.classList.toggle('hidden', !f.isMarkdown);
    dom.btnPreview.classList.toggle('active', Boolean(f.previewMd));
    dom.editorPath.textContent = f.relativePath;
    const dirty = !f.isBinary && f.content !== f.savedContent;
    dom.editorDirty.classList.toggle('hidden', !dirty);

    if (f.isBinary) {
      dom.editorGutter.classList.add('hidden');
      dom.editorHighlight.classList.add('hidden');
      dom.editorTextarea.classList.add('hidden');
      dom.editorPreview.classList.remove('hidden');
      dom.editorPreview.innerHTML = '<p style="color:var(--muted)">Binary file — cannot be edited here.</p>';
      return;
    }

    if (f.previewMd) {
      dom.editorGutter.classList.add('hidden');
      dom.editorHighlight.classList.add('hidden');
      dom.editorTextarea.classList.add('hidden');
      dom.editorPreview.classList.remove('hidden');
      dom.editorPreview.innerHTML = renderMarkdown(f.content);
      return;
    }

    dom.editorPreview.classList.add('hidden');
    dom.editorGutter.classList.remove('hidden');
    dom.editorHighlight.classList.remove('hidden');
    dom.editorTextarea.classList.remove('hidden');
    dom.editorTextarea.readOnly = Boolean(f.truncated);
    if (dom.editorTextarea.value !== f.content) {
      dom.editorTextarea.value = f.content;
      gutterLines = -1;
    }
    updateGutter();
    updateHighlight();
  }

  function updateGutter() {
    const val = dom.editorTextarea.value;
    let count = 1;
    for (let i = 0; i < val.length; i++) {
      if (val.charCodeAt(i) === 10) count += 1;
    }
    if (count === gutterLines) return;
    gutterLines = count;
    const nums = new Array(count);
    for (let i = 0; i < count; i++) nums[i] = i + 1;
    dom.editorGutter.textContent = nums.join('\n');
    dom.editorGutter.scrollTop = dom.editorTextarea.scrollTop;
  }

  function scheduleGutter() {
    clearTimeout(gutterTimer);
    gutterTimer = setTimeout(updateGutter, 60);
  }

  function scrollToLine(line) {
    if (!dom.editorTextarea || (state.openFile && state.openFile.previewMd)) return;
    const lineHeight = (Number(state.settings.fontSize) || 13) * 1.52;
    dom.editorTextarea.scrollTop = Math.max(0, (line - 3) * lineHeight);
    dom.editorGutter.scrollTop = dom.editorTextarea.scrollTop;
  }

  function saveOpenFile() {
    if (!state.openFile || state.openFile.isBinary) return;
    if (state.openFile.truncated) {
      showToast('File truncated (>2MB); saving disabled', true);
      return;
    }
    if (state.openFile.content === state.openFile.savedContent) {
      showToast('No changes to save');
      return;
    }
    const sentPath = state.openFile.path;
    const sentContent = state.openFile.content;
    sendToSwift('writeFile', { path: sentPath, content: sentContent }, (msg) => {
      // Mark only the snapshot actually written as saved. Anything typed
      // while the save was in flight stays dirty instead of being silently
      // treated as saved even though it never reached disk.
      if (msg.ok && state.openFile && state.openFile.path === sentPath) {
        state.openFile.savedContent = sentContent;
        dom.editorDirty.classList.toggle('hidden', state.openFile.content === state.openFile.savedContent);
      }
    });
  }

  function handleFileSaved(data) {
    if (state.openFile && state.openFile.path === data.path) {
      renderEditor();
    }
    showToast('Saved ' + (data.relativePath || basename(data.path)));
  }

  function closeFile() {
    state.openFile = null;
    gutterLines = -1;
    dom.editorPreview.innerHTML = '';
    renderEditor();
    renderTree();
    renderAI();
  }

  // ---------------------------------------------------------------------------
  // 8. Command Runner & Output Drawer
  // ---------------------------------------------------------------------------
  function toggleOutput(force) {
    state.output.open = typeof force === 'boolean' ? force : !state.output.open;
    // The resizer stores height inline, which would override the closed
    // drawer's height:0 and leave it visible. Stash it aside while closed
    // and restore the custom height on reopen.
    if (!state.output.open) {
      if (dom.outputDrawer.style.height) {
        dom.outputDrawer.dataset.savedHeight = dom.outputDrawer.style.height;
        dom.outputDrawer.style.height = '';
      }
    } else if (dom.outputDrawer.dataset.savedHeight) {
      dom.outputDrawer.style.height = dom.outputDrawer.dataset.savedHeight;
    }
    dom.outputDrawer.classList.toggle('open', state.output.open);
    dom.btnOutput.classList.toggle('active', state.output.open);
    if (state.output.open && !dom.outputCmd.value && state.settings.runCommand) {
      dom.outputCmd.value = state.settings.runCommand;
    }
  }

  function renderOutputStatus() {
    const o = state.output;
    if (o.running) {
      dom.outputStatus.className = 'output-status running';
      dom.outputStatus.innerHTML = window.LatticeIcons.iconSvg('stateWorking') + '<span>Running</span>';
      dom.btnOutputRun.classList.add('hidden');
      dom.btnOutputStop.classList.remove('hidden');
    } else if (o.exitCode !== null) {
      const ok = o.exitCode === 0;
      const dur = o.durationMs != null ? ' · ' + o.durationMs + 'ms' : '';
      dom.outputStatus.className = 'output-status ' + (ok ? 'ok' : 'err');
      dom.outputStatus.innerHTML = window.LatticeIcons.iconSvg(ok ? 'stateDone' : 'stateFailed') +
        '<span>exit ' + o.exitCode + dur + '</span>';
      dom.btnOutputRun.classList.remove('hidden');
      dom.btnOutputStop.classList.add('hidden');
    } else {
      dom.outputStatus.className = 'output-status hidden';
      dom.outputStatus.innerHTML = '';
      dom.btnOutputRun.classList.remove('hidden');
      dom.btnOutputStop.classList.add('hidden');
    }
  }

  function renderOutputLog() {
    const lines = state.output.lines;
    if (!lines.length) {
      dom.outputLog.innerHTML = '<span class="output-empty">Run a command to see its output here.</span>';
      return;
    }
    const parts = new Array(lines.length);
    for (let i = 0; i < lines.length; i++) {
      const item = lines[i];
      const cls = item.stream === 'stderr'
        ? 'output-line-stderr'
        : (item.stream === 'meta' ? 'output-line-meta' : '');
      parts[i] = cls
        ? '<span class="' + cls + '">' + escapeHtml(item.text) + '</span>'
        : escapeHtml(item.text);
    }
    dom.outputLog.innerHTML = parts.join('');
    dom.outputLog.scrollTop = dom.outputLog.scrollHeight;
  }

  function scheduleOutputRender() {
    if (outputRaf) return;
    outputRaf = requestAnimationFrame(() => {
      outputRaf = 0;
      renderOutputLog();
    });
  }

  function runCommand(text) {
    const cmd = (text != null ? text : dom.outputCmd.value).trim();
    if (!cmd) {
      toggleOutput(true);
      dom.outputCmd.focus();
      return;
    }
    dom.outputCmd.value = cmd;
    toggleOutput(true);
    state.output.lines.push({ stream: 'meta', text: '$ ' + cmd + '\n' });
    state.output.exitCode = null;
    state.output.durationMs = null;
    scheduleOutputRender();
    sendToSwift('runCommand', { command: cmd, cwd: state.folderPath || undefined });
  }

  function stopCommand() {
    sendToSwift('stopCommand', state.output.runId ? { runId: state.output.runId } : {});
  }

  function handleCommandStarted(data) {
    state.output.running = true;
    state.output.runId = data.runId || null;
    renderOutputStatus();
  }

  function handleCommandOutput(data) {
    // Drop late output from a superseded run instead of mixing it into the
    // current command's log.
    if (data.runId && state.output.runId && data.runId !== state.output.runId) return;
    if (!data.chunk) return;
    state.output.lines.push({
      stream: data.stream === 'stderr' ? 'stderr' : 'stdout',
      text: data.chunk
    });
    if (state.output.lines.length > 2000) {
      state.output.lines = state.output.lines.slice(-1500);
    }
    scheduleOutputRender();
  }

  function handleCommandExit(data) {
    // A superseded run's exit must not clear the new run's running state.
    if (data.runId && state.output.runId && data.runId !== state.output.runId) return;
    state.output.running = false;
    state.output.runId = null;
    state.output.exitCode = data.exitCode;
    state.output.durationMs = data.durationMs;
    state.output.lines.push({
      stream: 'meta',
      text: data.stopped
        ? '\n[stopped]\n'
        : '\n[exited with code ' + data.exitCode + ']\n'
    });
    renderOutputStatus();
    scheduleOutputRender();
  }

  function handleCommandStopped() {
    state.output.running = false;
    renderOutputStatus();
  }

  // ---------------------------------------------------------------------------
  // 9. AI Assistant (opt-in)
  // ---------------------------------------------------------------------------
  function toggleAI() {
    if (!state.settings.aiEnabled) {
      showToast('AI is off — turn it on in Settings');
      openSettings();
      return;
    }
    state.ai.open = !state.ai.open;
    if (!state.ai.open) {
      state.historyOpen = false;
      dom.aiHistory.classList.add('hidden');
    }
    renderAI();
    if (state.ai.open) {
      setTimeout(() => dom.aiInput.focus(), 20);
    }
  }

  function renderAI() {
    const enabled = Boolean(state.settings.aiEnabled);
    const visible = enabled && state.ai.open;
    dom.aiPanel.classList.toggle('hidden', !visible);
    dom.btnAi.classList.toggle('active', visible);
    if (!enabled) return;

    const hasMessages = state.ai.messages.length > 0;
    dom.aiTitle.textContent = state.ai.title || 'AI Assistant';
    dom.aiEmpty.classList.toggle('hidden', hasMessages);
    dom.aiMessages.classList.toggle('hidden', !hasMessages);
    dom.aiEmptyHint.textContent = state.settings.model
      ? state.settings.model
      : 'No model configured — open Settings (⌘,)';
    dom.btnAiStop.classList.toggle('hidden', !state.ai.streaming);
    dom.btnAiSend.classList.toggle('hidden', state.ai.streaming);
    dom.btnAiSend.disabled = !dom.aiInput.value.trim() || state.ai.streaming;

    const attachable = state.openFile && !state.openFile.isBinary;
    dom.btnAttachFile.classList.toggle('hidden', !attachable);
    if (attachable) {
      dom.btnAttachFile.classList.toggle('active', state.ai.attach);
      dom.attachLabel.textContent = (state.ai.attach ? 'Attached: ' : '+ Attach: ') + state.openFile.name;
    } else {
      state.ai.attach = false;
    }

    if (hasMessages) renderAIMessages();
  }

  function renderAIMessages() {
    const parts = [];
    for (let i = 0; i < state.ai.messages.length; i++) {
      const m = state.ai.messages[i];
      if (m.role === 'user') {
        parts.push('<div class="msg msg-user"><div class="msg-user-bubble">' + escapeHtml(m.content) + '</div></div>');
      } else if (m.role === 'error') {
        parts.push(
          '<div class="msg msg-error">' +
            '<div>' + escapeHtml(m.content) + '</div>' +
            '<div class="msg-error-actions">' +
              '<button type="button" class="text-btn" data-retry-chat="1">Try again</button>' +
              '<button type="button" class="text-btn" data-open-settings="1">Settings</button>' +
            '</div>' +
          '</div>'
        );
      } else {
        const dot = m.streaming
          ? '<div class="msg-meta"><span class="msg-streaming-dot"></span><span>Generating…</span></div>'
          : '';
        parts.push(
          '<div class="msg msg-assistant">' +
            '<div class="md-body">' + renderMarkdown(m.content || '') + '</div>' +
            dot +
          '</div>'
        );
      }
    }
    dom.aiMessages.innerHTML = parts.join('');
    scrollAIToBottom();
  }

  function scrollAIToBottom() {
    if (!dom.aiScroll) return;
    dom.aiScroll.scrollTop = dom.aiScroll.scrollHeight;
  }

  function newChat() {
    if (state.ai.streaming) {
      sendToSwift('stopChat', state.ai.chatId ? { chatId: state.ai.chatId } : {});
    }
    state.ai.chatId = null;
    state.ai.title = '';
    state.ai.activeRequestId = null;
    state.ai.messages = [];
    state.ai.streaming = false;
    dom.aiInput.value = '';
    autoGrow(dom.aiInput);
    state.historyOpen = false;
    dom.aiHistory.classList.add('hidden');
    renderAI();
    setTimeout(() => dom.aiInput.focus(), 20);
  }

  function sendPrompt(rawText) {
    if (!state.settings.aiEnabled) return;
    const message = String(rawText || '').trim();
    if (!message || state.ai.streaming) return;
    if (!state.settings.model) {
      showToast('No model configured — open Settings', true);
      openSettings();
      return;
    }

    state.ai.lastPrompt = message;
    state.ai.messages.push({
      id: 'u-' + Date.now(),
      role: 'user',
      content: message,
      timestamp: new Date().toISOString()
    });
    state.ai.messages.push({
      id: 'a-' + Date.now(),
      role: 'assistant',
      content: '',
      timestamp: new Date().toISOString(),
      streaming: true
    });
    state.ai.streaming = true;

    dom.aiInput.value = '';
    autoGrow(dom.aiInput);
    renderAI();

    const payload = {
      message,
      model: state.settings.model || undefined,
      workspacePath: state.folderPath || undefined
    };
    if (state.ai.chatId) payload.chatId = state.ai.chatId;
    if (state.ai.attach && state.openFile && !state.openFile.isBinary) {
      payload.contextFiles = [{
        path: state.openFile.path,
        relativePath: state.openFile.relativePath,
        content: state.openFile.content
      }];
    }
    state.ai.activeRequestId = sendToSwift('sendChat', payload);
  }

  // Stream events echo the originating request id. Once a chat is left
  // (new chat / loaded chat) late events from its stream must not overwrite
  // the messages, chatId or streaming state of whatever replaced it.
  function isStaleChatEvent(eventId) {
    return Boolean(eventId && eventId !== state.ai.activeRequestId);
  }

  function handleChatStarted(data, eventId) {
    if (isStaleChatEvent(eventId)) return;
    if (data.chatId) state.ai.chatId = data.chatId;
    if (data.title) state.ai.title = data.title;
    renderAI();
  }

  function handleChatDelta(data, eventId) {
    if (isStaleChatEvent(eventId)) return;
    const messages = state.ai.messages;
    const last = messages[messages.length - 1];
    if (!last || last.role !== 'assistant') return;
    last.content += data.delta || '';
    last.streaming = true;
    if (aiRaf) return;
    aiRaf = requestAnimationFrame(() => {
      aiRaf = 0;
      const nodes = dom.aiMessages.querySelectorAll('.msg-assistant .md-body');
      const el = nodes.length ? nodes[nodes.length - 1] : null;
      if (el) {
        el.innerHTML = renderMarkdown(last.content);
        scrollAIToBottom();
      } else {
        renderAIMessages();
      }
    });
  }

  function handleChatDone(data, eventId) {
    if (isStaleChatEvent(eventId)) return;
    state.ai.streaming = false;
    if (data.chatId) state.ai.chatId = data.chatId;
    if (data.title) state.ai.title = data.title;
    const last = state.ai.messages[state.ai.messages.length - 1];
    if (last && last.role === 'assistant') {
      if (typeof data.content === 'string' && data.content.length >= last.content.length) {
        last.content = data.content;
      }
      last.streaming = false;
    }
    renderAI();
    sendToSwift('listChats', {});
  }

  function handleChatError(data, envelopeError, eventId) {
    if (isStaleChatEvent(eventId)) return;
    state.ai.streaming = false;
    const text = (data && data.error) || envelopeError || 'Request failed';
    if (data && data.chatId) state.ai.chatId = data.chatId;
    const last = state.ai.messages[state.ai.messages.length - 1];
    if (last && last.role === 'assistant') {
      // Stop the "Generating…" indicator on a partial reply too, not only
      // when the empty placeholder is dropped below.
      last.streaming = false;
      if (!last.content) state.ai.messages.pop();
    }
    state.ai.messages.push({ id: 'err-' + Date.now(), role: 'error', content: text });
    renderAI();
  }

  function handleChatStopped() {
    state.ai.streaming = false;
    const last = state.ai.messages[state.ai.messages.length - 1];
    if (last && last.role === 'assistant') last.streaming = false;
    renderAI();
  }

  function handleChatsList(data) {
    state.chats = Array.isArray(data.chats) ? data.chats : [];
    if (state.historyOpen) renderHistory();
    if (state.paletteOpen) renderPalette();
  }

  function handleChatLoaded(data) {
    state.ai.chatId = data.id;
    state.ai.title = data.title || 'Conversation';
    state.ai.streaming = false;
    state.ai.activeRequestId = null;
    state.ai.messages = Array.isArray(data.messages)
      ? data.messages.map((m) => ({ id: m.id, role: m.role, content: m.content, timestamp: m.timestamp }))
      : [];
    state.historyOpen = false;
    dom.aiHistory.classList.add('hidden');
    state.ai.open = true;
    renderAI();
    scrollAIToBottom();
  }

  function handleChatDeleted(data) {
    state.chats = state.chats.filter((c) => c.id !== data.chatId);
    if (state.ai.chatId === data.chatId) newChat();
    if (state.historyOpen) renderHistory();
  }

  function toggleHistory() {
    state.historyOpen = !state.historyOpen;
    dom.aiHistory.classList.toggle('hidden', !state.historyOpen);
    if (state.historyOpen) {
      renderHistory();
      sendToSwift('listChats', {});
    }
  }

  function renderHistory() {
    if (!state.chats.length) {
      dom.aiHistoryList.innerHTML = '<div class="tree-empty"><span>No saved conversations.</span></div>';
      return;
    }
    const trash = window.LatticeIcons.iconSvg('trash');
    dom.aiHistoryList.innerHTML = state.chats.map((c) => {
      const active = c.id === state.ai.chatId ? ' active' : '';
      const sub = [c.model, relativeTime(c.updatedAt)].filter(Boolean).join(' · ');
      return '<div class="history-item' + active + '">' +
        '<button type="button" class="history-item-main" data-load-chat="' + escapeHtml(c.id) + '">' +
          '<div class="history-item-title">' + escapeHtml(c.title || 'Untitled') + '</div>' +
          '<div class="history-item-sub">' + escapeHtml(sub) + '</div>' +
        '</button>' +
        '<button type="button" class="history-item-delete" data-delete-chat="' + escapeHtml(c.id) + '" title="Delete">' + trash + '</button>' +
      '</div>';
    }).join('');
  }

  // ---------------------------------------------------------------------------
  // 10. Popovers, Context Menu & Dialogs
  // ---------------------------------------------------------------------------
  function closeFoldersPopover() {
    state.foldersOpen = false;
    dom.popoverFolders.classList.add('hidden');
    dom.btnFolder.classList.remove('active');
    dom.fileMenu.classList.add('hidden');
  }

  function toggleFoldersPopover() {
    const next = !state.foldersOpen;
    closeFoldersPopover();
    if (next) {
      state.foldersOpen = true;
      dom.btnFolder.classList.add('active');
      dom.popoverFolders.classList.remove('hidden');
      renderFolders();
    }
  }

  function renderFolders() {
    const folders = [];
    if (state.folderPath) folders.push(state.folderPath);
    for (let i = 0; i < state.recentFolders.length; i++) {
      if (folders.indexOf(state.recentFolders[i]) === -1) folders.push(state.recentFolders[i]);
    }
    if (!folders.length) {
      dom.folderList.innerHTML = '<div class="tree-empty"><span>No recent folders.</span></div>';
      return;
    }
    dom.folderList.innerHTML = folders.map((f) => {
      const active = f === state.folderPath ? ' active' : '';
      return '<button type="button" class="popover-item' + active + '" data-switch-folder="' + escapeHtml(f) + '">' +
        '<div class="popover-item-main">' +
          '<div class="popover-item-title">' + escapeHtml(basename(f)) + '</div>' +
          '<div class="popover-item-sub">' + escapeHtml(f) + '</div>' +
        '</div>' +
      '</button>';
    }).join('');
  }

  function openDialog(config) {
    closeFoldersPopover();
    state.dialogOpen = true;
    state.dialogConfirmCb = config.onConfirm || null;
    dom.dialogTitle.textContent = config.title || '';
    dom.dialogLabel.textContent = config.label || '';
    dom.dialogInput.value = config.value || '';
    dom.dialogField.classList.toggle('hidden', config.showInput === false);
    dom.dialogMessage.textContent = config.message || '';
    dom.dialogMessage.classList.toggle('hidden', !config.message);
    dom.btnDialogConfirm.textContent = config.confirmLabel || 'Confirm';
    dom.backdropDialog.classList.remove('hidden');
    if (config.showInput !== false) {
      setTimeout(() => {
        dom.dialogInput.focus();
        dom.dialogInput.select();
      }, 20);
    }
  }

  function closeDialog() {
    state.dialogOpen = false;
    state.dialogConfirmCb = null;
    dom.backdropDialog.classList.add('hidden');
  }

  function promptNewFile(parentDir) {
    const base = parentDir || state.folderPath;
    if (!base) {
      sendToSwift('openFolder', {});
      return;
    }
    openDialog({
      title: 'New File',
      label: 'File name in ' + basename(base),
      value: 'untitled.txt',
      confirmLabel: 'Create',
      onConfirm: (val) => {
        const clean = val.trim().replace(/^\/+/, '');
        if (!clean) return;
        sendToSwift('createFile', { path: base + '/' + clean, content: '' });
      }
    });
  }

  function promptNewFolder(parentDir) {
    const base = parentDir || state.folderPath;
    if (!base) {
      sendToSwift('openFolder', {});
      return;
    }
    openDialog({
      title: 'New Folder',
      label: 'Folder name in ' + basename(base),
      value: 'new-folder',
      confirmLabel: 'Create',
      onConfirm: (val) => {
        const clean = val.trim().replace(/^\/+/, '');
        if (!clean) return;
        sendToSwift('createFolder', { path: base + '/' + clean });
      }
    });
  }

  function showTreeMenu(x, y, path, isDir) {
    closeFoldersPopover();
    const targetDir = isDir ? path : dirname(path);
    const items = [
      { label: 'New File…', action: () => promptNewFile(targetDir) },
      { label: 'New Folder…', action: () => promptNewFolder(targetDir) },
      { sep: true },
      {
        label: 'Rename…',
        action: () => openDialog({
          title: 'Rename',
          label: 'New name',
          value: basename(path),
          confirmLabel: 'Rename',
          onConfirm: (val) => {
            const name = val.trim();
            if (!name || name === basename(path)) return;
            sendToSwift('renamePath', { path, newPath: dirname(path) + '/' + name });
          }
        })
      },
      { label: 'Copy Relative Path', action: () => copyText(state.treeNodes[path] ? state.treeNodes[path].relativePath : basename(path), 'Copied relative path') },
      { label: 'Copy Path', action: () => copyText(path, 'Copied path') },
      { sep: true },
      {
        label: 'Move to Trash',
        danger: true,
        action: () => openDialog({
          title: 'Move to Trash',
          showInput: false,
          message: 'Move "' + basename(path) + '" to Trash?',
          confirmLabel: 'Move to Trash',
          onConfirm: () => sendToSwift('trashPath', { path })
        })
      }
    ];

    dom.fileMenu.innerHTML = items.map((it, idx) => {
      if (it.sep) return '<div class="context-menu-sep"></div>';
      return '<button type="button" class="context-menu-item' + (it.danger ? ' danger' : '') + '" data-ctx="' + idx + '">' +
        escapeHtml(it.label) +
      '</button>';
    }).join('');

    dom.fileMenu._actions = items;
    dom.fileMenu.style.left = Math.min(x, window.innerWidth - 200) + 'px';
    dom.fileMenu.style.top = Math.min(y, window.innerHeight - 230) + 'px';
    dom.fileMenu.classList.remove('hidden');
  }

  // ---------------------------------------------------------------------------
  // 11. Command Palette (⌘K / ⌘P)
  // ---------------------------------------------------------------------------
  function paletteCommands() {
    const commands = [
      { section: 'Commands', icon: 'files', title: 'Open Folder…', kbd: '⌘O', run: () => sendToSwift('openFolder', {}) },
      { section: 'Commands', icon: 'filePlus', title: 'New File…', kbd: '⌘N', run: () => promptNewFile(state.folderPath) },
      { section: 'Commands', icon: 'files', title: state.sidebarOpen ? 'Hide Files Sidebar' : 'Show Files Sidebar', kbd: '⌘⇧O', run: () => toggleSidebar() },
      { section: 'Commands', icon: 'terminal', title: state.output.open ? 'Hide Output' : 'Show Output', kbd: '⌘J', run: () => toggleOutput() },
      { section: 'Commands', icon: 'play', title: 'Run Command', kbd: '⌘R', run: () => runCommand(state.settings.runCommand || dom.outputCmd.value) },
      { section: 'Commands', icon: 'settings', title: 'Settings…', kbd: '⌘,', run: openSettings },
      {
        section: 'Commands',
        icon: state.settings.theme === 'dark' ? 'sun' : 'moon',
        title: state.settings.theme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme',
        kbd: '',
        run: () => {
          state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
          applyTheme();
          sendToSwift('saveSettings', { theme: state.settings.theme });
        }
      }
    ];
    if (state.settings.aiEnabled) {
      commands.splice(5, 0, { section: 'Commands', icon: 'ai', title: state.ai.open ? 'Hide AI Assistant' : 'Show AI Assistant', kbd: '⌘L', run: toggleAI });
    }
    return commands;
  }

  function openPalette() {
    closeFoldersPopover();
    closeSettings();
    state.paletteOpen = true;
    state.paletteIndex = 0;
    dom.paletteInput.value = '';
    dom.backdropPalette.classList.remove('hidden');
    loadIndex();
    if (state.settings.aiEnabled) sendToSwift('listChats', {});
    renderPalette();
    setTimeout(() => dom.paletteInput.focus(), 10);
  }

  function closePalette() {
    state.paletteOpen = false;
    dom.backdropPalette.classList.add('hidden');
  }

  function renderPalette() {
    const q = dom.paletteInput.value.trim().toLowerCase();
    const items = [];

    for (let i = 0; i < state.indexFiles.length; i++) {
      const f = state.indexFiles[i];
      const rel = f.relativePath || f.name;
      if (!q || rel.toLowerCase().includes(q)) {
        items.push({
          section: 'Files',
          icon: 'fileLines',
          title: f.name,
          sub: rel,
          kbd: '',
          run: () => openFilePath(f.path)
        });
      }
      if (items.length >= 30) break;
    }

    if (state.settings.aiEnabled) {
      let chatCount = 0;
      for (let i = 0; i < state.chats.length; i++) {
        const c = state.chats[i];
        const title = c.title || 'Untitled';
        if (!q || title.toLowerCase().includes(q)) {
          items.push({
            section: 'Chats',
            icon: 'ai',
            title,
            sub: relativeTime(c.updatedAt),
            kbd: '',
            run: () => sendToSwift('loadChat', { chatId: c.id })
          });
          chatCount += 1;
          if (chatCount >= 10) break;
        }
      }
    }

    const cmds = paletteCommands();
    for (let i = 0; i < cmds.length; i++) {
      if (!q || cmds[i].title.toLowerCase().includes(q)) items.push(cmds[i]);
    }

    state.paletteItems = items;
    if (state.paletteIndex >= items.length) state.paletteIndex = 0;

    if (!items.length) {
      dom.paletteResults.innerHTML = '<div class="palette-section">No matches</div>';
      return;
    }

    let html = '';
    let lastSection = '';
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.section !== lastSection) {
        html += '<div class="palette-section">' + escapeHtml(it.section) + '</div>';
        lastSection = it.section;
      }
      html += '<button type="button" class="palette-item' + (i === state.paletteIndex ? ' selected' : '') + '" data-idx="' + i + '">' +
        '<span class="palette-item-icon">' + window.LatticeIcons.iconSvg(it.icon) + '</span>' +
        '<span class="palette-item-text">' +
          '<span class="palette-item-title">' + escapeHtml(it.title) + '</span>' +
          (it.sub ? '<span class="palette-item-sub">' + escapeHtml(it.sub) + '</span>' : '') +
        '</span>' +
        (it.kbd ? '<span class="palette-item-kbd">' + escapeHtml(it.kbd) + '</span>' : '') +
      '</button>';
    }
    dom.paletteResults.innerHTML = html;

    const selected = dom.paletteResults.querySelector('.palette-item.selected');
    if (selected) selected.scrollIntoView({ block: 'nearest' });
  }

  function runPaletteItem(idx) {
    const item = state.paletteItems[idx];
    if (!item) return;
    closePalette();
    item.run();
  }

  // ---------------------------------------------------------------------------
  // 12. Native Menu Actions & Keybindings
  // ---------------------------------------------------------------------------
  function handleMenuAction(data) {
    switch (data.action) {
      case 'openFolder': sendToSwift('openFolder', {}); break;
      case 'newFile': promptNewFile(state.folderPath); break;
      case 'openSettings': openSettings(); break;
      case 'toggleFiles': toggleSidebar(); break;
      case 'toggleOutput': toggleOutput(); break;
      case 'toggleAI': toggleAI(); break;
      case 'commandPalette': openPalette(); break;
      case 'saveFile': saveOpenFile(); break;
      case 'runApp':
        if (state.output.running) stopCommand();
        else runCommand(state.settings.runCommand || dom.outputCmd.value);
        break;
      default: break;
    }
  }

  function handleKeyDown(e) {
    const meta = e.metaKey;
    const shift = e.shiftKey;
    const ctrl = e.ctrlKey;
    const key = e.key.toLowerCase();

    if (e.key === 'Escape') {
      if (state.dialogOpen) { closeDialog(); e.preventDefault(); return; }
      if (state.paletteOpen) { closePalette(); e.preventDefault(); return; }
      if (state.settingsOpen) { closeSettings(); e.preventDefault(); return; }
      closeFoldersPopover();
      return;
    }

    if (state.paletteOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (state.paletteItems.length) {
          state.paletteIndex = (state.paletteIndex + 1) % state.paletteItems.length;
          renderPalette();
        }
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (state.paletteItems.length) {
          state.paletteIndex = (state.paletteIndex - 1 + state.paletteItems.length) % state.paletteItems.length;
          renderPalette();
        }
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        runPaletteItem(state.paletteIndex);
        return;
      }
    }

    if (meta && !shift && (key === 'k' || key === 'p')) {
      e.preventDefault();
      if (state.paletteOpen) closePalette();
      else openPalette();
      return;
    }
    if (meta && shift && key === 'o') {
      e.preventDefault();
      toggleSidebar();
      return;
    }
    if (meta && !shift && key === 'o') {
      e.preventDefault();
      sendToSwift('openFolder', {});
      return;
    }
    if ((meta && !shift && key === 'j') || (ctrl && e.key === '`')) {
      e.preventDefault();
      toggleOutput();
      return;
    }
    if (meta && shift && key === 'n') {
      e.preventDefault();
      if (state.settings.aiEnabled) {
        state.ai.open = true;
        newChat();
      }
      return;
    }
    if (meta && !shift && key === 'n') {
      e.preventDefault();
      promptNewFile(state.folderPath);
      return;
    }
    if (meta && key === ',') {
      e.preventDefault();
      if (state.settingsOpen) closeSettings();
      else openSettings();
      return;
    }
    if (meta && !shift && key === 's') {
      e.preventDefault();
      saveOpenFile();
      return;
    }
    if (meta && !shift && key === 'l') {
      e.preventDefault();
      toggleAI();
      return;
    }
    if (meta && shift && key === 'l') {
      e.preventDefault();
      if (state.settings.aiEnabled) {
        state.ai.open = true;
        newChat();
      }
      return;
    }
    if (meta && !shift && key === 'r') {
      e.preventDefault();
      if (state.output.running) stopCommand();
      else runCommand(state.settings.runCommand || dom.outputCmd.value);
      return;
    }
    if (meta && (e.key === '=' || e.key === '+')) {
      e.preventDefault();
      adjustFontSize(1);
      return;
    }
    if (meta && e.key === '-') {
      e.preventDefault();
      adjustFontSize(-1);
      return;
    }
    if (meta && e.key === '0') {
      e.preventDefault();
      adjustFontSize(0);
    }
  }

  // ---------------------------------------------------------------------------
  // 13. Resizers & Event Binding
  // ---------------------------------------------------------------------------
  function initResizers() {
    let dragSidebar = false;
    let dragOutput = false;

    dom.sidebarResizer.addEventListener('mousedown', (e) => {
      e.preventDefault();
      dragSidebar = true;
      dom.sidebarResizer.classList.add('dragging');
    });

    dom.outputResizer.addEventListener('mousedown', (e) => {
      e.preventDefault();
      dragOutput = true;
      dom.outputResizer.classList.add('dragging');
    });

    window.addEventListener('mousemove', (e) => {
      if (dragSidebar) {
        const w = Math.min(460, Math.max(170, e.clientX));
        dom.sidebar.style.width = w + 'px';
        dom.sidebar.style.flexBasis = w + 'px';
      }
      if (dragOutput) {
        const h = Math.min(window.innerHeight * 0.65, Math.max(110, window.innerHeight - 36 - e.clientY));
        dom.outputDrawer.style.height = h + 'px';
      }
    });

    window.addEventListener('mouseup', () => {
      if (dragSidebar) {
        dragSidebar = false;
        dom.sidebarResizer.classList.remove('dragging');
      }
      if (dragOutput) {
        dragOutput = false;
        dom.outputResizer.classList.remove('dragging');
      }
    });
  }

  function bindEvents() {
    document.addEventListener('keydown', handleKeyDown);

    document.addEventListener('click', (e) => {
      if (state.foldersOpen && !dom.popoverFolders.contains(e.target) && !dom.btnFolder.contains(e.target)) {
        closeFoldersPopover();
      }
      if (!dom.fileMenu.classList.contains('hidden') && !dom.fileMenu.contains(e.target)) {
        dom.fileMenu.classList.add('hidden');
      }
    });

    dom.titlebar.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      if (e.target.closest('button')) return;
      sendToSwift('startWindowDrag', {});
    });

    // Titlebar
    dom.btnFiles.addEventListener('click', () => toggleSidebar());
    dom.btnPalette.addEventListener('click', openPalette);
    dom.btnFolder.addEventListener('click', toggleFoldersPopover);
    dom.btnAi.addEventListener('click', toggleAI);
    dom.btnOutput.addEventListener('click', () => toggleOutput());
    dom.btnSettings.addEventListener('click', openSettings);

    // Sidebar
    dom.tabFiles.addEventListener('click', () => setSidebarTab('files'));
    dom.tabSearch.addEventListener('click', () => setSidebarTab('search'));
    dom.btnNewFile.addEventListener('click', () => promptNewFile(state.folderPath));
    dom.btnNewFolder.addEventListener('click', () => promptNewFolder(state.folderPath));

    dom.filterInput.addEventListener('input', () => {
      state.filterQuery = dom.filterInput.value;
      dom.filterClear.classList.toggle('hidden', !state.filterQuery);
      clearTimeout(filterTimer);
      filterTimer = setTimeout(() => {
        if (state.sidebarTab === 'search') runContentSearch(state.filterQuery.trim());
        else renderTree();
      }, 140);
    });
    dom.filterClear.addEventListener('click', () => {
      state.filterQuery = '';
      dom.filterInput.value = '';
      dom.filterClear.classList.add('hidden');
      clearTimeout(filterTimer);
      renderTree();
    });

    dom.fileTree.addEventListener('click', (e) => {
      if (e.target.closest('[data-open-folder]')) {
        sendToSwift('openFolder', {});
        return;
      }
      const hit = e.target.closest('[data-open-path]');
      if (hit) {
        const line = hit.getAttribute('data-line');
        openFilePath(hit.getAttribute('data-open-path'), line ? Number(line) : null);
        return;
      }
      const row = e.target.closest('.tree-row');
      if (row) activateTreeRow(row.getAttribute('data-path'));
    });

    dom.fileTree.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const row = e.target.closest('.tree-row');
      if (row) {
        showTreeMenu(e.clientX, e.clientY, row.getAttribute('data-path'), row.getAttribute('data-dir') === '1');
      } else if (state.folderPath) {
        showTreeMenu(e.clientX, e.clientY, state.folderPath, true);
      }
    });

    dom.fileMenu.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-ctx]');
      if (!btn) return;
      const item = dom.fileMenu._actions && dom.fileMenu._actions[Number(btn.getAttribute('data-ctx'))];
      dom.fileMenu.classList.add('hidden');
      if (item && item.action) item.action();
    });

    // Editor
    dom.btnEmptyOpen.addEventListener('click', () => sendToSwift('openFolder', {}));
    dom.btnSave.addEventListener('click', saveOpenFile);
    dom.btnCloseFile.addEventListener('click', closeFile);
    dom.btnPreview.addEventListener('click', () => {
      if (!state.openFile || !state.openFile.isMarkdown) return;
      state.openFile.previewMd = !state.openFile.previewMd;
      renderEditor();
    });
    dom.btnAsk.addEventListener('click', () => {
      if (!state.openFile) return;
      state.ai.attach = true;
      if (!state.ai.open) toggleAI();
      renderAI();
      setTimeout(() => dom.aiInput.focus(), 40);
    });

    dom.editorTextarea.addEventListener('input', () => {
      if (!state.openFile) return;
      state.openFile.content = dom.editorTextarea.value;
      scheduleGutter();
      scheduleHighlight();
      dom.editorDirty.classList.toggle('hidden', state.openFile.content === state.openFile.savedContent);
    });
    dom.editorTextarea.addEventListener('scroll', () => {
      dom.editorGutter.scrollTop = dom.editorTextarea.scrollTop;
      syncHighlightScroll();
    });
    dom.editorTextarea.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      e.preventDefault();
      const ta = dom.editorTextarea;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;
      ta.value = ta.value.slice(0, start) + '  ' + ta.value.slice(end);
      ta.selectionStart = ta.selectionEnd = start + 2;
      if (state.openFile) {
        state.openFile.content = ta.value;
        scheduleGutter();
        scheduleHighlight();
        dom.editorDirty.classList.toggle('hidden', state.openFile.content === state.openFile.savedContent);
      }
    });

    // Output
    dom.outputCmd.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        runCommand(dom.outputCmd.value);
      }
    });
    dom.btnOutputRun.addEventListener('click', () => runCommand(dom.outputCmd.value));
    dom.btnOutputStop.addEventListener('click', stopCommand);
    dom.btnOutputClear.addEventListener('click', () => {
      state.output.lines = [];
      state.output.exitCode = null;
      renderOutputStatus();
      renderOutputLog();
    });
    dom.btnOutputClose.addEventListener('click', () => toggleOutput(false));

    // AI panel
    dom.btnAiClose.addEventListener('click', () => {
      state.ai.open = false;
      renderAI();
    });
    dom.btnAiNew.addEventListener('click', newChat);
    dom.btnAiHistory.addEventListener('click', toggleHistory);
    dom.btnAiHistoryClose.addEventListener('click', toggleHistory);
    dom.btnAttachFile.addEventListener('click', () => {
      state.ai.attach = !state.ai.attach;
      renderAI();
    });
    dom.aiInput.addEventListener('input', () => {
      autoGrow(dom.aiInput);
      dom.btnAiSend.disabled = !dom.aiInput.value.trim() || state.ai.streaming;
    });
    dom.aiInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendPrompt(dom.aiInput.value);
      }
    });
    dom.btnAiSend.addEventListener('click', () => sendPrompt(dom.aiInput.value));
    dom.btnAiStop.addEventListener('click', () => {
      sendToSwift('stopChat', state.ai.chatId ? { chatId: state.ai.chatId } : {});
    });

    dom.aiMessages.addEventListener('click', (e) => {
      const copyBtn = e.target.closest('[data-copy-code]');
      if (copyBtn) {
        const block = copyBtn.closest('.md-code-block');
        const codeEl = block && block.querySelector('pre code');
        if (codeEl) {
          copyText(codeEl.textContent, 'Copied code');
          const label = copyBtn.querySelector('span');
          if (label) {
            label.textContent = 'Copied';
            setTimeout(() => { label.textContent = 'Copy'; }, 1200);
          }
        }
        return;
      }
      if (e.target.closest('[data-retry-chat]')) {
        if (state.ai.lastPrompt) sendPrompt(state.ai.lastPrompt);
        return;
      }
      if (e.target.closest('[data-open-settings]')) openSettings();
    });

    dom.aiHistoryList.addEventListener('click', (e) => {
      const del = e.target.closest('[data-delete-chat]');
      if (del) {
        sendToSwift('deleteChat', { chatId: del.getAttribute('data-delete-chat') });
        return;
      }
      const item = e.target.closest('[data-load-chat]');
      if (item) sendToSwift('loadChat', { chatId: item.getAttribute('data-load-chat') });
    });

    // Folder popover
    dom.btnOpenFolder.addEventListener('click', () => {
      closeFoldersPopover();
      sendToSwift('openFolder', {});
    });
    dom.folderList.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-switch-folder]');
      if (!btn) return;
      closeFoldersPopover();
      sendToSwift('openFolder', { path: btn.getAttribute('data-switch-folder') });
    });

    // Palette
    dom.backdropPalette.addEventListener('click', (e) => {
      if (e.target === dom.backdropPalette) closePalette();
    });
    dom.paletteInput.addEventListener('input', () => {
      state.paletteIndex = 0;
      renderPalette();
    });
    dom.paletteResults.addEventListener('click', (e) => {
      const item = e.target.closest('[data-idx]');
      if (item) runPaletteItem(Number(item.getAttribute('data-idx')));
    });

    // Settings
    dom.backdropSettings.addEventListener('click', (e) => {
      if (e.target === dom.backdropSettings) closeSettings();
    });
    dom.btnSettingsClose.addEventListener('click', closeSettings);
    dom.btnSettingsCancel.addEventListener('click', closeSettings);
    dom.btnSettingsSave.addEventListener('click', () => saveSettings());
    dom.switchAi.addEventListener('click', () => {
      const on = !dom.switchAi.classList.contains('on');
      dom.switchAi.classList.toggle('on', on);
      dom.switchAi.setAttribute('aria-checked', on ? 'true' : 'false');
      dom.aiSettings.classList.toggle('hidden', !on);
    });
    dom.settingProvider.addEventListener('change', onProviderChange);
    dom.btnFetchModels.addEventListener('click', fetchModels);
    dom.btnKeyVis.addEventListener('click', () => {
      const hidden = dom.settingApiKey.type === 'password';
      dom.settingApiKey.type = hidden ? 'text' : 'password';
      dom.btnKeyVis.textContent = hidden ? 'Hide' : 'Show';
    });
    dom.themeDark.addEventListener('click', () => {
      dom.themeDark.classList.add('active');
      dom.themeLight.classList.remove('active');
    });
    dom.themeLight.addEventListener('click', () => {
      dom.themeLight.classList.add('active');
      dom.themeDark.classList.remove('active');
    });
    dom.settingFontSize.addEventListener('input', () => {
      dom.settingFontSizeVal.textContent = dom.settingFontSize.value + 'px';
    });
    dom.btnResetFont.addEventListener('click', () => {
      dom.settingFontSize.value = '13';
      dom.settingFontSizeVal.textContent = '13px';
    });

    // Dialog
    dom.backdropDialog.addEventListener('click', (e) => {
      if (e.target === dom.backdropDialog) closeDialog();
    });
    dom.btnDialogClose.addEventListener('click', closeDialog);
    dom.btnDialogCancel.addEventListener('click', closeDialog);
    dom.btnDialogConfirm.addEventListener('click', () => {
      const cb = state.dialogConfirmCb;
      const val = dom.dialogInput.value;
      closeDialog();
      if (typeof cb === 'function') cb(val);
    });
    dom.dialogInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        dom.btnDialogConfirm.click();
      }
    });
  }

  // ---------------------------------------------------------------------------
  // 14. Boot
  // ---------------------------------------------------------------------------
  function init() {
    if (window.LatticeIcons) window.LatticeIcons.hydrateIcons(document);
    fillProviderSelect();
    applyTheme();
    renderEditor();
    renderAI();
    renderTree();
    renderOutputStatus();
    initResizers();
    bindEvents();
    sendToSwift('appReady', {});
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
