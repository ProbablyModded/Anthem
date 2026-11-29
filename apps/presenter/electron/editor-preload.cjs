'use strict';
// Preload for the Service Editor view (the web app inside the presenter). It exposes one narrow
// bridge so the web app's Songs page can open the presenter's SongSelect panel and hear when songs
// were imported. Nothing else from the presenter is reachable from the web page.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('anthemPresenter', {
  openSongSelect: (options) =>
    ipcRenderer.invoke('editor-open-songselect', {
      songId: options && typeof options.songId === 'string' ? options.songId.slice(0, 80) : undefined,
    }),
  onSongsChanged: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('anthem-songs-changed', listener);
    return () => ipcRenderer.removeListener('anthem-songs-changed', listener);
  },
});
