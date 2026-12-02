/* Optimize — Zero-dependency vanilla JS frontend aligned with CONTRACT.md */
(function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // 1. State
  // ---------------------------------------------------------------------------
  const state = {
    settings: {
      apiBaseUrl: 'http://localhost:11434/v1',
      apiKey: '',
      model: 'llama3.2',
      theme: 'dark',
      fontSize: 13,
      lastFolder: '',
      recentFolders: [],
      runCommand: ''
    },
    folderPath: '',
    folderName: 'Optimize',
    recentFolders: [],

    sidebarOpen: true,
    sidebarTab: 'files', // 'files' | 'search'
    filterQuery: '',
    treeNodes: {}, // path -> { name, path, relativePath, isDirectory, size, loaded, expanded, children }
    rootChildren: [],
    selectedTreePath: '',
    searchResults: { files: [], matches: [], query: '', truncated: false },
    paletteFiles: [], // cached file paths for Cmd+K

    openFile: null, // { path, relativePath, name, content, savedContent, isBinary, truncated, previewMd }
    editorVisible: false,

    chats: [],
    activeChatId: null,
    activeChatTitle: '',
    messages: [], // [{ id, role, content, timestamp, error?, streaming? }]
    isChatStreaming: false,
    lastUserMessage: '',
    attachActiveFile: false,

    outputOpen: false,
    isCommandRunning: false,
    activeRunId: null,
    outputLines: [], // [{ stream, text }]
    lastExitCode: null,
    lastDurationMs: null,

    paletteOpen: false,
    paletteIndex: 0,
    paletteItems: [],
    settingsOpen: false,
    historyOpen: false,
    foldersPopoverOpen: false,
    dialogOpen: false,
    dialogConfirmCb: null
  };

  let reqCounter = 0;
  const pendingRequests = new Map();
  let searchDebounce = null;
  let toastTimer = null;

  // ---------------------------------------------------------------------------
  // 2. DOM Helpers
  // ---------------------------------------------------------------------------
  const $ = (id) => document.getElementById(id);

  const dom = {
    titlebar: $('titlebar'),
    btnHistory: $('btn-history'),
    btnPalette: $('btn-palette'),
    btnNewChat: $('btn-new-chat'),
    btnFolderSwitcher: $('btn-folder-switcher'),
    titlebarFolderName: $('titlebar-folder-name'),
    btnToggleFiles: $('btn-toggle-files'),
    btnToggleOutput: $('btn-toggle-output'),
    btnSettings: $('btn-settings'),

    sidebar: $('sidebar'),
    sidebarResizer: $('sidebar-resizer'),
    tabFiles: $('tab-files'),
    tabSearch: $('tab-search'),
    btnNewFile: $('btn-new-file'),
    btnNewFolder: $('btn-new-folder'),
    btnRefreshTree: $('btn-refresh-tree'),
    btnCloseSidebar: $('btn-close-sidebar'),
    sidebarFilterInput: $('sidebar-filter-input'),
    sidebarFilterClear: $('sidebar-filter-clear'),
    fileTree: $('file-tree'),

    chatPane: $('chat-pane'),
    chatPaneTitle: $('chat-pane-title'),
    btnToggleEditorSplit: $('btn-toggle-editor-split'),
    chatScroll: $('chat-scroll'),
    chatIdle: $('chat-idle'),
    idleFolderLabel: $('idle-folder-label'),
    idleShortcutHint: $('idle-shortcut-hint'),
    idleInput: $('idle-input'),
    idleDiagnostic: $('idle-diagnostic'),
    idleDiagnosticActions: $('idle-diagnostic-actions'),
    btnIdleRetry: $('btn-idle-retry'),
    chatMessages: $('chat-messages'),
    composerDock: $('composer-dock'),
    composerInput: $('composer-input'),
    btnAttachActiveFile: $('btn-attach-active-file'),
    attachFileLabel: $('attach-file-label'),
    btnStopChat: $('btn-stop-chat'),
    btnSendChat: $('btn-send-chat'),

    editorPane: $('editor-pane'),
    editorDirtyDot: $('editor-dirty-dot'),
    editorFilePath: $('editor-file-path'),
    btnMdPreview: $('btn-md-preview'),
    btnEditorAsk: $('btn-editor-ask'),
    btnEditorSave: $('btn-editor-save'),
    btnEditorCopyPath: $('btn-editor-copy-path'),
    btnEditorClose: $('btn-editor-close'),
    editorGutter: $('editor-gutter'),
    editorTextarea: $('editor-textarea'),
    editorPreview: $('editor-preview'),

    outputDrawer: $('output-drawer'),
    outputResizer: $('output-resizer'),
    outputCmdInput: $('output-cmd-input'),
    outputStatus: $('output-status'),
    btnDrawerRun: $('btn-drawer-run'),
    btnDrawerStop: $('btn-drawer-stop'),
    btnDrawerToChat: $('btn-drawer-to-chat'),
    btnDrawerClear: $('btn-drawer-clear'),
    btnDrawerClose: $('btn-drawer-close'),
    outputLog: $('output-log'),

    btnFooterRun: $('btn-footer-run'),
    footerRunIcon: $('footer-run-icon'),
    footerRunLabel: $('footer-run-label'),
    footerStatusMsg: $('footer-status-msg'),
    btnFooterModel: $('btn-footer-model'),
    footerModelLabel: $('footer-model-label'),

    popoverHistory: $('popover-history'),
    btnCloseHistory: $('btn-close-history'),
    historyList: $('history-list'),

    popoverFolders: $('popover-folders'),
    btnPopoverOpenFolder: $('btn-popover-open-folder'),
    folderList: $('folder-list'),

    backdropPalette: $('backdrop-palette'),
    paletteInput: $('palette-input'),
    paletteResults: $('palette-results'),

    backdropSettings: $('backdrop-settings'),
    btnCloseSettings: $('btn-close-settings'),
    settingBaseUrl: $('setting-base-url'),
    settingModel: $('setting-model'),
    settingApiKey: $('setting-api-key'),
    btnToggleKeyVis: $('btn-toggle-key-vis'),
    settingRunCmd: $('setting-run-cmd'),
    themeBtnDark: $('theme-btn-dark'),
    themeBtnLight: $('theme-btn-light'),
    settingFontSize: $('setting-font-size'),
    settingFontSizeVal: $('setting-font-size-val'),
    btnResetFontSize: $('btn-reset-font-size'),
    btnCancelSettings: $('btn-cancel-settings'),
    btnSaveSettings: $('btn-save-settings'),

    backdropDialog: $('backdrop-dialog'),
    dialogTitle: $('dialog-title'),
    dialogLabel: $('dialog-label'),
    dialogInput: $('dialog-input'),
    dialogMessage: $('dialog-message'),
    btnDialogClose: $('btn-dialog-close'),
    btnDialogCancel: $('btn-dialog-cancel'),
    btnDialogConfirm: $('btn-dialog-confirm'),

    fileContextMenu: $('file-context-menu'),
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
      window.webkit.messageHandlers.optimize
    );
  }

  function sendToSwift(type, payload, onReply) {
    const id = nextRequestId();
    if (typeof onReply === 'function') {
      pendingRequests.set(id, onReply);
    }
    if (hasNativeBridge()) {
      window.webkit.messageHandlers.optimize.postMessage({
        id,
        type,
        payload: payload || {}
      });
    } else {
      // Graceful browser fallback when previewing UI outside WKWebView
      if (type !== 'startWindowDrag' && type !== 'appReady') {
        showToast('Native Swift bridge unavailable in browser preview', true);
      }
      pendingRequests.delete(id);
    }
    return id;
  }

  // Must be defined synchronously BEFORE posting appReady (CONTRACT.md §1.2)
  window.optimizeReceive = function (msg) {
    if (!msg || typeof msg !== 'object') return;
    const { id, type, ok, payload, error } = msg;
    const data = payload && typeof payload === 'object' ? payload : {};

    if (id && pendingRequests.has(id)) {
      const cb = pendingRequests.get(id);
      // Keep handler for multi-event streams (command* / chat*) until terminal event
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
        handleSettingsReceived(data);
        break;
      case 'folderOpened':
        handleFolderOpened(data);
        break;
      case 'treeList':
        handleTreeList(data);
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
        handleCommandStopped(data);
        break;
      case 'chatStarted':
        handleChatStarted(data);
        break;
      case 'chatDelta':
        handleChatDelta(data);
        break;
      case 'chatDone':
        handleChatDone(data);
        break;
      case 'chatError':
        handleChatError(data, error);
        break;
      case 'chatStopped':
        handleChatStopped(data);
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
  // 4. Utilities & Markdown Renderer (Zero Dependencies)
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
    toastTimer = setTimeout(() => {
      dom.toast.classList.remove('visible');
    }, 2800);
  }

  function setFooterStatus(text) {
    dom.footerStatusMsg.textContent = text || '';
  }

  function copyText(text, toastLabel) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => {
        showToast(toastLabel || 'Copied to clipboard');
      }).catch(() => fallbackCopy(text, toastLabel));
    } else {
      fallbackCopy(text, toastLabel);
    }
  }

  function fallbackCopy(text, toastLabel) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast(toastLabel || 'Copied to clipboard');
    } catch (_) {
      showToast('Copy failed', true);
    }
    document.body.removeChild(ta);
  }

  function autoResizeTextarea(el) {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 180) + 'px';
  }

  function formatInlineMarkdown(escapedText) {
    const codeSpans = [];
    let s = escapedText.replace(/`([^`\n]+)`/g, (_, code) => {
      const idx = codeSpans.length;
      codeSpans.push('<code class="inline-code">' + code + '</code>');
      return '\x00CODE' + idx + '\x00';
    });

    // Links [label](https://...)
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    // Bold **text** or __text__
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    // Strikethrough ~~text~~
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    // Italic *text*
    s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');

    s = s.replace(/\x00CODE(\d+)\x00/g, (_, idx) => codeSpans[Number(idx)] || '');
    return s;
  }

  function renderMarkdown(raw) {
    if (!raw) return '';
    const text = String(raw).replace(/\r\n/g, '\n');
    const lines = text.split('\n');
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      // Fenced code blocks ```lang
      const fenceMatch = line.match(/^\s*```([a-zA-Z0-9_+-]*)\s*$/);
      if (fenceMatch) {
        const lang = fenceMatch[1] || 'text';
        const codeLines = [];
        i += 1;
        while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
          codeLines.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) i += 1; // consume closing ```
        const codeRaw = codeLines.join('\n');
        const copyIcon = window.OptimizeIcons ? window.OptimizeIcons.iconSvg('copy') : '';
        out.push(
          '<div class="md-code-block">' +
            '<div class="md-code-header">' +
              '<span>' + escapeHtml(lang) + '</span>' +
              '<button type="button" class="md-code-copy" data-copy-code="1">' + copyIcon + '<span>Copy</span></button>' +
            '</div>' +
            '<pre><code>' + escapeHtml(codeRaw) + '</code></pre>' +
          '</div>'
        );
        continue;
      }

      // Blank line
      if (/^\s*$/.test(line)) {
        i += 1;
        continue;
      }

      // Horizontal rule
      if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
        out.push('<hr>');
        i += 1;
        continue;
      }

      // Headings
      const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
      if (headingMatch) {
        const lvl = headingMatch[1].length;
        out.push('<h' + lvl + '>' + formatInlineMarkdown(escapeHtml(headingMatch[2])) + '</h' + lvl + '>');
        i += 1;
        continue;
      }

      // Blockquote
      if (/^\s*>\s?/.test(line)) {
        const bqLines = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          bqLines.push(lines[i].replace(/^\s*>\s?/, ''));
          i += 1;
        }
        out.push('<blockquote>' + formatInlineMarkdown(escapeHtml(bqLines.join('\n'))).replace(/\n/g, '<br>') + '</blockquote>');
        continue;
      }

      // Simple Markdown table
      if (
        line.includes('|') &&
        i + 1 < lines.length &&
        /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
      ) {
        const splitRow = (r) => r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
        const headers = splitRow(line);
        i += 2; // skip header & separator
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && !/^\s*$/.test(lines[i])) {
          rows.push(splitRow(lines[i]));
          i += 1;
        }
        let tbl = '<table><thead><tr>' +
          headers.map((h) => '<th>' + formatInlineMarkdown(escapeHtml(h)) + '</th>').join('') +
          '</tr></thead><tbody>';
        for (let r = 0; r < rows.length; r++) {
          tbl += '<tr>' + rows[r].map((c) => '<td>' + formatInlineMarkdown(escapeHtml(c)) + '</td>').join('') + '</tr>';
        }
        tbl += '</tbody></table>';
        out.push(tbl);
        continue;
      }

      // Unordered list
      if (/^\s*[-*+]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          items.push('<li>' + formatInlineMarkdown(escapeHtml(lines[i].replace(/^\s*[-*+]\s+/, ''))) + '</li>');
          i += 1;
        }
        out.push('<ul>' + items.join('') + '</ul>');
        continue;
      }

      // Ordered list
      if (/^\s*\d+\.\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push('<li>' + formatInlineMarkdown(escapeHtml(lines[i].replace(/^\s*\d+\.\s+/, ''))) + '</li>');
          i += 1;
        }
        out.push('<ol>' + items.join('') + '</ol>');
        continue;
      }

      // Paragraph
      const paraLines = [];
      while (
        i < lines.length &&
        !/^\s*$/.test(lines[i]) &&
        !/^\s*```/.test(lines[i]) &&
        !/^(#{1,4})\s+/.test(lines[i]) &&
        !/^\s*>\s?/.test(lines[i]) &&
        !/^\s*[-*+]\s+/.test(lines[i]) &&
        !/^\s*\d+\.\s+/.test(lines[i])
      ) {
        paraLines.push(lines[i]);
        i += 1;
      }
      out.push('<p>' + formatInlineMarkdown(escapeHtml(paraLines.join('\n'))).replace(/\n/g, '<br>') + '</p>');
    }

    return out.join('');
  }

  function formatRelativeTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
    if (diffSec < 60) return 'just now';
    if (diffSec < 3600) return Math.floor(diffSec / 60) + 'm ago';
    if (diffSec < 86400) return Math.floor(diffSec / 3600) + 'h ago';
    return Math.floor(diffSec / 86400) + 'd ago';
  }

  function dirname(p) {
    if (!p) return '';
    const idx = p.lastIndexOf('/');
    if (idx <= 0) return p;
    return p.slice(0, idx);
  }

  function basename(p) {
    if (!p) return '';
    const parts = p.split('/').filter(Boolean);
    return parts.length ? parts[parts.length - 1] : p;
  }

  // ---------------------------------------------------------------------------
  // 5. Settings & Theme
  // ---------------------------------------------------------------------------
  function applyThemeAndFont(settings) {
    const theme = settings.theme === 'light' ? 'light' : 'dark';
    const fontSize = Math.min(20, Math.max(11, Number(settings.fontSize) || 13));
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.style.setProperty('--font-size', fontSize + 'px');

    dom.themeBtnDark.classList.toggle('active', theme === 'dark');
    dom.themeBtnLight.classList.toggle('active', theme === 'light');
    dom.settingFontSize.value = String(fontSize);
    dom.settingFontSizeVal.textContent = fontSize + 'px';

    dom.footerModelLabel.textContent = settings.model || 'Configure model';
    if (settings.runCommand && !dom.outputCmdInput.value) {
      dom.outputCmdInput.value = settings.runCommand;
    }
    updateFooterRunLabel();
  }

  function handleSettingsReceived(data) {
    state.settings = Object.assign({}, state.settings, data);
    if (Array.isArray(data.recentFolders)) {
      state.recentFolders = data.recentFolders;
    }
    applyThemeAndFont(state.settings);
    if (state.settingsOpen) {
      populateSettingsModal();
    }
  }

  function populateSettingsModal() {
    dom.settingBaseUrl.value = state.settings.apiBaseUrl || 'http://localhost:11434/v1';
    dom.settingModel.value = state.settings.model || '';
    dom.settingApiKey.value = state.settings.apiKey || '';
    dom.settingRunCmd.value = state.settings.runCommand || '';
    applyThemeAndFont(state.settings);
  }

  function openSettingsModal() {
    closePopovers();
    closePalette();
    state.settingsOpen = true;
    populateSettingsModal();
    dom.backdropSettings.classList.remove('hidden');
    dom.settingBaseUrl.focus();
  }

  function closeSettingsModal() {
    state.settingsOpen = false;
    dom.backdropSettings.classList.add('hidden');
  }

  function saveSettingsFromModal() {
    const theme = dom.themeBtnLight.classList.contains('active') ? 'light' : 'dark';
    const fontSize = Math.min(20, Math.max(11, parseInt(dom.settingFontSize.value, 10) || 13));
    const payload = {
      apiBaseUrl: dom.settingBaseUrl.value.trim() || 'http://localhost:11434/v1',
      model: dom.settingModel.value.trim() || 'llama3.2',
      apiKey: dom.settingApiKey.value,
      runCommand: dom.settingRunCmd.value.trim(),
      theme,
      fontSize
    };
    state.settings = Object.assign({}, state.settings, payload);
    applyThemeAndFont(state.settings);
    if (payload.runCommand) {
      dom.outputCmdInput.value = payload.runCommand;
    }
    sendToSwift('saveSettings', payload);
    closeSettingsModal();
    showToast('Settings saved');
  }

  function adjustFontSize(delta) {
    const next = delta === 0
      ? 13
      : Math.min(20, Math.max(11, (Number(state.settings.fontSize) || 13) + delta));
    state.settings.fontSize = next;
    applyThemeAndFont(state.settings);
    sendToSwift('saveSettings', { fontSize: next });
    setFooterStatus('Text size ' + next + 'px');
    setTimeout(() => setFooterStatus(''), 1500);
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
    if (Array.isArray(data.recentFolders)) {
      state.recentFolders = data.recentFolders;
    }
    state.treeNodes = {};
    state.rootChildren = [];
    state.paletteFiles = [];
    state.selectedTreePath = '';

    dom.titlebarFolderName.textContent = state.folderName;
    dom.idleFolderLabel.textContent = state.folderName;
    dom.idleShortcutHint.textContent = '⌘O';

    // Load root directory & file index for Cmd+K
    sendToSwift('listTree', { path: state.folderPath, depth: 1 });
    refreshPaletteFilesIndex();
    renderFileTree();
  }

  function refreshPaletteFilesIndex() {
    if (!state.folderPath) return;
    sendToSwift('searchFiles', {
      query: '',
      path: state.folderPath,
      mode: 'filename',
      maxResults: 200
    });
  }

  function handleTreeList(data) {
    const dirPath = data.path || state.folderPath;
    const entries = Array.isArray(data.entries) ? data.entries : [];

    if (data.rootPath && !state.folderPath) {
      state.folderPath = data.rootPath;
      state.folderName = basename(data.rootPath);
      dom.titlebarFolderName.textContent = state.folderName;
      dom.idleFolderLabel.textContent = state.folderName;
    }

    function ingestEntries(list) {
      const childPaths = [];
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        const existing = state.treeNodes[e.path];
        const nested = Array.isArray(e.children) && e.children.length > 0 ? ingestEntries(e.children) : null;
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

    const childPaths = ingestEntries(entries);

    if (dirPath === state.folderPath) {
      state.rootChildren = childPaths;
    } else if (state.treeNodes[dirPath]) {
      state.treeNodes[dirPath].children = childPaths;
      state.treeNodes[dirPath].loaded = true;
      state.treeNodes[dirPath].expanded = true;
    }

    renderFileTree();
  }

  function toggleSidebar(forceState) {
    state.sidebarOpen = typeof forceState === 'boolean' ? forceState : !state.sidebarOpen;
    dom.sidebar.classList.toggle('collapsed', !state.sidebarOpen);
    dom.btnToggleFiles.classList.toggle('active', state.sidebarOpen);
  }

  function setSidebarTab(tab) {
    state.sidebarTab = tab;
    dom.tabFiles.classList.toggle('active', tab === 'files');
    dom.tabSearch.classList.toggle('active', tab === 'search');
    dom.sidebarFilterInput.placeholder = tab === 'files' ? 'Filter files…' : 'Search text in workspace…';
    if (tab === 'search' && state.filterQuery.trim()) {
      runSidebarContentSearch(state.filterQuery.trim());
    } else {
      renderFileTree();
    }
  }

  function runSidebarContentSearch(query) {
    if (!state.folderPath || !query) {
      state.searchResults = { files: [], matches: [], query: '', truncated: false };
      renderFileTree();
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

  function handleSearchResults(data) {
    if (data.query === '' && Array.isArray(data.files)) {
      state.paletteFiles = data.files;
      if (state.paletteOpen) renderPalette();
      return;
    }
    state.searchResults = {
      query: data.query || '',
      files: Array.isArray(data.files) ? data.files : [],
      matches: Array.isArray(data.matches) ? data.matches : [],
      truncated: Boolean(data.truncated)
    };
    if (state.sidebarTab === 'search') {
      renderSearchResults();
    }
  }

  function renderSearchResults() {
    const q = state.filterQuery.trim();
    if (!state.folderPath) {
      renderNoFolderEmptyState();
      return;
    }
    if (!q) {
      dom.fileTree.innerHTML = '<div class="tree-empty"><span>Type to search across workspace files.</span></div>';
      return;
    }
    const { files, matches } = state.searchResults;
    if (!files.length && !matches.length) {
      dom.fileTree.innerHTML = '<div class="tree-empty"><span>No matches for "' + escapeHtml(q) + '".</span></div>';
      return;
    }

    const grouped = new Map();
    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
      if (!grouped.has(m.path)) {
        grouped.set(m.path, { relativePath: m.relativePath || m.path, items: [] });
      }
      grouped.get(m.path).items.push(m);
    }

    let html = '';
    grouped.forEach((group, filePath) => {
      html += '<div class="search-match-group">';
      html += '<div class="search-match-file" data-open-path="' + escapeHtml(filePath) + '">' +
        '<span class="tree-name">' + escapeHtml(group.relativePath) + '</span>' +
        '<span class="search-match-count">' + group.items.length + '</span>' +
      '</div>';
      for (let j = 0; j < group.items.length; j++) {
        const m = group.items[j];
        html += '<div class="search-match-line" data-open-path="' + escapeHtml(filePath) + '" data-line="' + m.line + '">' +
          '<span class="search-match-lnum">' + m.line + '</span>' +
          '<span>' + escapeHtml((m.preview || '').trim()) + '</span>' +
        '</div>';
      }
      html += '</div>';
    });

    if (files.length && grouped.size === 0) {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        html += '<div class="tree-row" style="padding-left:12px" data-open-path="' + escapeHtml(f.path) + '">' +
          '<span class="tree-file-icon">' + window.OptimizeIcons.iconSvg('fileLines') + '</span>' +
          '<span class="tree-name">' + escapeHtml(f.relativePath || f.name) + '</span>' +
        '</div>';
      }
    }

    dom.fileTree.innerHTML = html;
  }

  function renderNoFolderEmptyState() {
    dom.fileTree.innerHTML =
      '<div class="tree-empty">' +
        '<span>No folder open.</span>' +
        '<button class="btn-subtle" type="button" id="btn-tree-open-folder">Open Folder… ⌘O</button>' +
      '</div>';
    const btn = $('btn-tree-open-folder');
    if (btn) {
      btn.addEventListener('click', () => sendToSwift('openFolder', {}));
    }
  }

  function renderFileTree() {
    if (state.sidebarTab === 'search') {
      renderSearchResults();
      return;
    }
    if (!state.folderPath) {
      renderNoFolderEmptyState();
      return;
    }

    const q = state.filterQuery.trim().toLowerCase();
    if (q) {
      // Flat filter over loaded tree + paletteFiles cache
      const candidates = new Map();
      Object.values(state.treeNodes).forEach((n) => {
        if (!n.isDirectory) candidates.set(n.path, n);
      });
      for (let i = 0; i < state.paletteFiles.length; i++) {
        const f = state.paletteFiles[i];
        if (!candidates.has(f.path)) {
          candidates.set(f.path, { name: f.name, path: f.path, relativePath: f.relativePath || f.name, isDirectory: false });
        }
      }
      const matched = Array.from(candidates.values()).filter((n) =>
        (n.relativePath || n.name).toLowerCase().includes(q)
      );
      if (!matched.length) {
        dom.fileTree.innerHTML = '<div class="tree-empty"><span>No files match "' + escapeHtml(state.filterQuery.trim()) + '".</span></div>';
        return;
      }
      const iconFile = window.OptimizeIcons.iconSvg('fileLines');
      dom.fileTree.innerHTML = matched.slice(0, 200).map((n) => {
        const sel = state.openFile && state.openFile.path === n.path ? ' selected' : '';
        return '<div class="tree-row' + sel + '" style="padding-left:12px" data-path="' + escapeHtml(n.path) + '">' +
          '<span class="tree-file-icon">' + iconFile + '</span>' +
          '<span class="tree-name" title="' + escapeHtml(n.relativePath) + '">' + escapeHtml(n.relativePath) + '</span>' +
        '</div>';
      }).join('');
      return;
    }

    const rows = [];
    const iconChevron = window.OptimizeIcons.iconSvg('chevron');
    const iconFile = window.OptimizeIcons.iconSvg('fileLines');

    function walk(paths, depth) {
      for (let i = 0; i < paths.length; i++) {
        const node = state.treeNodes[paths[i]];
        if (!node) continue;
        const padLeft = 10 + depth * 14;
        const isSelected =
          (state.openFile && state.openFile.path === node.path) ||
          state.selectedTreePath === node.path;
        const cls = 'tree-row' + (node.isDirectory ? ' is-dir' : '') + (isSelected ? ' selected' : '');

        if (node.isDirectory) {
          rows.push(
            '<div class="' + cls + '" style="padding-left:' + padLeft + 'px" data-path="' + escapeHtml(node.path) + '" data-dir="1">' +
              '<span class="tree-chevron' + (node.expanded ? ' expanded' : '') + '">' + iconChevron + '</span>' +
              '<span class="tree-name">' + escapeHtml(node.name) + '</span>' +
            '</div>'
          );
          if (node.expanded && node.children.length) {
            walk(node.children, depth + 1);
          }
        } else {
          rows.push(
            '<div class="' + cls + '" style="padding-left:' + (padLeft + 4) + 'px" data-path="' + escapeHtml(node.path) + '">' +
              '<span class="tree-file-icon">' + iconFile + '</span>' +
              '<span class="tree-name">' + escapeHtml(node.name) + '</span>' +
            '</div>'
          );
        }
      }
    }

    walk(state.rootChildren, 0);
    if (!rows.length) {
      dom.fileTree.innerHTML = '<div class="tree-empty"><span>Empty folder</span></div>';
      return;
    }
    dom.fileTree.innerHTML = rows.join('');
  }

  function handleTreeRowActivate(path) {
    const node = state.treeNodes[path];
    state.selectedTreePath = path;
    if (node && node.isDirectory) {
      if (node.expanded) {
        node.expanded = false;
        renderFileTree();
      } else if (node.loaded) {
        node.expanded = true;
        renderFileTree();
      } else {
        sendToSwift('listTree', { path: node.path, depth: 1 });
      }
    } else {
      openFilePath(path);
    }
  }

  function handleFsMutation(type, data) {
    if (type === 'pathTrashed' && state.openFile && state.openFile.path === data.path) {
      closeEditorPane();
    }
    if (type === 'pathRenamed' && state.openFile && state.openFile.path === data.oldPath) {
      state.openFile.path = data.newPath;
      state.openFile.relativePath = data.relativePath || basename(data.newPath);
      state.openFile.name = basename(data.newPath);
      renderEditorHeader();
    }
    refreshTreeRoot();
    refreshPaletteFilesIndex();
    if (type === 'fileCreated' && data.path) {
      openFilePath(data.path);
    }
  }

  function refreshTreeRoot() {
    if (!state.folderPath) return;
    sendToSwift('listTree', { path: state.folderPath, depth: 1 });
    // Also refresh any currently expanded directories
    Object.values(state.treeNodes).forEach((n) => {
      if (n.isDirectory && n.expanded) {
        sendToSwift('listTree', { path: n.path, depth: 1 });
      }
    });
  }

  // ---------------------------------------------------------------------------
  // 7. Split File Viewer / Editor
  // ---------------------------------------------------------------------------
  function openFilePath(path, scrollToLine) {
    if (!path) return;
    sendToSwift('readFile', { path }, (msg) => {
      if (msg.ok && scrollToLine) {
        setTimeout(() => scrollEditorToLine(scrollToLine), 30);
      }
    });
  }

  function handleFileContent(data) {
    const isMd = /\.(md|markdown)$/i.test(data.name || data.path || '');
    state.openFile = {
      path: data.path,
      relativePath: data.relativePath || data.name || basename(data.path),
      name: data.name || basename(data.path),
      content: data.content || '',
      savedContent: data.content || '',
      isBinary: Boolean(data.isBinary),
      truncated: Boolean(data.truncated),
      isMarkdown: isMd,
      previewMd: false
    };
    state.editorVisible = true;
    renderEditorPane();
    renderFileTree();
    updateContextPill();
  }

  function renderEditorHeader() {
    if (!state.openFile) return;
    const dirty = !state.openFile.isBinary && state.openFile.content !== state.openFile.savedContent;
    dom.editorDirtyDot.classList.toggle('hidden', !dirty);
    dom.editorFilePath.textContent = state.openFile.relativePath;
    dom.btnMdPreview.classList.toggle('hidden', !state.openFile.isMarkdown);
    dom.btnMdPreview.classList.toggle('active', Boolean(state.openFile.previewMd));
  }

  function renderEditorPane() {
    if (!state.openFile || !state.editorVisible) {
      dom.editorPane.classList.add('hidden');
      dom.btnToggleEditorSplit.classList.toggle('hidden', !state.openFile);
      dom.btnToggleEditorSplit.classList.remove('active');
      return;
    }

    dom.editorPane.classList.remove('hidden');
    dom.btnToggleEditorSplit.classList.remove('hidden');
    dom.btnToggleEditorSplit.classList.add('active');
    renderEditorHeader();

    if (state.openFile.isBinary) {
      dom.editorGutter.classList.add('hidden');
      dom.editorTextarea.classList.add('hidden');
      dom.editorPreview.classList.remove('hidden');
      dom.editorPreview.innerHTML =
        '<p style="color:var(--muted)">Binary file (' + escapeHtml(String(state.openFile.size || '')) + ' bytes) cannot be edited inline.</p>';
      return;
    }

    if (state.openFile.previewMd) {
      dom.editorGutter.classList.add('hidden');
      dom.editorTextarea.classList.add('hidden');
      dom.editorPreview.classList.remove('hidden');
      dom.editorPreview.innerHTML = renderMarkdown(state.openFile.content);
    } else {
      dom.editorPreview.classList.add('hidden');
      dom.editorGutter.classList.remove('hidden');
      dom.editorTextarea.classList.remove('hidden');
      dom.editorTextarea.readOnly = Boolean(state.openFile.truncated);
      if (dom.editorTextarea.value !== state.openFile.content) {
        dom.editorTextarea.value = state.openFile.content;
      }
      updateEditorGutter();
    }
  }

  function updateEditorGutter() {
    const val = dom.editorTextarea.value || '';
    const count = val.split('\n').length;
    const nums = new Array(count);
    for (let i = 0; i < count; i++) nums[i] = i + 1;
    dom.editorGutter.textContent = nums.join('\n');
    dom.editorGutter.scrollTop = dom.editorTextarea.scrollTop;
  }

  function scrollEditorToLine(lineNum) {
    if (!dom.editorTextarea || state.openFile?.previewMd) return;
    const lineHeight = (Number(state.settings.fontSize) || 13) * 1.52;
    dom.editorTextarea.scrollTop = Math.max(0, (lineNum - 3) * lineHeight);
    dom.editorGutter.scrollTop = dom.editorTextarea.scrollTop;
  }

  function saveOpenFile() {
    if (!state.openFile || state.openFile.isBinary) return;
    if (state.openFile.truncated) {
      showToast('File was truncated (>2MB); saving disabled to prevent data loss', true);
      return;
    }
    sendToSwift('writeFile', {
      path: state.openFile.path,
      content: state.openFile.content
    });
  }

  function handleFileSaved(data) {
    if (state.openFile && state.openFile.path === data.path) {
      state.openFile.savedContent = state.openFile.content;
      renderEditorHeader();
    }
    showToast('Saved ' + (data.relativePath || basename(data.path)));
  }

  function closeEditorPane() {
    state.editorVisible = false;
    state.openFile = null;
    renderEditorPane();
    renderFileTree();
    updateContextPill();
  }

  function toggleEditorSplit() {
    if (!state.openFile) return;
    state.editorVisible = !state.editorVisible;
    renderEditorPane();
  }

  // ---------------------------------------------------------------------------
  // 8. Command Runner & Output Drawer
  // ---------------------------------------------------------------------------
  function toggleOutputDrawer(forceState) {
    state.outputOpen = typeof forceState === 'boolean' ? forceState : !state.outputOpen;
    dom.outputDrawer.classList.toggle('collapsed', !state.outputOpen);
    dom.btnToggleOutput.classList.toggle('active', state.outputOpen);
  }

  function updateFooterRunLabel() {
    const iconName = state.isCommandRunning ? 'stop' : 'play';
    if (window.OptimizeIcons) {
      dom.footerRunIcon.innerHTML = window.OptimizeIcons.iconSvg(iconName);
    }
    dom.btnFooterRun.classList.toggle('running', state.isCommandRunning);
    if (state.isCommandRunning) {
      dom.footerRunLabel.textContent = 'Running…';
    } else if (state.settings.runCommand) {
      const cmd = state.settings.runCommand;
      dom.footerRunLabel.textContent = 'Run · ' + (cmd.length > 26 ? cmd.slice(0, 25) + '…' : cmd);
    } else {
      dom.footerRunLabel.textContent = 'Run';
    }
  }

  function renderOutputStatus() {
    if (state.isCommandRunning) {
      dom.outputStatus.className = 'output-status running';
      dom.outputStatus.innerHTML = window.OptimizeIcons.iconSvg('stateWorking') + '<span>Running</span>';
      dom.btnDrawerRun.classList.add('hidden');
      dom.btnDrawerStop.classList.remove('hidden');
    } else if (state.lastExitCode !== null) {
      const ok = state.lastExitCode === 0;
      dom.outputStatus.className = 'output-status ' + (ok ? 'ok' : 'err');
      const dur = state.lastDurationMs != null ? ' · ' + state.lastDurationMs + 'ms' : '';
      dom.outputStatus.innerHTML =
        window.OptimizeIcons.iconSvg(ok ? 'stateDone' : 'stateFailed') +
        '<span>exit ' + state.lastExitCode + dur + '</span>';
      dom.btnDrawerRun.classList.remove('hidden');
      dom.btnDrawerStop.classList.add('hidden');
    } else {
      dom.outputStatus.className = 'output-status hidden';
      dom.outputStatus.innerHTML = '';
      dom.btnDrawerRun.classList.remove('hidden');
      dom.btnDrawerStop.classList.add('hidden');
    }
    updateFooterRunLabel();
  }

  function renderOutputLog() {
    if (!state.outputLines.length) {
      dom.outputLog.innerHTML = '<span class="output-empty">Run a command in the workspace to see stdout and stderr here.</span>';
      return;
    }
    const html = state.outputLines.map((item) => {
      const cls = item.stream === 'stderr'
        ? 'output-line-stderr'
        : (item.stream === 'meta' ? 'output-line-meta' : '');
      return '<span class="' + cls + '">' + escapeHtml(item.text) + '</span>';
    }).join('');
    dom.outputLog.innerHTML = html;
    dom.outputLog.scrollTop = dom.outputLog.scrollHeight;
  }

  function runShellCommand(commandText) {
    const cmd = (commandText != null ? commandText : dom.outputCmdInput.value).trim();
    if (!cmd) {
      toggleOutputDrawer(true);
      dom.outputCmdInput.focus();
      return;
    }
    dom.outputCmdInput.value = cmd;
    toggleOutputDrawer(true);
    state.outputLines.push({ stream: 'meta', text: '$ ' + cmd + '\n' });
    state.lastExitCode = null;
    state.lastDurationMs = null;
    renderOutputLog();

    sendToSwift('runCommand', {
      command: cmd,
      cwd: state.folderPath || undefined
    });
  }

  function stopShellCommand() {
    sendToSwift('stopCommand', state.activeRunId ? { runId: state.activeRunId } : {});
  }

  function handleCommandStarted(data) {
    state.isCommandRunning = true;
    state.activeRunId = data.runId || null;
    renderOutputStatus();
  }

  function handleCommandOutput(data) {
    if (data.chunk) {
      state.outputLines.push({
        stream: data.stream === 'stderr' ? 'stderr' : 'stdout',
        text: data.chunk
      });
      if (state.outputLines.length > 2000) {
        state.outputLines = state.outputLines.slice(-1500);
      }
      renderOutputLog();
    }
  }

  function handleCommandExit(data) {
    state.isCommandRunning = false;
    state.activeRunId = null;
    state.lastExitCode = data.exitCode;
    state.lastDurationMs = data.durationMs;
    if (data.stopped) {
      state.outputLines.push({ stream: 'meta', text: '\n[stopped]\n' });
    } else {
      state.outputLines.push({ stream: 'meta', text: '\n[process exited with code ' + data.exitCode + ']\n' });
    }
    renderOutputStatus();
    renderOutputLog();
  }

  function handleCommandStopped() {
    state.isCommandRunning = false;
    renderOutputStatus();
  }

  // ---------------------------------------------------------------------------
  // 9. AI Chat & History
  // ---------------------------------------------------------------------------
  function startNewChat() {
    if (state.isChatStreaming) {
      sendToSwift('stopChat', state.activeChatId ? { chatId: state.activeChatId } : {});
    }
    state.activeChatId = null;
    state.activeChatTitle = '';
    state.messages = [];
    state.isChatStreaming = false;
    dom.idleDiagnostic.classList.add('hidden');
    dom.idleDiagnosticActions.classList.add('hidden');
    dom.idleInput.value = '';
    dom.composerInput.value = '';
    autoResizeTextarea(dom.idleInput);
    autoResizeTextarea(dom.composerInput);
    renderChatView();
    setTimeout(() => dom.idleInput.focus(), 20);
  }

  function updateContextPill() {
    if (!state.openFile || state.openFile.isBinary) {
      dom.btnAttachActiveFile.classList.add('hidden');
      state.attachActiveFile = false;
      return;
    }
    dom.btnAttachActiveFile.classList.remove('hidden');
    dom.btnAttachActiveFile.classList.toggle('active', state.attachActiveFile);
    dom.attachFileLabel.textContent = (state.attachActiveFile ? 'Attached: ' : '+ Attach: ') + state.openFile.name;
  }

  function sendPromptText(rawText) {
    const message = String(rawText || '').trim();
    if (!message || state.isChatStreaming) return;

    state.lastUserMessage = message;
    dom.idleDiagnostic.classList.add('hidden');
    dom.idleDiagnosticActions.classList.add('hidden');

    const userMsg = {
      id: 'local-u-' + Date.now(),
      role: 'user',
      content: message,
      timestamp: new Date().toISOString()
    };
    const assistantMsg = {
      id: 'local-a-' + Date.now(),
      role: 'assistant',
      content: '',
      timestamp: new Date().toISOString(),
      streaming: true
    };
    state.messages.push(userMsg, assistantMsg);
    state.isChatStreaming = true;

    dom.idleInput.value = '';
    dom.composerInput.value = '';
    autoResizeTextarea(dom.composerInput);
    renderChatView();
    scrollChatToBottom();

    const payload = {
      message,
      model: state.settings.model || undefined,
      workspacePath: state.folderPath || undefined
    };
    if (state.activeChatId) {
      payload.chatId = state.activeChatId;
    }
    if (state.attachActiveFile && state.openFile && !state.openFile.isBinary) {
      payload.contextFiles = [{
        path: state.openFile.path,
        relativePath: state.openFile.relativePath,
        content: state.openFile.content
      }];
    }

    sendToSwift('sendChat', payload);
  }

  function handleChatStarted(data) {
    if (data.chatId) state.activeChatId = data.chatId;
    if (data.title) state.activeChatTitle = data.title;
    dom.chatPaneTitle.textContent = state.activeChatTitle || '';
  }

  function handleChatDelta(data) {
    if (!state.messages.length) return;
    const last = state.messages[state.messages.length - 1];
    if (last.role === 'assistant') {
      last.content += data.delta || '';
      last.streaming = true;
      updateLastAssistantDom(last);
      scrollChatToBottom(true);
    }
  }

  function handleChatDone(data) {
    state.isChatStreaming = false;
    if (data.chatId) state.activeChatId = data.chatId;
    if (data.title) state.activeChatTitle = data.title;

    const last = state.messages[state.messages.length - 1];
    if (last && last.role === 'assistant') {
      if (typeof data.content === 'string' && data.content.length >= last.content.length) {
        last.content = data.content;
      }
      last.streaming = false;
    }
    renderChatView();
    sendToSwift('listChats', {});
  }

  function handleChatError(data, envelopeError) {
    state.isChatStreaming = false;
    const errText = (data && data.error) || envelopeError || 'Request failed';
    if (data && data.chatId) state.activeChatId = data.chatId;

    // Remove empty streaming placeholder if nothing streamed yet
    const last = state.messages[state.messages.length - 1];
    if (last && last.role === 'assistant' && !last.content) {
      state.messages.pop();
    }

    // If only 1 user message existed and failed immediately, show gx-style inline error or error card
    state.messages.push({
      id: 'err-' + Date.now(),
      role: 'error',
      content: errText
    });
    renderChatView();
    scrollChatToBottom();
  }

  function handleChatStopped() {
    state.isChatStreaming = false;
    const last = state.messages[state.messages.length - 1];
    if (last && last.role === 'assistant') {
      last.streaming = false;
    }
    renderChatView();
  }

  function updateLastAssistantDom(msg) {
    const nodes = dom.chatMessages.querySelectorAll('.msg-assistant');
    const el = nodes.length ? nodes[nodes.length - 1] : null;
    if (!el) {
      renderChatView();
      return;
    }
    const body = el.querySelector('.md-body');
    if (body) {
      body.innerHTML = renderMarkdown(msg.content);
    }
  }

  function scrollChatToBottom(onlyIfNearBottom) {
    if (!dom.chatScroll) return;
    if (onlyIfNearBottom) {
      const dist = dom.chatScroll.scrollHeight - dom.chatScroll.scrollTop - dom.chatScroll.clientHeight;
      if (dist > 140) return;
    }
    dom.chatScroll.scrollTop = dom.chatScroll.scrollHeight;
  }

  function renderChatView() {
    const hasMessages = state.messages.length > 0;
    dom.chatIdle.classList.toggle('hidden', hasMessages);
    dom.chatMessages.classList.toggle('hidden', !hasMessages);
    dom.composerDock.classList.toggle('hidden', !hasMessages);
    dom.chatPaneTitle.textContent = hasMessages ? (state.activeChatTitle || 'Conversation') : '';

    dom.btnStopChat.classList.toggle('hidden', !state.isChatStreaming);
    dom.btnSendChat.classList.toggle('hidden', state.isChatStreaming);
    dom.btnSendChat.disabled = !dom.composerInput.value.trim();

    if (!hasMessages) return;

    const parts = [];
    for (let i = 0; i < state.messages.length; i++) {
      const m = state.messages[i];
      if (m.role === 'user') {
        parts.push(
          '<div class="msg msg-user">' +
            '<div class="msg-user-bubble">' + escapeHtml(m.content) + '</div>' +
          '</div>'
        );
      } else if (m.role === 'error') {
        parts.push(
          '<div class="msg msg-error">' +
            '<div>' + escapeHtml(m.content) + '</div>' +
            '<div class="msg-error-actions">' +
              '<button type="button" class="chat-idle-action" data-retry-chat="1">Try again</button>' +
              '<button type="button" class="chat-idle-action" data-open-settings="1">Open Settings</button>' +
            '</div>' +
          '</div>'
        );
      } else {
        const dot = m.streaming ? '<span class="msg-streaming-dot"></span>' : '';
        parts.push(
          '<div class="msg msg-assistant">' +
            '<div class="md-body">' + renderMarkdown(m.content || '') + '</div>' +
            (dot ? '<div class="msg-meta">' + dot + '<span>Generating…</span></div>' : '') +
          '</div>'
        );
      }
    }

    dom.chatMessages.innerHTML = parts.join('');
    updateContextPill();
  }

  function handleChatsList(data) {
    state.chats = Array.isArray(data.chats) ? data.chats : [];
    if (state.historyOpen) renderHistoryList();
    if (state.paletteOpen) renderPalette();
  }

  function handleChatLoaded(data) {
    state.activeChatId = data.id;
    state.activeChatTitle = data.title || 'Conversation';
    state.isChatStreaming = false;
    state.messages = Array.isArray(data.messages) ? data.messages.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      timestamp: m.timestamp
    })) : [];
    renderChatView();
    scrollChatToBottom();
    closePopovers();
  }

  function handleChatDeleted(data) {
    state.chats = state.chats.filter((c) => c.id !== data.chatId);
    if (state.activeChatId === data.chatId) {
      startNewChat();
    }
    if (state.historyOpen) renderHistoryList();
  }

  function renderHistoryList() {
    if (!state.chats.length) {
      dom.historyList.innerHTML = '<div style="padding:14px 12px;color:var(--muted);font-size:12px;">No saved conversations yet.</div>';
      return;
    }
    const trashSvg = window.OptimizeIcons.iconSvg('trash');
    dom.historyList.innerHTML = state.chats.map((c) => {
      const active = c.id === state.activeChatId ? ' active' : '';
      const sub = [c.model, formatRelativeTime(c.updatedAt)].filter(Boolean).join(' · ');
      return '<div class="popover-item' + active + '" data-load-chat="' + escapeHtml(c.id) + '">' +
        '<div class="popover-item-main">' +
          '<div class="popover-item-title">' + escapeHtml(c.title || 'Untitled chat') + '</div>' +
          '<div class="popover-item-sub">' + escapeHtml(sub) + '</div>' +
        '</div>' +
        '<button type="button" class="popover-item-delete" data-delete-chat="' + escapeHtml(c.id) + '" title="Delete chat">' + trashSvg + '</button>' +
      '</div>';
    }).join('');
  }

  // ---------------------------------------------------------------------------
  // 10. Popovers (History & Folder Switcher) & Context Menu & Dialog
  // ---------------------------------------------------------------------------
  function closePopovers() {
    state.historyOpen = false;
    state.foldersPopoverOpen = false;
    dom.popoverHistory.classList.add('hidden');
    dom.popoverFolders.classList.add('hidden');
    dom.btnHistory.classList.remove('active');
    dom.btnFolderSwitcher.classList.remove('active');
    dom.fileContextMenu.classList.add('hidden');
  }

  function toggleHistoryPopover() {
    const next = !state.historyOpen;
    closePopovers();
    if (next) {
      state.historyOpen = true;
      dom.btnHistory.classList.add('active');
      dom.popoverHistory.classList.remove('hidden');
      renderHistoryList();
      sendToSwift('listChats', {});
    }
  }

  function toggleFoldersPopover() {
    const next = !state.foldersPopoverOpen;
    closePopovers();
    if (next) {
      state.foldersPopoverOpen = true;
      dom.btnFolderSwitcher.classList.add('active');
      dom.popoverFolders.classList.remove('hidden');
      renderFoldersPopover();
    }
  }

  function renderFoldersPopover() {
    const folders = [];
    if (state.folderPath) folders.push(state.folderPath);
    for (let i = 0; i < state.recentFolders.length; i++) {
      if (folders.indexOf(state.recentFolders[i]) === -1) {
        folders.push(state.recentFolders[i]);
      }
    }
    if (!folders.length) {
      dom.folderList.innerHTML = '<div style="padding:12px;color:var(--muted);font-size:12px;">No recent folders.</div>';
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

  function openDialog({ title, label, value, message, confirmLabel, showInput, onConfirm }) {
    closePopovers();
    state.dialogOpen = true;
    state.dialogConfirmCb = onConfirm;
    dom.dialogTitle.textContent = title;
    dom.dialogLabel.textContent = label || '';
    dom.dialogInput.value = value || '';
    dom.dialogInput.parentElement.classList.toggle('hidden', showInput === false);
    dom.dialogMessage.textContent = message || '';
    dom.dialogMessage.classList.toggle('hidden', !message);
    dom.btnDialogConfirm.textContent = confirmLabel || 'Confirm';
    dom.backdropDialog.classList.remove('hidden');
    if (showInput !== false) {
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
      label: 'File name (relative to ' + basename(base) + ')',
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
      label: 'Folder name (relative to ' + basename(base) + ')',
      value: 'new-folder',
      confirmLabel: 'Create',
      onConfirm: (val) => {
        const clean = val.trim().replace(/^\/+/, '');
        if (!clean) return;
        sendToSwift('createFolder', { path: base + '/' + clean });
      }
    });
  }

  function showTreeContextMenu(x, y, path, isDir) {
    closePopovers();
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
      { label: 'Copy Relative Path', action: () => copyText(state.treeNodes[path]?.relativePath || basename(path), 'Copied relative path') },
      { label: 'Copy Full Path', action: () => copyText(path, 'Copied path') },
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

    dom.fileContextMenu.innerHTML = items.map((it, idx) => {
      if (it.sep) return '<div class="context-menu-sep"></div>';
      return '<button type="button" class="context-menu-item' + (it.danger ? ' danger' : '') + '" data-ctx-idx="' + idx + '">' +
        '<span>' + escapeHtml(it.label) + '</span>' +
      '</button>';
    }).join('');

    dom.fileContextMenu._actions = items;
    const menuW = 185;
    const menuH = 220;
    dom.fileContextMenu.style.left = Math.min(x, window.innerWidth - menuW) + 'px';
    dom.fileContextMenu.style.top = Math.min(y, window.innerHeight - menuH) + 'px';
    dom.fileContextMenu.classList.remove('hidden');
  }

  // ---------------------------------------------------------------------------
  // 11. Command Palette (⌘K / ⌘P)
  // ---------------------------------------------------------------------------
  function getPaletteCommands() {
    return [
      { id: 'cmd-open-folder', section: 'Commands', icon: 'files', title: 'Open Folder…', kbd: '⌘O', run: () => sendToSwift('openFolder', {}) },
      { id: 'cmd-new-chat', section: 'Commands', icon: 'newChat', title: 'New Chat', kbd: '⌘N', run: startNewChat },
      { id: 'cmd-toggle-files', section: 'Commands', icon: 'files', title: 'Toggle Files Sidebar', kbd: '⌘⇧O', run: () => toggleSidebar() },
      { id: 'cmd-toggle-output', section: 'Commands', icon: 'terminal', title: 'Toggle Output Drawer', kbd: '⌘J', run: () => toggleOutputDrawer() },
      { id: 'cmd-run', section: 'Commands', icon: 'play', title: 'Run Command', kbd: '⌘R', run: () => runShellCommand(state.settings.runCommand || dom.outputCmdInput.value) },
      { id: 'cmd-settings', section: 'Commands', icon: 'settings', title: 'Open Settings', kbd: '⌘,', run: openSettingsModal },
      { id: 'cmd-history', section: 'Commands', icon: 'clock', title: 'Conversation History', kbd: '⌘⇧H', run: toggleHistoryPopover },
      {
        id: 'cmd-theme',
        section: 'Commands',
        icon: state.settings.theme === 'dark' ? 'sun' : 'moon',
        title: state.settings.theme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme',
        kbd: '',
        run: () => {
          const nextTheme = state.settings.theme === 'dark' ? 'light' : 'dark';
          state.settings.theme = nextTheme;
          applyThemeAndFont(state.settings);
          sendToSwift('saveSettings', { theme: nextTheme });
        }
      },
      { id: 'cmd-new-file', section: 'Commands', icon: 'filePlus', title: 'New File…', kbd: '', run: () => promptNewFile(state.folderPath) }
    ];
  }

  function openPalette() {
    closePopovers();
    closeSettingsModal();
    state.paletteOpen = true;
    state.paletteIndex = 0;
    dom.paletteInput.value = '';
    dom.backdropPalette.classList.remove('hidden');
    if (state.folderPath && !state.paletteFiles.length) {
      refreshPaletteFilesIndex();
    }
    sendToSwift('listChats', {});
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

    // 1. Files
    for (let i = 0; i < state.paletteFiles.length; i++) {
      const f = state.paletteFiles[i];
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
      if (items.length >= 25) break;
    }

    // 2. Chats
    let chatCount = 0;
    for (let i = 0; i < state.chats.length; i++) {
      const c = state.chats[i];
      const title = c.title || 'Untitled chat';
      if (!q || title.toLowerCase().includes(q)) {
        items.push({
          section: 'Chats',
          icon: 'chat',
          title,
          sub: formatRelativeTime(c.updatedAt),
          kbd: '',
          run: () => sendToSwift('loadChat', { chatId: c.id })
        });
        chatCount += 1;
        if (chatCount >= 12) break;
      }
    }

    // 3. Commands
    const cmds = getPaletteCommands();
    for (let i = 0; i < cmds.length; i++) {
      const c = cmds[i];
      if (!q || c.title.toLowerCase().includes(q)) {
        items.push(c);
      }
    }

    state.paletteItems = items;
    if (state.paletteIndex >= items.length) state.paletteIndex = 0;

    if (!items.length) {
      dom.paletteResults.innerHTML = '<div style="padding:18px 14px;color:var(--muted);font-size:12.5px;">No matching files, chats, or commands.</div>';
      return;
    }

    let html = '';
    let lastSection = '';
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (it.section !== lastSection) {
        html += '<div class="palette-section-label">' + escapeHtml(it.section) + '</div>';
        lastSection = it.section;
      }
      const sel = i === state.paletteIndex ? ' selected' : '';
      html += '<button type="button" class="palette-item' + sel + '" data-palette-idx="' + i + '">' +
        '<span class="palette-item-icon">' + window.OptimizeIcons.iconSvg(it.icon) + '</span>' +
        '<span class="palette-item-text">' +
          '<span class="palette-item-title">' + escapeHtml(it.title) + '</span>' +
          (it.sub ? '<span class="palette-item-sub">' + escapeHtml(it.sub) + '</span>' : '') +
        '</span>' +
        (it.kbd ? '<span class="palette-item-kbd">' + escapeHtml(it.kbd) + '</span>' : '') +
      '</button>';
    }
    dom.paletteResults.innerHTML = html;

    const selectedEl = dom.paletteResults.querySelector('.palette-item.selected');
    if (selectedEl) {
      selectedEl.scrollIntoView({ block: 'nearest' });
    }
  }

  function executePaletteItem(idx) {
    const it = state.paletteItems[idx];
    if (!it) return;
    closePalette();
    it.run();
  }

  // ---------------------------------------------------------------------------
  // 12. Native Menu Actions & Global Keybindings
  // ---------------------------------------------------------------------------
  function handleMenuAction(data) {
    switch (data.action) {
      case 'openFolder':
        sendToSwift('openFolder', {});
        break;
      case 'newChat':
        startNewChat();
        break;
      case 'openSettings':
        openSettingsModal();
        break;
      case 'toggleFiles':
        toggleSidebar();
        break;
      case 'toggleOutput':
        toggleOutputDrawer();
        break;
      case 'commandPalette':
        openPalette();
        break;
      case 'saveFile':
        saveOpenFile();
        break;
      case 'runApp':
        if (state.isCommandRunning) stopShellCommand();
        else runShellCommand(state.settings.runCommand || dom.outputCmdInput.value);
        break;
      default:
        break;
    }
  }

  function handleGlobalKeyDown(e) {
    const meta = e.metaKey;
    const shift = e.shiftKey;
    const ctrl = e.ctrlKey;
    const key = e.key.toLowerCase();

    if (e.key === 'Escape') {
      if (state.dialogOpen) { closeDialog(); e.preventDefault(); return; }
      if (state.paletteOpen) { closePalette(); e.preventDefault(); return; }
      if (state.settingsOpen) { closeSettingsModal(); e.preventDefault(); return; }
      closePopovers();
      return;
    }

    // Palette navigation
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
        executePaletteItem(state.paletteIndex);
        return;
      }
    }

    // Cmd+K / Cmd+P -> Command Palette
    if (meta && !shift && (key === 'k' || key === 'p')) {
      e.preventDefault();
      if (state.paletteOpen) closePalette();
      else openPalette();
      return;
    }
    // Cmd+Shift+O -> Toggle Files Sidebar
    if (meta && shift && key === 'o') {
      e.preventDefault();
      toggleSidebar();
      return;
    }
    // Cmd+O -> Open Folder
    if (meta && !shift && key === 'o') {
      e.preventDefault();
      sendToSwift('openFolder', {});
      return;
    }
    // Cmd+J or Ctrl+` -> Toggle Output Drawer
    if ((meta && !shift && key === 'j') || (ctrl && e.key === '`')) {
      e.preventDefault();
      toggleOutputDrawer();
      return;
    }
    // Cmd+N -> New Chat
    if (meta && !shift && key === 'n') {
      e.preventDefault();
      startNewChat();
      return;
    }
    // Cmd+, -> Settings Modal
    if (meta && e.key === ',') {
      e.preventDefault();
      if (state.settingsOpen) closeSettingsModal();
      else openSettingsModal();
      return;
    }
    // Cmd+S -> Save open file
    if (meta && !shift && key === 's') {
      e.preventDefault();
      saveOpenFile();
      return;
    }
    // Cmd+Shift+H -> History
    if (meta && shift && key === 'h') {
      e.preventDefault();
      toggleHistoryPopover();
      return;
    }
    // Cmd+R -> Run / Stop
    if (meta && !shift && key === 'r') {
      e.preventDefault();
      if (state.isCommandRunning) stopShellCommand();
      else runShellCommand(state.settings.runCommand || dom.outputCmdInput.value);
      return;
    }
    // Cmd+= / Cmd+- / Cmd+0 -> Text Size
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
    let draggingSidebar = false;
    dom.sidebarResizer.addEventListener('mousedown', (e) => {
      e.preventDefault();
      draggingSidebar = true;
      dom.sidebarResizer.classList.add('dragging');
    });

    let draggingOutput = false;
    dom.outputResizer.addEventListener('mousedown', (e) => {
      e.preventDefault();
      draggingOutput = true;
      dom.outputResizer.classList.add('dragging');
    });

    window.addEventListener('mousemove', (e) => {
      if (draggingSidebar) {
        const w = Math.min(480, Math.max(180, e.clientX));
        dom.sidebar.style.width = w + 'px';
      }
      if (draggingOutput) {
        const h = Math.min(window.innerHeight * 0.6, Math.max(110, window.innerHeight - 30 - e.clientY));
        dom.outputDrawer.style.height = h + 'px';
      }
    });

    window.addEventListener('mouseup', () => {
      if (draggingSidebar) {
        draggingSidebar = false;
        dom.sidebarResizer.classList.remove('dragging');
      }
      if (draggingOutput) {
        draggingOutput = false;
        dom.outputResizer.classList.remove('dragging');
      }
    });
  }

  function bindEvents() {
    document.addEventListener('keydown', handleGlobalKeyDown);

    // Close popovers when clicking outside
    document.addEventListener('click', (e) => {
      if (!dom.popoverHistory.classList.contains('hidden')) {
        if (!dom.popoverHistory.contains(e.target) && !dom.btnHistory.contains(e.target)) {
          closePopovers();
        }
      }
      if (!dom.popoverFolders.classList.contains('hidden')) {
        if (!dom.popoverFolders.contains(e.target) && !dom.btnFolderSwitcher.contains(e.target)) {
          closePopovers();
        }
      }
      if (!dom.fileContextMenu.classList.contains('hidden')) {
        if (!dom.fileContextMenu.contains(e.target)) {
          dom.fileContextMenu.classList.add('hidden');
        }
      }
    });

    // Optional native titlebar drag
    dom.titlebar.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      if (e.target.closest('button')) return;
      sendToSwift('startWindowDrag', {});
    });

    // Titlebar buttons
    dom.btnHistory.addEventListener('click', toggleHistoryPopover);
    dom.btnPalette.addEventListener('click', openPalette);
    dom.btnNewChat.addEventListener('click', startNewChat);
    dom.btnFolderSwitcher.addEventListener('click', toggleFoldersPopover);
    dom.btnToggleFiles.addEventListener('click', () => toggleSidebar());
    dom.btnToggleOutput.addEventListener('click', () => toggleOutputDrawer());
    dom.btnSettings.addEventListener('click', openSettingsModal);

    // Sidebar controls
    dom.tabFiles.addEventListener('click', () => setSidebarTab('files'));
    dom.tabSearch.addEventListener('click', () => setSidebarTab('search'));
    dom.btnNewFile.addEventListener('click', () => promptNewFile(state.folderPath));
    dom.btnNewFolder.addEventListener('click', () => promptNewFolder(state.folderPath));
    dom.btnRefreshTree.addEventListener('click', refreshTreeRoot);
    dom.btnCloseSidebar.addEventListener('click', () => toggleSidebar(false));

    dom.sidebarFilterInput.addEventListener('input', () => {
      state.filterQuery = dom.sidebarFilterInput.value;
      dom.sidebarFilterClear.classList.toggle('hidden', !state.filterQuery);
      if (state.sidebarTab === 'search') {
        clearTimeout(searchDebounce);
        searchDebounce = setTimeout(() => runSidebarContentSearch(state.filterQuery.trim()), 200);
      } else {
        renderFileTree();
      }
    });
    dom.sidebarFilterClear.addEventListener('click', () => {
      state.filterQuery = '';
      dom.sidebarFilterInput.value = '';
      dom.sidebarFilterClear.classList.add('hidden');
      renderFileTree();
    });

    // File tree click & context menu
    dom.fileTree.addEventListener('click', (e) => {
      const openMatch = e.target.closest('[data-open-path]');
      if (openMatch) {
        const line = openMatch.getAttribute('data-line');
        openFilePath(openMatch.getAttribute('data-open-path'), line ? Number(line) : null);
        return;
      }
      const row = e.target.closest('.tree-row');
      if (row) {
        handleTreeRowActivate(row.getAttribute('data-path'));
      }
    });

    dom.fileTree.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const row = e.target.closest('.tree-row');
      if (row) {
        const path = row.getAttribute('data-path');
        const isDir = row.getAttribute('data-dir') === '1';
        showTreeContextMenu(e.clientX, e.clientY, path, isDir);
      } else if (state.folderPath) {
        showTreeContextMenu(e.clientX, e.clientY, state.folderPath, true);
      }
    });

    dom.fileContextMenu.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-ctx-idx]');
      if (!btn) return;
      const idx = Number(btn.getAttribute('data-ctx-idx'));
      const item = dom.fileContextMenu._actions && dom.fileContextMenu._actions[idx];
      dom.fileContextMenu.classList.add('hidden');
      if (item && item.action) item.action();
    });

    // Idle & Active Chat composers
    dom.idleInput.addEventListener('input', () => autoResizeTextarea(dom.idleInput));
    dom.idleInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendPromptText(dom.idleInput.value);
      }
    });
    dom.btnIdleRetry.addEventListener('click', () => {
      if (state.lastUserMessage) sendPromptText(state.lastUserMessage);
    });

    dom.composerInput.addEventListener('input', () => {
      autoResizeTextarea(dom.composerInput);
      dom.btnSendChat.disabled = !dom.composerInput.value.trim() || state.isChatStreaming;
    });
    dom.composerInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendPromptText(dom.composerInput.value);
      }
    });
    dom.btnSendChat.addEventListener('click', () => sendPromptText(dom.composerInput.value));
    dom.btnStopChat.addEventListener('click', () => {
      sendToSwift('stopChat', state.activeChatId ? { chatId: state.activeChatId } : {});
    });
    dom.btnAttachActiveFile.addEventListener('click', () => {
      state.attachActiveFile = !state.attachActiveFile;
      updateContextPill();
    });

    // Chat message actions (copy code, retry, open settings)
    dom.chatMessages.addEventListener('click', (e) => {
      const copyBtn = e.target.closest('[data-copy-code]');
      if (copyBtn) {
        const block = copyBtn.closest('.md-code-block');
        const codeEl = block && block.querySelector('pre code');
        if (codeEl) {
          copyText(codeEl.textContent, 'Copied code');
          const lbl = copyBtn.querySelector('span');
          if (lbl) {
            lbl.textContent = 'Copied';
            setTimeout(() => { lbl.textContent = 'Copy'; }, 1200);
          }
        }
        return;
      }
      if (e.target.closest('[data-retry-chat]')) {
        if (state.lastUserMessage) sendPromptText(state.lastUserMessage);
        return;
      }
      if (e.target.closest('[data-open-settings]')) {
        openSettingsModal();
      }
    });

    // Split Editor events
    dom.btnToggleEditorSplit.addEventListener('click', toggleEditorSplit);
    dom.btnEditorSave.addEventListener('click', saveOpenFile);
    dom.btnEditorClose.addEventListener('click', closeEditorPane);
    dom.btnEditorCopyPath.addEventListener('click', () => {
      if (state.openFile) copyText(state.openFile.path, 'Copied file path');
    });
    dom.btnEditorAsk.addEventListener('click', () => {
      if (!state.openFile) return;
      state.attachActiveFile = true;
      updateContextPill();
      const target = state.messages.length ? dom.composerInput : dom.idleInput;
      target.focus();
    });
    dom.btnMdPreview.addEventListener('click', () => {
      if (!state.openFile || !state.openFile.isMarkdown) return;
      state.openFile.previewMd = !state.openFile.previewMd;
      renderEditorPane();
    });
    dom.editorTextarea.addEventListener('input', () => {
      if (!state.openFile) return;
      state.openFile.content = dom.editorTextarea.value;
      updateEditorGutter();
      renderEditorHeader();
    });
    dom.editorTextarea.addEventListener('scroll', () => {
      dom.editorGutter.scrollTop = dom.editorTextarea.scrollTop;
    });
    dom.editorTextarea.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const ta = dom.editorTextarea;
        const start = ta.selectionStart;
        const end = ta.selectionEnd;
        ta.value = ta.value.slice(0, start) + '  ' + ta.value.slice(end);
        ta.selectionStart = ta.selectionEnd = start + 2;
        if (state.openFile) {
          state.openFile.content = ta.value;
          updateEditorGutter();
          renderEditorHeader();
        }
      }
    });

    // Output Drawer events
    dom.outputCmdInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        runShellCommand(dom.outputCmdInput.value);
      }
    });
    dom.btnDrawerRun.addEventListener('click', () => runShellCommand(dom.outputCmdInput.value));
    dom.btnDrawerStop.addEventListener('click', stopShellCommand);
    dom.btnDrawerClear.addEventListener('click', () => {
      state.outputLines = [];
      renderOutputLog();
    });
    dom.btnDrawerToChat.addEventListener('click', () => {
      const txt = state.outputLines.map((l) => l.text).join('').trim();
      if (!txt) {
        showToast('No output to attach');
        return;
      }
      const snippet = '```text\n' + txt.slice(-4000) + '\n```\n';
      const target = state.messages.length ? dom.composerInput : dom.idleInput;
      target.value = snippet + target.value;
      autoResizeTextarea(target);
      target.focus();
      if (state.messages.length) dom.btnSendChat.disabled = false;
    });
    dom.btnDrawerClose.addEventListener('click', () => toggleOutputDrawer(false));

    // Footer events
    dom.btnFooterRun.addEventListener('click', () => {
      if (state.isCommandRunning) {
        stopShellCommand();
      } else {
        const cmd = dom.outputCmdInput.value.trim() || state.settings.runCommand;
        if (cmd) runShellCommand(cmd);
        else {
          toggleOutputDrawer(true);
          dom.outputCmdInput.focus();
        }
      }
    });
    dom.btnFooterModel.addEventListener('click', openSettingsModal);

    // History Popover events
    dom.btnCloseHistory.addEventListener('click', closePopovers);
    dom.historyList.addEventListener('click', (e) => {
      const delBtn = e.target.closest('[data-delete-chat]');
      if (delBtn) {
        e.stopPropagation();
        const chatId = delBtn.getAttribute('data-delete-chat');
        sendToSwift('deleteChat', { chatId });
        return;
      }
      const item = e.target.closest('[data-load-chat]');
      if (item) {
        sendToSwift('loadChat', { chatId: item.getAttribute('data-load-chat') });
      }
    });

    // Folder Switcher Popover events
    dom.btnPopoverOpenFolder.addEventListener('click', () => {
      closePopovers();
      sendToSwift('openFolder', {});
    });
    dom.folderList.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-switch-folder]');
      if (!btn) return;
      closePopovers();
      sendToSwift('openFolder', { path: btn.getAttribute('data-switch-folder') });
    });

    // Command Palette events
    dom.backdropPalette.addEventListener('click', (e) => {
      if (e.target === dom.backdropPalette) closePalette();
    });
    dom.paletteInput.addEventListener('input', () => {
      state.paletteIndex = 0;
      renderPalette();
    });
    dom.paletteResults.addEventListener('click', (e) => {
      const item = e.target.closest('[data-palette-idx]');
      if (item) executePaletteItem(Number(item.getAttribute('data-palette-idx')));
    });

    // Settings Modal events
    dom.backdropSettings.addEventListener('click', (e) => {
      if (e.target === dom.backdropSettings) closeSettingsModal();
    });
    dom.btnCloseSettings.addEventListener('click', closeSettingsModal);
    dom.btnCancelSettings.addEventListener('click', closeSettingsModal);
    dom.btnSaveSettings.addEventListener('click', saveSettingsFromModal);
    dom.btnToggleKeyVis.addEventListener('click', () => {
      const isPw = dom.settingApiKey.type === 'password';
      dom.settingApiKey.type = isPw ? 'text' : 'password';
      dom.btnToggleKeyVis.textContent = isPw ? 'Hide' : 'Show';
    });
    dom.backdropSettings.querySelectorAll('[data-preset-url]').forEach((btn) => {
      btn.addEventListener('click', () => {
        dom.settingBaseUrl.value = btn.getAttribute('data-preset-url');
      });
    });
    dom.themeBtnDark.addEventListener('click', () => {
      dom.themeBtnDark.classList.add('active');
      dom.themeBtnLight.classList.remove('active');
    });
    dom.themeBtnLight.addEventListener('click', () => {
      dom.themeBtnLight.classList.add('active');
      dom.themeBtnDark.classList.remove('active');
    });
    dom.settingFontSize.addEventListener('input', () => {
      dom.settingFontSizeVal.textContent = dom.settingFontSize.value + 'px';
    });
    dom.btnResetFontSize.addEventListener('click', () => {
      dom.settingFontSize.value = '13';
      dom.settingFontSizeVal.textContent = '13px';
    });

    // Dialog Modal events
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
    if (window.OptimizeIcons) {
      window.OptimizeIcons.hydrateIcons(document);
    }
    applyThemeAndFont(state.settings);
    renderFileTree();
    renderChatView();
    renderOutputStatus();
    initResizers();
    bindEvents();

    // Signal Swift backend that window.optimizeReceive is ready
    sendToSwift('appReady', {});
    setTimeout(() => dom.idleInput.focus(), 50);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
