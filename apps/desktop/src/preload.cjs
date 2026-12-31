const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dominoDesktop', {
  getServerSetup: () => ipcRenderer.invoke('domino:get-server-setup'),
  saveServerUrl: value => ipcRenderer.invoke('domino:save-server-url', value),
  editDocument: details => ipcRenderer.invoke('domino:edit-document', details),
  onDocumentEditorStatus: callback => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, detail) => callback(detail);
    ipcRenderer.on('domino:document-editor-status', listener);
    return () => ipcRenderer.removeListener('domino:document-editor-status', listener);
  }
});
