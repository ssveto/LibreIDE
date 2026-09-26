(() => {
  const api = window.api;

  // ---------- Refs ----------
  const btnDeepseek = document.getElementById('btnDeepseek');
  const btnGemini = document.getElementById('btnGemini');
  const settingsBtn = document.getElementById('settingsBtn');
  const closeSettingsBtn = document.getElementById('closeSettingsBtn');
  const settingsPanel = document.getElementById('settingsPanel');
  const addWorkspaceBtn = document.getElementById('addWorkspaceBtn');
  const workspaceList = document.getElementById('workspaceList');
  const indexStatus = document.getElementById('indexStatus');
  const settingsIndexStatus = document.getElementById('settingsIndexStatus');
  const modeButtons = document.querySelectorAll('.mode-btn');

  // ---------- Service Switching & Active Button State ----------

  async function refreshServiceButtons() {
    const activeService = await api.getActiveServiceSetting();
    if (btnDeepseek) btnDeepseek.classList.toggle('active', activeService === 'deepseek');
    if (btnGemini) btnGemini.classList.toggle('active', activeService === 'gemini');
  }

  if (btnDeepseek) {
    btnDeepseek.addEventListener('click', async () => {
      const res = await api.switchService('deepseek');
      if (res && res.success) {
        refreshServiceButtons();
      }
    });
  }

  if (btnGemini) {
    btnGemini.addEventListener('click', async () => {
      const res = await api.switchService('gemini');
      if (res && res.success) {
        refreshServiceButtons();
      }
    });
  }

  // ---------- Chat Mode Toggle (Flash / Extended) ----------

  modeButtons.forEach((btn) => {
    btn.addEventListener('click', async () => {
      const selectedMode = btn.dataset.mode;

      modeButtons.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');

      if (api && api.setChatMode) {
        const result = await api.setChatMode(selectedMode);
        console.log('Mode update result:', result);
      }
    });
  });

  async function refreshModeButtons() {
    if (!api.getChatMode) return;
    const mode = await api.getChatMode();
    modeButtons.forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  }

  // ---------- Settings Panel ----------

  async function openSettings() {
    settingsPanel.classList.remove('hidden');
    await api.setChatVisible(false);
    await refreshWorkspaces();
    await refreshIndexStatus();
  }

  async function closeSettings() {
    settingsPanel.classList.add('hidden');
    await api.setChatVisible(true);
  }

  if (settingsBtn) settingsBtn.addEventListener('click', openSettings);
  if (closeSettingsBtn) closeSettingsBtn.addEventListener('click', closeSettings);

  if (settingsPanel) {
    settingsPanel.addEventListener('click', (e) => {
      if (e.target === settingsPanel) closeSettings();
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && settingsPanel && !settingsPanel.classList.contains('hidden')) {
      closeSettings();
    }
  });

  // ---------- Workspaces ----------

  async function refreshWorkspaces() {
    const workspaces = await api.getWorkspaces();
    if (!workspaceList) return;
    workspaceList.innerHTML = '';

    workspaces.forEach((ws) => {
      const li = document.createElement('li');
      const span = document.createElement('span');
      span.textContent = ws;
      span.style.flex = '1';
      span.style.minWidth = '0';
      span.style.overflow = 'hidden';
      span.style.textOverflow = 'ellipsis';
      span.style.whiteSpace = 'nowrap';

      const removeBtn = document.createElement('button');
      removeBtn.textContent = '✕';
      removeBtn.title = 'Remove workspace';
      removeBtn.addEventListener('click', async () => {
        await api.removeWorkspace(ws);
        await refreshWorkspaces();
        await refreshIndexStatus();
      });

      li.appendChild(span);
      li.appendChild(removeBtn);
      workspaceList.appendChild(li);
    });
  }

  if (addWorkspaceBtn) {
    addWorkspaceBtn.addEventListener('click', async () => {
      await api.addWorkspace();
      await refreshWorkspaces();
      await refreshIndexStatus();
    });
  }

  // ---------- Index Status ----------

  async function refreshIndexStatus() {
    const count = await api.getIndexSize();
    const text = `${count} file${count === 1 ? '' : 's'} indexed`;
    if (indexStatus) indexStatus.textContent = text;
    if (settingsIndexStatus) settingsIndexStatus.textContent = text;
  }

  setInterval(refreshIndexStatus, 3000);

  // ---------- Initialization ----------

  (async function init() {
    await refreshServiceButtons();
    await refreshIndexStatus();
  })();
})();