export function onlyOfficeCommandPrefix({ executable, hostLaunch, platform, libraryPath = '' }) {
  if (!hostLaunch) return [];
  const environment = [`--env=QT_QPA_PLATFORM=${platform}`];
  if (libraryPath) environment.unshift(`--env=LD_LIBRARY_PATH=${libraryPath}`);
  return ['--host', ...environment, executable];
}

export function onlyOfficeArguments(commandPrefix, localPath) {
  // Keep the document path as the only argument visible to ONLYOFFICE. A
  // separate `--platform xcb` pair leaves `xcb` looking like another file and
  // some builds respond by creating an unwanted Document1.docx.
  return [...commandPrefix, `--edit=${localPath}`];
}
