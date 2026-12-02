const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('anthem', {
  isElectron: true,
  getDisplays: () => ipcRenderer.invoke('get-displays'),
  moveControlWindow: (displayId) => ipcRenderer.invoke('move-control-window', displayId),
  identifyDisplays: (entries) => ipcRenderer.invoke('identify-displays', entries),
  onControlMoved: (callback) => subscribe('control-moved', callback),
  sendOsc: (target) => ipcRenderer.invoke('send-osc', target),
  // Saved sign-in (encrypted by the OS in the main process).
  getStoredSession: () => ipcRenderer.invoke('session-get'),
  setStoredSession: (value) => ipcRenderer.invoke('session-set', value),
  openOutputs: (displayIds, cleanIds, profiles, soundId) => ipcRenderer.invoke('open-outputs', displayIds, cleanIds, profiles, soundId),
  openStage: (displayId, options) => ipcRenderer.invoke('open-stage', displayId, options),
  openServiceEditor: (payload) => ipcRenderer.invoke('open-service-editor', payload),
  closeServiceEditor: () => ipcRenderer.invoke('close-service-editor'),
  closeOutputs: () => ipcRenderer.invoke('close-outputs'),
  closeStage: () => ipcRenderer.invoke('close-stage'),
  openPreview: (displayId) => ipcRenderer.invoke('open-preview', displayId),
  closePreview: () => ipcRenderer.invoke('close-preview'),
  onPreviewClosed: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('preview-closed', listener);
    return () => ipcRenderer.removeListener('preview-closed', listener);
  },
  sendState: (state) => ipcRenderer.invoke('send-state', state),
  getState: () => ipcRenderer.invoke('get-state'),
  getPresenterStatus: () => ipcRenderer.invoke('get-presenter-status'),
  getInfo: () => ipcRenderer.invoke('get-info'),
  getWebUrls: () => ipcRenderer.invoke('get-web-urls'),
  getDiagnostics: () => ipcRenderer.invoke('get-diagnostics'),
  onRemoteCommand: (callback) => subscribe('remote-command', callback),
  syncService: (payload) => ipcRenderer.invoke('sync-service', payload),
  listCached: () => ipcRenderer.invoke('list-cached'),
  loadCached: (serviceId) => ipcRenderer.invoke('load-cached', serviceId),
  removeCached: (serviceId) => ipcRenderer.invoke('remove-cached', serviceId),
  onPresentationState: (callback) => subscribe('presentation-state', callback),
  onSyncProgress: (callback) => subscribe('sync-progress', callback),
  onPresenterState: (callback) => subscribe('presenter-state', callback),
  onDisplaysChanged: (callback) => subscribe('displays-changed', callback),
  onVideoEnded: (callback) => subscribe('video-ended', callback),
  videoEnded: (mediaId) => ipcRenderer.invoke('video-ended', mediaId),
  getOscConfig: () => ipcRenderer.invoke('get-osc-config'),
  setOscConfig: (config) => ipcRenderer.invoke('set-osc-config', config),
  getNdiConfig: () => ipcRenderer.invoke('get-ndi-config'),
  setNdiConfig: (config) => ipcRenderer.invoke('set-ndi-config', config),
  openNdiDownload: () => ipcRenderer.invoke('open-ndi-download'),
  recordingStart: () => ipcRenderer.invoke('recording-start'),
  recordingChunk: (id, chunk) => ipcRenderer.invoke('recording-chunk', id, chunk),
  recordingFinish: (id) => ipcRenderer.invoke('recording-finish', id),
  recordingList: () => ipcRenderer.invoke('recording-list'),
  recordingUpload: (payload) => ipcRenderer.invoke('recording-upload', payload),
  recordingReveal: () => ipcRenderer.invoke('recording-reveal'),
});

// Hidden test mode with fake screens only: plug/unplug screens and read where windows are.
if (process.env.ANTHEM_PRESENTER_HIDDEN === '1' && process.env.ANTHEM_PRESENTER_FAKE_DISPLAYS) {
  contextBridge.exposeInMainWorld('anthemTest', {
    setFakeDisplays: (list) => ipcRenderer.invoke('test-set-fake-displays', list),
    windowLayout: () => ipcRenderer.invoke('test-window-layout'),
  });
}

// SongSelect (the embedded browser and importer live in the main process).
contextBridge.exposeInMainWorld('anthemSongSelect', {
  open: () => ipcRenderer.invoke('songselect-open'),
  close: () => ipcRenderer.invoke('songselect-close'),
  setBounds: (rect) => ipcRenderer.invoke('songselect-bounds', rect),
  navigate: (action, url) => ipcRenderer.invoke('songselect-navigate', action, url),
  state: () => ipcRenderer.invoke('songselect-state'),
  importSong: (options) => ipcRenderer.invoke('songselect-import', options),
  getAnotherKey: (options) => ipcRenderer.invoke('songselect-get-key', options),
  library: () => ipcRenderer.invoke('songselect-library'),
  diagnose: () => ipcRenderer.invoke('songselect-diagnose'),
  loadKeys: () => ipcRenderer.invoke('songselect-load-keys'),
  onState: (callback) => subscribe('songselect-state', callback),
  onProgress: (callback) => subscribe('songselect-progress', callback),
  // The Service Editor's Songs page asked to open SongSelect (optionally for one song).
  onOpenRequest: (callback) => subscribe('open-songselect', callback),
});
